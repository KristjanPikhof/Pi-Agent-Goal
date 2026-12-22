import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { Type, type Static } from "typebox";
import {
	confirmGoalReplacement,
	reviewGoalProposal,
	saveReviewedGoal,
	type GoalWorkflowContext,
} from "./commands.js";
import { loadGoalState, saveGoalState, validateObjective } from "./state.js";
import { applyGoalUi, renderGoalStatus } from "./ui.js";

import type { GoalDraftProposal } from "./goal-prep.js";
import type { GoalProgress, GoalSourceDoc, GoalState } from "./types.js";

export const getGoalParams = Type.Object({}, { additionalProperties: false });
const getGoalOutput = Type.Object({
	goal: Type.Union([
		Type.Null(),
		Type.Object({
			goalId: Type.String(),
			objective: Type.String(),
			status: Type.String({ enum: ["active", "paused", "complete"] }),
			acceptanceCriteria: Type.Array(Type.String()),
			constraints: Type.Array(Type.String()),
			progress: Type.Object({
				done: Type.Array(Type.String()),
				current: Type.Optional(Type.String()),
				blocked: Type.Array(Type.String()),
				lastSummary: Type.String(),
			}),
		}),
	]),
	sourcePaths: Type.Array(Type.String()),
});
export const createGoalParams = Type.Object(
	{
		objective: Type.String({ description: "The approved objective to save." }),
		explicit_request: Type.Boolean({
			description:
				"True only when the user or system/developer instructions explicitly authorize saving this goal.",
		}),
		source_paths: Type.Optional(
			Type.Array(Type.String(), {
				description: "Optional source paths the user explicitly associated with this goal.",
			}),
		),
		acceptance_criteria: Type.Optional(
			Type.Array(Type.String(), {
				description: "Optional acceptance criteria explicitly provided by the user/system.",
			}),
		),
	},
	{ additionalProperties: false },
);
export const proposeGoalDraftParams = Type.Object(
	{
		objective: Type.String({ description: "Requested outcome, including constraints and exclusions." }),
		description: Type.Optional(
			Type.String({ description: "Unsaved note. Put all requirements in objective or acceptanceCriteria." }),
		),
		acceptanceCriteria: Type.Array(Type.String(), {
			description: "Observable results that demonstrate the requested outcomes and constraints.",
			minItems: 1,
		}),
		sourcePaths: Type.Optional(
			Type.Array(Type.String(), {
				description: "Literal paths from the request only. Use [] if none were given.",
			}),
		),
		startImmediately: Type.Optional(
			Type.Boolean({ description: "Records --start intent only. The user must still choose Start." }),
		),
		draftId: Type.Optional(Type.String({ description: "Optional model-generated draft correlation id." })),
		commandId: Type.Optional(Type.String({ description: "Optional /goal drafting command correlation id." })),
	},
	{ additionalProperties: false },
);
export const completeGoalParams = Type.Object(
	{
		evidence: Type.String({
			description: "What you verified for the objective and each criterion, with observed results.",
			minLength: 1,
		}),
	},
	{ additionalProperties: false },
);
export const updateGoalProgressParams = Type.Object(
	{
		done: Type.Optional(
			Type.Array(Type.String(), { description: "All completed items, including earlier work." }),
		),
		current: Type.Optional(
			Type.String({ description: "Current or next concrete step. Use an empty string to clear." }),
		),
		blocked: Type.Optional(
			Type.Array(Type.String(), {
				description: "Unresolved blockers that stop automatic work and completion. Use [] once resolved.",
			}),
		),
		summary: Type.Optional(Type.String({ description: "What changed and how you verified it." })),
	},
	{ additionalProperties: false, minProperties: 1 },
);

export const proposeGoalDraftPromptSnippet = "Open a /goal proposal for user review.";

export const proposeGoalDraftPromptGuidelines = [
	"For plain /goal drafts, call propose_goal_draft once and wait for review. Only Start saves the draft.",
] as const;

export type CreateGoalToolInput = Static<typeof createGoalParams>;
export type ProposeGoalDraftToolInput = Static<typeof proposeGoalDraftParams>;
export type CompleteGoalToolInput = Static<typeof completeGoalParams>;
export type UpdateGoalProgressToolInput = Static<typeof updateGoalProgressParams>;

