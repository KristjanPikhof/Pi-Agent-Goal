import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { normalizeProposal, type GoalDraftProposal } from "./goal-prep.js";
import {
	importGoalSources,
	parseEditableGoalDraft,
	renderEditableGoalDraft,
	type EditableGoalDraft,
} from "./import.js";
import { renderGoalAgentDraftingPrompt, renderGoalStartPrompt } from "./prompts.js";
import { loadGoalState, saveGoalState, validateObjective } from "./state.js";
import {
	applyGoalUi,
	GOAL_USAGE,
	noGoalMessage,
	nonInteractiveConfirmationMessage,
	renderGoalStatus,
	renderGoalSummary,
} from "./ui.js";

import type { GoalSourceDoc, GoalState, GoalStateEvent } from "./types.js";

export type GoalCommandKind =
	| "show"
	| "status"
	| "create"
	| "edit"
	| "pause"
	| "resume"
	| "start"
	| "clear"
	| "complete"
	| "import";

export interface ParsedGoalCommand {
	kind: GoalCommandKind;
	objective?: string;
	path?: string;
	confirmed: boolean;
	replace: boolean;
	start: boolean;
}

export interface GoalWorkflowContext {
	hasUI: boolean;
	mode?: ExtensionContext["mode"];
	waitForIdle?(): Promise<void>;
	sessionManager: { getBranch(): Array<{ type: string; customType?: string; data?: unknown }> };
	ui: {
		notify(message: string, level?: "info" | "warning" | "error"): void;
		confirm(title: string, message: string, options?: { signal?: AbortSignal }): Promise<boolean>;
		select?(title: string, options: string[], dialog?: { signal?: AbortSignal }): Promise<string | undefined>;
		editor(title: string, initialValue: string): Promise<string | undefined>;
		setStatus(key: string, value: string | undefined): void;
		setWidget(key: string, value: string[] | undefined): void;
	};
}

interface GoalCommandContext extends GoalWorkflowContext {
	cwd: string;
	isIdle?(): boolean;
	waitForIdle(): Promise<void>;
}

export interface GoalStartAPI {
	on?: ExtensionAPI["on"];
	sendUserMessage(
		message: string,
		options?: { deliverAs?: "followUp" | "steer"; expandPromptTemplates?: boolean },
	): unknown;
}

export interface SaveReviewedGoalOptions {
	current: GoalState | null;
	proposal: GoalDraftProposal;
	action: "create" | "replace";
	sourceDocs?: GoalSourceDoc[];
}

const CONTROL_COMMANDS = [
	"status",
	"edit",
	"pause",
	"resume",
	"start",
	"clear",
	"complete",
	"import",
] as const;
const RECOGNIZED_FLAGS = new Set(["--yes", "-y", "--replace", "--start"]);

export function registerGoalCommand(pi: ExtensionAPI, interruptRun?: () => void): void {
	pi.registerCommand("goal", {
		description: "Set or view the goal for a long-running task",
		getArgumentCompletions: (prefix) => {
			const items = CONTROL_COMMANDS.filter((command) => command.startsWith(prefix));
			return items.length > 0 ? items.map((value) => ({ value, label: value })) : null;
		},
		handler: (args, ctx) => handleGoalCommand(pi, args, ctx, interruptRun),
	});
}

export async function handleGoalCommand(
	pi: ExtensionAPI,
	args: string,
	ctx: GoalCommandContext,
	interruptRun?: () => void,
): Promise<void> {
	const parsed = parseGoalCommand(args);

	if (parsed.kind === "show" || parsed.kind === "status") {
		const current = loadGoalState(ctx);
		if (!current) {
			ctx.ui.notify(GOAL_USAGE, "info");
			applyGoalUi(ctx, null);
			return;
		}
		ctx.ui.notify(parsed.kind === "status" ? renderGoalStatus(current) : renderGoalSummary(current), "info");
		applyGoalUi(ctx, current);
		return;
	}

	// Pi dispatches slash commands before input hooks and drains automatic work before idle.
	if (ctx.isIdle?.() === false) interruptRun?.();
	await ctx.waitForIdle();
	if (parsed.kind === "import") {
		await importGoal(pi, ctx, parsed);
		return;
	}

	const current = loadGoalState(ctx);

	try {
		switch (parsed.kind) {
			case "create":
				await createOrReplaceGoal(pi, ctx, parsed, current);
				return;
			case "start":
				await startActiveGoal(pi, ctx, current?.goalId);
				return;
			case "edit":
				await editGoal(pi, ctx, current);
				return;
			case "pause":
				mutateExistingGoal(pi, ctx, current, "pause", "Goal paused.");
				return;
			case "resume": {
				const next = mutateExistingGoal(pi, ctx, current, "resume", "Goal resumed.");
				if (next) await offerGoalStartHandoff(pi, ctx, next.goalId, parsed.start);
				return;
			}
			case "clear":
				await confirmThenMutate(pi, ctx, current, "clear", parsed.confirmed, "Clear goal?", "Goal cleared.");
				return;
			case "complete":
				await confirmThenMutate(
					pi,
					ctx,
					current,
					"complete",
					parsed.confirmed,
					"Mark goal complete?",
					"Goal marked complete.",
				);
				return;
		}
	} catch (error) {
		ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
	}
}