interface GoalToolContext extends Partial<GoalWorkflowContext> {
	sessionManager: { getBranch(): Array<{ type: string; customType?: string; data?: unknown }> };
}

export type GoalToolResult = {
	content: Array<{ type: "text"; text: string }>;
	details: Record<string, unknown> | undefined;
	terminate?: boolean;
};

export type GoalTheme = {
	fg?: (token: "toolTitle" | "toolOutput" | "success" | "error" | "muted", text: string) => string;
	bold?: (text: string) => string;
};

export function registerGoalTools(pi: ExtensionAPI, onDraftReview: (goalId?: string) => void): void {
	pi.registerTool({
		name: "get_goal",
		annotations: { readOnlyHint: true, openWorldHint: false },
		outputSchema: getGoalOutput,
		label: "Get Goal",
		description: "Get the current long-running goal state and source paths.",
		promptSnippet: "Read the saved goal, criteria, progress and source paths when needed.",
		executionMode: "sequential",
		parameters: getGoalParams,
		async execute(_toolCallId, _params, _signal, _onUpdate, ctx) {
			return executeGetGoal(ctx as GoalToolContext);
		},
		renderCall: (_args, theme) => new Text(formatGoalToolCall("get_goal", undefined, theme), 0, 0),
		renderResult: (result, _options, theme) =>
			new Text(formatGoalToolResult(result as GoalToolResult, theme), 0, 0),
	});

	pi.registerTool({
		name: "create_goal",
		exposure: "model-only",
		label: "Create Goal",
		description:
			"Save an already approved goal on explicit user or system/developer request. Refuses if a goal exists.",
		promptSnippet: "Save an explicitly approved goal when none exists.",
		promptGuidelines: [
			"Use create_goal only with explicit permission to save. Ordinary tasks and draft requests give no such permission.",
		],
		executionMode: "sequential",
		parameters: createGoalParams,
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			return executeCreateGoal(params as CreateGoalToolInput, ctx as GoalToolContext, pi);
		},
		renderCall: (args, theme) =>
			new Text(
				formatGoalToolCall(
					"create_goal",
					(args as Partial<CreateGoalToolInput> | undefined)?.objective,
					theme,
				),
				0,
				0,
			),
		renderResult: (result, _options, theme) =>
			new Text(formatGoalToolResult(result as GoalToolResult, theme), 0, 0),
	});

	pi.registerTool({
		name: "propose_goal_draft",
		exposure: "model-only",
		label: "Propose Goal Draft",
		description:
			"Open a structured /goal draft for user review. Saves only after the user chooses Start in the review UI.",
		promptSnippet: proposeGoalDraftPromptSnippet,
		promptGuidelines: [...proposeGoalDraftPromptGuidelines],
		executionMode: "sequential",
		parameters: proposeGoalDraftParams,
		async execute(_toolCallId, params, signal, _onUpdate, ctx) {
			return executeProposeGoalDraft(params, ctx, pi, onDraftReview, signal);
		},
		renderCall: (args, theme) =>
			new Text(formatProposeGoalDraftToolCall(args as ProposeGoalDraftToolInput, theme), 0, 0),
		renderResult: (result, _options, theme) =>
			new Text(formatGoalToolResult(result as GoalToolResult, theme), 0, 0),
	});

	pi.registerTool({
		name: "complete_goal",
		exposure: "model-only",
		label: "Complete Goal",
		description:
			"Mark an active goal complete with evidence after verifying every requirement and resolving all blockers.",
		promptSnippet: "Finish a verified goal with evidence, then report the result to the user.",
		executionMode: "sequential",
		parameters: completeGoalParams,
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			return executeCompleteGoal(params as CompleteGoalToolInput, ctx as GoalToolContext, pi);
		},
		renderCall: (args, theme) =>
			new Text(
				formatGoalToolCall(
					"complete_goal",
					(args as Partial<CompleteGoalToolInput> | undefined)?.evidence,
					theme,
				),
				0,
				0,
			),
		renderResult: (result, _options, theme) =>
			new Text(formatCompleteGoalToolResult(result as GoalToolResult, theme), 0, 0),
	});

	pi.registerTool({
		name: "update_goal_progress",
		label: "Update Goal Progress",
		description:
			"Record meaningful progress on an active goal. Supplied fields replace previous values, including lists. Omitted fields stay unchanged.",
		promptSnippet: "Record results, the next step or blockers. Supplied lists replace saved lists.",
		executionMode: "sequential",
		parameters: updateGoalProgressParams,
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			return executeUpdateGoalProgress(params as UpdateGoalProgressToolInput, ctx as GoalToolContext, pi);
		},
		renderCall: (args, theme) =>
			new Text(formatUpdateGoalProgressToolCall(args as UpdateGoalProgressToolInput, theme), 0, 0),
		renderResult: (result, _options, theme) =>
			new Text(formatGoalToolResult(result as GoalToolResult, theme), 0, 0),
	});
}