export function parseGoalCommand(args: string): ParsedGoalCommand {
	const trimmed = args.trim();
	if (!trimmed) return { kind: "show", confirmed: false, replace: false, start: false };

	const tokens = trimmed.split(/\s+/);
	const kind = CONTROL_COMMANDS.find((command) => command === tokens[0]);
	if (kind === "import") return parseGoalArgument(trimmed.slice(kind.length), "import");
	if (!kind) return parseGoalArgument(trimmed, "create");
	const flags = new Set(tokens);
	if (kind === "start") flags.add("--start");
	return { kind, ...commandFlags(flags) };
}

function parseGoalArgument(args: string, kind: "create" | "import"): ParsedGoalCommand {
	const flags = new Set<string>();
	let text = "";
	for (let offset = 0; offset < args.length; ) {
		let start = offset;
		while (start < args.length && /\s/.test(args[start])) start++;
		const token = readGoalToken(args, start, kind);
		if (!token) return { kind: "import", path: "", ...commandFlags(new Set()) };

		// Only the entire unquoted token can grant approval or request a start.
		const raw = args.slice(start, token.end);
		if (RECOGNIZED_FLAGS.has(raw)) flags.add(raw);
		else text += (text ? args.slice(offset, start) : "") + (kind === "import" ? token.value : raw);
		offset = token.end;
	}
	return kind === "import"
		? { kind, path: text, ...commandFlags(flags) }
		: { kind, objective: text, ...commandFlags(flags) };
}

function readGoalToken(args: string, start: number, kind: "create" | "import") {
	let value = "";
	let end = start;
	while (end < args.length && !/\s/.test(args[end])) {
		const char = args[end++];
		// In prose, quotes inside words (don't, 12") are literal. Import paths allow quoted fragments.
		if ((char !== '"' && char !== "'") || (kind === "create" && end !== start + 1)) {
			value += char;
			continue;
		}
		const closing = args.indexOf(char, end);
		if (closing >= 0) {
			value += args.slice(end, closing);
			end = closing + 1;
			continue;
		}
		// Preserve a lone apostrophe inside a word such as team's.
		if (kind === "create" || (char === "'" && value && /\w/.test(args[end] ?? ""))) value += char;
		else return undefined;
	}
	return { value, end };
}

function commandFlags(flags: Set<string>) {
	return {
		confirmed: flags.has("--yes") || flags.has("-y"),
		replace: flags.has("--replace"),
		start: flags.has("--start"),
	};
}

function previewImportItems(label: string, items: string[]): string[] {
	const shown = items.slice(0, 3);
	const lines = [`${label}: ${items.length}`, ...shown.map((item) => `- ${item}`)];
	if (items.length > shown.length) lines.push(`- ${items.length - shown.length} more in the source docs`);
	return lines;
}

function loadImportTarget(ctx: GoalCommandContext): GoalState | null {
	const goal = loadGoalState(ctx);
	if (goal && goal.status !== "active") {
		throw new Error(
			`Cannot import docs into a ${goal.status} goal. Run /goal resume first, or /goal clear --yes before creating a new goal from docs.`,
		);
	}
	return goal;
}