export function executeGetGoal(
	ctx: GoalToolContext,
): GoalToolResult & { structuredContent: Static<typeof getGoalOutput> } {
	const current = loadGoalState(ctx);
	if (!current) {
		return {
			content: [{ type: "text", text: "No goal is currently set." }],
			details: { goal: null },
			structuredContent: { goal: null, sourcePaths: [] },
		};
	}
	const { goalId, objective, status, acceptanceCriteria, constraints, progress } = current;
	const sourcePaths = current.sourceDocs.map((doc) => doc.path);
	return {
		content: [{ type: "text", text: renderGoalStatus(current) }],
		details: { goal: current, sourcePaths },
		structuredContent: {
			goal: { goalId, objective, status, acceptanceCriteria, constraints, progress },
			sourcePaths,
		},
	};
}

export function executeCreateGoal(
	params: CreateGoalToolInput,
	ctx: GoalToolContext,
	pi: Pick<ExtensionAPI, "appendEntry">,
): GoalToolResult {
	if (!params.explicit_request) {
		return refusalResult(
			"create_goal requires explicit user or system/developer authorization.",
			"permission_denied",
		);
	}
	const current = loadGoalState(ctx);
	if (current) {
		return refusalResult(
			"A goal already exists. Use user-owned /goal replacement flow instead.",
			"goal_exists",
			current,
		);
	}
	const next = saveGoalState(
		pi,
		{
			action: "create",
			goalId: crypto.randomUUID(),
			objective: params.objective,
			now: Date.now(),
			owner: "model",
			sourceDocs: sourceDocsFromPaths(params.source_paths),
			acceptanceCriteria: params.acceptance_criteria,
			reason: "Created by create_goal after explicit authorization.",
		},
		current,
	);
	applyGoalUi(ctx, next);
	return {
		content: [{ type: "text", text: `Created goal: ${next?.objective ?? params.objective}` }],
		details: { goal: next, sourcePaths: next?.sourceDocs.map((doc) => doc.path) ?? [] },
	};
}

export async function executeProposeGoalDraft(
	params: ProposeGoalDraftToolInput,
	ctx: GoalToolContext,
	pi: Pick<ExtensionAPI, "appendEntry">,
	onDraftReview: (goalId?: string) => void,
	signal?: AbortSignal,
): Promise<GoalToolResult> {
	// A declined or failed review must not restart the previous goal.
	onDraftReview();
	signal?.throwIfAborted();
	const proposal = normalizeProposal(params, "generated");
	const sourcePaths = normalizeStringList(params.sourcePaths);
	const draftId = params.draftId?.trim() || undefined;
	const commandId = params.commandId?.trim() || undefined;

	if (!ctx.hasUI || !ctx.ui?.select || !ctx.ui.editor) {
		return {
			content: [
				{
					type: "text",
					text: "Goal draft requires interactive review before saving. No goal was saved.",
				},
			],
			details: { status: "cancelled", reason: "review_ui_unavailable", goal: null },
			terminate: true,
		};
	}

	const workflow = ctx as GoalWorkflowContext;
	const current = loadGoalState(workflow);
	const action = await confirmGoalReplacement(workflow, current, false, proposal.objective, signal);
	if (!action) return cancelledDraft(current, "replacement_not_confirmed");
	const review = await reviewGoalProposal(workflow, proposal, signal);
	if (!review) return cancelledDraft(current, "user_cancelled");
	const reviewed = normalizeProposal(review, "reviewed");

	signal?.throwIfAborted();
	const next = saveReviewedGoal(pi, workflow, {
		current,
		proposal: reviewed,
		action,
		sourceDocs: sourceDocsFromPaths(sourcePaths),
	});
	if (!next) {
		throw goalToolError("Goal changed before saving. No goal was saved.", "stale_goal");
	}

	onDraftReview(next.goalId);
	return {
		content: [{ type: "text", text: `Saved goal draft: ${next.objective}` }],
		details: {
			status: "saved",
			action,
			startRequested: true,
			goal: next,
			draftId,
			commandId,
		},
		terminate: true,
	};
}