async function importGoal(
	pi: ExtensionAPI,
	ctx: GoalCommandContext,
	parsed: ParsedGoalCommand,
): Promise<void> {
	try {
		const current = loadImportTarget(ctx);
		const imported = await importGoalSources(parsed.path ?? "", { cwd: ctx.cwd });
		const { objective, sourceDocs, acceptanceCriteria, constraints } = imported;
		const paths = sourceDocs.map((doc) => doc.path).join(", ");

		if (!parsed.confirmed) {
			if (!ctx.hasUI) {
				ctx.ui.notify(
					"/goal import requires --yes in non-interactive mode after reviewing the source docs.",
					"error",
				);
				return;
			}
			const summary = [
				current ? `Keep objective: ${current.objective}` : `Objective: ${objective}`,
				`Source docs: ${paths}`,
				...previewImportItems("Acceptance criteria", acceptanceCriteria),
				...previewImportItems("Constraints", constraints),
				`Risks: ${imported.risks.length}`,
				`Open questions: ${imported.openQuestions.length}`,
				...(parsed.start ? ["Start work after import: yes"] : []),
			].join("\n");
			const ok = await ctx.ui.confirm(
				current ? "Import docs into current goal?" : "Create goal from import?",
				summary,
			);
			if (!ok) {
				ctx.ui.notify("Goal import cancelled.", "info");
				return;
			}
		}

		const latest = loadImportTarget(ctx);
		if (current?.goalId !== latest?.goalId) {
			ctx.ui.notify("Goal changed before saving. Re-run /goal import for the current goal.", "error");
			return;
		}
		const event: GoalStateEvent = latest
			? {
					action: "import-docs",
					goalId: latest.goalId,
					now: Date.now(),
					sourceDocs,
					constraints: constraints.length ? constraints : undefined,
					acceptanceCriteria: acceptanceCriteria.length ? acceptanceCriteria : undefined,
					reason: `Imported docs: ${paths}`,
				}
			: {
					action: "create",
					goalId: crypto.randomUUID(),
					objective,
					now: Date.now(),
					owner: "user",
					sourceDocs,
					constraints,
					acceptanceCriteria,
					reason: `Created from import: ${paths}`,
				};
		const next = saveGoalState(pi, event, latest);
		applyGoalUi(ctx, next);
		ctx.ui.notify(latest ? "Goal docs imported." : "Goal created from import.", "info");
		if (next) await offerGoalStartHandoff(pi, ctx, next.goalId, parsed.start);
	} catch (error) {
		ctx.ui.notify(error instanceof Error ? error.message : String(error), "error");
	}
}

async function createOrReplaceGoal(
	pi: ExtensionAPI,
	ctx: GoalCommandContext,
	parsed: ParsedGoalCommand,
	current: GoalState | null,
): Promise<void> {
	const objective = validateObjective(parsed.objective ?? "");
	const action = await confirmGoalReplacement(ctx, current, parsed.replace, objective);
	if (!action) return;
	if (!pi.sendUserMessage) {
		ctx.ui.notify("Cannot draft goal: follow-up messaging API is unavailable.", "error");
		return;
	}

	await sendGoalPrompt(
		pi,
		ctx,
		renderGoalAgentDraftingPrompt(objective, {
			start: parsed.start,
			replacingExistingGoal: action === "replace",
			currentGoal: current ?? undefined,
		}),
	);
	if (ctx.mode !== "tui") ctx.ui.notify("Goal draft queued for review.", "info");
}

export async function confirmGoalReplacement(
	ctx: GoalWorkflowContext,
	current: GoalState | null,
	replace: boolean,
	proposedObjective: string,
	signal?: AbortSignal,
): Promise<"create" | "replace" | null> {
	if (!current) return "create";
	if (!replace) {
		if (!ctx.hasUI) {
			ctx.ui.notify(
				"A goal already exists. Re-run with --replace to replace it in non-interactive mode.",
				"error",
			);
			return null;
		}
		const ok = await ctx.ui.confirm(
			"Replace current goal?",
			`Current: ${current.objective}\n\nNew: ${proposedObjective}`,
			{ signal },
		);
		if (!ok) {
			ctx.ui.notify("Goal replacement cancelled.", "info");
			return null;
		}
	}
	return "replace";
}