export function executeCompleteGoal(
	params: CompleteGoalToolInput,
	ctx: GoalToolContext,
	pi: Pick<ExtensionAPI, "appendEntry">,
): GoalToolResult {
	const current = loadGoalState(ctx);
	if (!current) return refusalResult("No active goal exists to complete.", "no_goal");
	if (current.status === "complete")
		return refusalResult("The current goal is already complete.", "already_complete", current);
	if (current.status !== "active")
		return refusalResult("Only active goals can be completed.", "goal_inactive", current);

	const evidence = params.evidence?.trim();
	if (!evidence) {
		return refusalResult(
			"Provide evidence for the objective and each criterion.",
			"missing_evidence",
			current,
		);
	}
	if (current.progress.blocked.length) {
		return refusalResult(
			"The goal has saved blockers. Once resolved, call update_goal_progress with blocked: [] before completing.",
			"blocked",
			current,
		);
	}
	const next = saveGoalState(
		pi,
		{
			action: "complete",
			goalId: current.goalId,
			now: Date.now(),
			reason: `Completed with evidence: ${evidence}`,
		},
		current,
	);
	applyGoalUi(ctx, next);
	return {
		content: [
			{ type: "text", text: `Goal complete. Give the user the requested result now.\nEvidence: ${evidence}` },
		],
		details: { goal: next, evidence },
	};
}

export function executeUpdateGoalProgress(
	params: UpdateGoalProgressToolInput,
	ctx: GoalToolContext,
	pi: Pick<ExtensionAPI, "appendEntry">,
): GoalToolResult {
	const current = loadGoalState(ctx);
	if (!current) return refusalResult("No active goal exists to update.", "no_goal");
	if (current.status === "complete")
		return refusalResult("Cannot update progress for a complete goal.", "already_complete", current);
	if (current.status !== "active")
		return refusalResult("Only active goals can receive progress updates.", "goal_inactive", current);

	const progress: Partial<GoalProgress> = {
		done: params.done && normalizeStringList(params.done),
		current: params.current,
		blocked: params.blocked && normalizeStringList(params.blocked),
		lastSummary: params.summary,
	};
	const next = saveGoalState(
		pi,
		{
			action: "progress",
			goalId: current.goalId,
			now: Date.now(),
			progress,
			reason: "Updated by update_goal_progress.",
		},
		current,
	);
	applyGoalUi(ctx, next);
	return {
		content: [{ type: "text", text: "Goal progress updated" }],
		details: { goal: next, progress: next?.progress },
	};
}

export function formatGoalToolCall(toolName: string, body?: string, theme?: GoalTheme): string {
	const title = styleTheme(theme, "toolTitle", goalToolTitle(toolName), { bold: true });
	const normalizedBody = body?.trim();
	return normalizedBody ? `${title}\n${styleTheme(theme, "muted", normalizedBody)}` : title;
}

export function formatProposeGoalDraftToolCall(input: ProposeGoalDraftToolInput, theme?: GoalTheme): string {
	const lines = [`Objective: ${input.objective}`];
	const criteria = normalizeStringList(input.acceptanceCriteria);
	if (criteria.length > 0) {
		lines.push("Acceptance criteria:", ...criteria.map((item) => `- ${item}`));
	}
	const paths = normalizeStringList(input.sourcePaths);
	if (paths.length) lines.push(`Source paths: ${paths.join(", ")}`);
	return formatGoalToolCall("propose_goal_draft", lines.join("\n"), theme);
}