export function saveReviewedGoal(
	api: Pick<ExtensionAPI, "appendEntry">,
	ctx: GoalWorkflowContext,
	options: SaveReviewedGoalOptions,
): GoalState | null {
	const latest = loadGoalState(ctx);
	if (options.current?.goalId !== latest?.goalId) {
		ctx.ui.notify("Goal changed before saving. Re-run /goal with your objective.", "error");
		return null;
	}

	const next = saveGoalState(
		api,
		{
			action: options.action,
			goalId: crypto.randomUUID(),
			objective: validateObjective(options.proposal.objective),
			sourceDocs: options.sourceDocs,
			acceptanceCriteria: options.proposal.acceptanceCriteria,
			now: Date.now(),
			owner: "user",
		},
		latest,
	);
	applyGoalUi(ctx, next);
	return next;
}

export async function offerGoalStartHandoff(
	api: Partial<GoalStartAPI>,
	ctx: GoalWorkflowContext,
	expectedGoalId: string,
	startImmediately: boolean,
): Promise<void> {
	if (startImmediately) {
		await startActiveGoal(api, ctx, expectedGoalId);
		return;
	}
	if (!ctx.hasUI) return;

	const latest = loadGoalState(ctx);
	if (!latest || latest.goalId !== expectedGoalId) {
		ctx.ui.notify("Goal changed before starting. Re-run /goal start for the current goal.", "error");
		return;
	}
	const ok = await ctx.ui.confirm("Start working on this goal now?", latest.objective);
	if (!ok) return;
	await startActiveGoal(api, ctx, expectedGoalId);
}

export async function startActiveGoal(
	api: Partial<GoalStartAPI>,
	ctx: GoalWorkflowContext,
	expectedGoalId?: string,
): Promise<boolean> {
	const latest = loadGoalState(ctx);
	if (!latest) {
		ctx.ui.notify(noGoalMessage("start"), "error");
		return false;
	}
	if (expectedGoalId && latest.goalId !== expectedGoalId) {
		ctx.ui.notify("Goal changed before starting. Re-run /goal start for the current goal.", "error");
		return false;
	}
	if (latest.status !== "active") {
		ctx.ui.notify(
			`Cannot start a ${latest.status} goal. Run /goal resume first or choose an active goal.`,
			"error",
		);
		return false;
	}
	if (!api.sendUserMessage) {
		ctx.ui.notify("Cannot start goal: follow-up messaging API is unavailable.", "error");
		return false;
	}

	await sendGoalPrompt(api, ctx, renderGoalStartPrompt(latest), {
		deliverAs: "followUp",
		expandPromptTemplates: false,
	});
	if (ctx.mode !== "tui") ctx.ui.notify("Goal start queued.", "info");
	return true;
}

async function sendGoalPrompt(
	api: Partial<GoalStartAPI>,
	ctx: GoalWorkflowContext,
	...args: Parameters<GoalStartAPI["sendUserMessage"]>
): Promise<void> {
	const on = api.on;
	if ((ctx.mode !== "print" && ctx.mode !== "json") || !ctx.waitForIdle || !on) {
		api.sendUserMessage?.(...args);
		return;
	}

	// Print and JSON hosts exit when the command returns. sendUserMessage returns
	// before Pi finishes input and auth checks, while waitForIdle still sees idle.
	let off: (() => void) | undefined;
	let timeout: NodeJS.Timeout | undefined;
	try {
		await new Promise<void>((resolve) => {
			off = on("before_agent_start", () => resolve());
			// An intercepted input or failed auth check may never start a run.
			timeout = setTimeout(resolve, 10_000);
			api.sendUserMessage?.(...args);
		});
	} finally {
		clearTimeout(timeout);
		off?.();
	}
	await ctx.waitForIdle();
}

async function editGoal(pi: ExtensionAPI, ctx: GoalCommandContext, current: GoalState | null): Promise<void> {
	if (!current) {
		ctx.ui.notify(noGoalMessage("edit"), "error");
		return;
	}
	if (!ctx.hasUI) {
		ctx.ui.notify("/goal edit requires interactive UI. Use /goal <objective> --replace instead.", "error");
		return;
	}

	const edited = await ctx.ui.editor(
		"Edit goal",
		renderEditableGoalDraft({
			objective: current.objective,
			acceptanceCriteria: current.acceptanceCriteria,
		}),
	);
	if (edited === undefined) {
		ctx.ui.notify("Goal edit cancelled.", "info");
		return;
	}

	const latest = loadGoalState(ctx);
	if (!latest || latest.goalId !== current.goalId) {
		ctx.ui.notify("Goal changed while editing. Re-run /goal edit.", "error");
		return;
	}

	const draft = parseEditableGoalDraft(edited);
	const next = saveGoalState(
		pi,
		{
			action: "edit",
			goalId: latest.goalId,
			objective: draft.objective,
			acceptanceCriteria: draft.acceptanceCriteria,
			now: Date.now(),
		},
		latest,
	);
	applyGoalUi(ctx, next);
	ctx.ui.notify("Goal updated.", "info");
}