export function formatUpdateGoalProgressToolCall(
	input?: Partial<UpdateGoalProgressToolInput>,
	theme?: GoalTheme,
): string {
	return formatGoalToolCall("update_goal_progress", formatGoalProgressCallBody(input), theme);
}

export function formatGoalToolResult(
	result: GoalToolResult & { isError?: boolean },
	theme?: GoalTheme,
): string {
	const text = result.content.find((block) => block.type === "text")?.text ?? "";
	if (result.isError) return styleTheme(theme, "error", `Error: ${text}`);
	const token = isSuccessfulGoalToolText(text) ? "success" : "toolOutput";
	return styleTheme(theme, token, text);
}

export function formatCompleteGoalToolResult(
	result: GoalToolResult & { isError?: boolean },
	theme?: GoalTheme,
): string {
	if (!result.isError && result.content[0]?.text.startsWith("Goal complete.")) {
		return styleTheme(theme, "success", "✓ Goal complete");
	}
	return formatGoalToolResult(result, theme);
}

function refusalResult(message: string, code: string, goal?: GoalState): GoalToolResult {
	return {
		content: [{ type: "text", text: message }],
		details: { status: "refused", reason: code, goal },
	};
}

function goalToolError(message: string, code: string): Error {
	return Object.assign(new Error(message), { code });
}

function isSuccessfulGoalToolText(text: string): boolean {
	return /^(Created goal:|Saved goal draft|Goal progress updated|Goal complete\.)/.test(text);
}

function styleTheme(
	theme: GoalTheme | undefined,
	token: "toolTitle" | "toolOutput" | "success" | "error" | "muted",
	text: string,
	options: { bold?: boolean } = {},
): string {
	const styledText = options.bold ? (theme?.bold?.(text) ?? text) : text;
	return theme?.fg?.(token, styledText) ?? styledText;
}

function goalToolTitle(toolName: string): string {
	switch (toolName) {
		case "get_goal":
			return "Get goal";
		case "create_goal":
			return "Create goal";
		case "propose_goal_draft":
			return "Propose goal draft";
		case "complete_goal":
			return "Complete goal";
		case "update_goal_progress":
			return "Update goal progress";
		default:
			return toolName;
	}
}

function formatGoalProgressCallBody(input?: Partial<UpdateGoalProgressToolInput>): string | undefined {
	const summary = input?.summary?.trim();
	if (summary) return summary;
	const current = input?.current?.trim();
	if (current) return current;
	const done = normalizeStringList(input?.done);
	if (done.length > 0) return `Done: ${done.join("; ")}`;
	const blocked = normalizeStringList(input?.blocked);
	if (blocked.length > 0) return `Blocked: ${blocked.join("; ")}`;
	return undefined;
}

function cancelledDraft(
	goal: GoalState | null,
	reason: "replacement_not_confirmed" | "user_cancelled",
): GoalToolResult {
	return {
		content: [{ type: "text", text: "Goal draft cancelled. No goal was saved." }],
		details: { status: "cancelled", reason, goal },
		terminate: true,
	};
}

function normalizeProposal(proposal: GoalDraftProposal, stage: "generated" | "reviewed"): GoalDraftProposal {
	let objective: string;
	try {
		objective = validateObjective(proposal.objective);
	} catch {
		throw goalToolError(
			stage === "generated" ? "Goal draft objective is required." : "Edited goal objective is required.",
			"invalid_objective",
		);
	}
	const acceptanceCriteria = normalizeStringList(proposal.acceptanceCriteria);
	if (acceptanceCriteria.length === 0) {
		throw goalToolError(
			stage === "generated"
				? "Goal draft must include at least one non-empty acceptance criterion."
				: "Edited goal draft must include at least one acceptance criterion.",
			"invalid_acceptance_criteria",
		);
	}
	return { objective, acceptanceCriteria };
}

function normalizeStringList(values?: string[]): string[] {
	return [...new Set((values ?? []).map((item) => item.trim()).filter((item) => item.length > 0))];
}

function sourceDocsFromPaths(paths?: string[]): GoalSourceDoc[] {
	return (paths ?? []).map((path) => ({
		path,
		kind: "manual",
		brief: "Source path explicitly provided when creating the goal.",
		extractedAt: Date.now(),
	}));
}