function mutateExistingGoal(
	pi: ExtensionAPI,
	ctx: GoalCommandContext,
	current: GoalState | null,
	action: "pause" | "resume",
	message: string,
): GoalState | null {
	if (!current) {
		ctx.ui.notify(noGoalMessage(action), "error");
		return null;
	}
	const latest = loadGoalState(ctx);
	if (!latest || latest.goalId !== current.goalId) {
		ctx.ui.notify("Goal changed before saving. Re-run the command.", "error");
		return null;
	}
	if (action === "pause" && latest.status !== "active") {
		ctx.ui.notify("Only active goals can be paused.", "error");
		return null;
	}
	if (action === "resume" && latest.status !== "paused") {
		ctx.ui.notify("Only paused goals can be resumed.", "error");
		return null;
	}
	const next = saveGoalState(pi, { action, goalId: latest.goalId, now: Date.now() }, latest);
	applyGoalUi(ctx, next);
	ctx.ui.notify(message, "info");
	return next;
}

async function confirmThenMutate(
	pi: ExtensionAPI,
	ctx: GoalCommandContext,
	current: GoalState | null,
	action: "clear" | "complete",
	confirmed: boolean,
	confirmTitle: string,
	message: string,
): Promise<void> {
	if (!current) {
		ctx.ui.notify(noGoalMessage(action), "error");
		return;
	}

	if (!confirmed) {
		if (!ctx.hasUI) {
			ctx.ui.notify(
				nonInteractiveConfirmationMessage(action === "clear" ? "/goal clear" : "/goal complete"),
				"error",
			);
			return;
		}
		const ok = await ctx.ui.confirm(confirmTitle, current.objective);
		if (!ok) {
			ctx.ui.notify("Goal mutation cancelled.", "info");
			return;
		}
	}

	const latest = loadGoalState(ctx);
	if (!latest || latest.goalId !== current.goalId) {
		ctx.ui.notify("Goal changed before saving. Re-run the command.", "error");
		return;
	}
	if (action === "complete" && latest.status !== "active") {
		ctx.ui.notify("Only active goals can be completed.", "error");
		return;
	}
	const next = saveGoalState(pi, { action, goalId: latest.goalId, now: Date.now() }, latest);
	applyGoalUi(ctx, next);
	ctx.ui.notify(message, "info");
}

export async function reviewGoalProposal(
	ctx: GoalWorkflowContext,
	initialProposal: EditableGoalDraft,
	signal?: AbortSignal,
): Promise<EditableGoalDraft | null> {
	let proposal = initialProposal;

	while (true) {
		signal?.throwIfAborted();
		// Pi's TUI already shows the original tool arguments above the selector.
		const lines = [];
		if (proposal !== initialProposal || ctx.mode !== "tui") {
			lines.push(renderEditableGoalDraft(proposal));
		}
		lines.push("Check the outcome, constraints and source paths. Start saves this goal and begins work.");
		const choice = await ctx.ui.select?.(lines.join("\n"), ["Start", "Edit", "Cancel"], { signal });
		if (choice === "Start") return proposal;
		if (choice === "Cancel" || choice === undefined) return null;
		if (choice !== "Edit") continue;

		let text = renderEditableGoalDraft(proposal);
		let title = "Edit goal proposal";
		while (true) {
			signal?.throwIfAborted();
			const edited = await ctx.ui.editor(title, text);
			if (edited === undefined) break;
			try {
				const draft = parseEditableGoalDraft(edited);
				proposal = { ...normalizeProposal(draft), sourcePaths: draft.sourcePaths ?? [] };
				break;
			} catch (error) {
				title = error instanceof Error ? error.message : String(error);
				text = edited;
			}
		}
	}
}
