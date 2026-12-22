import { describe, expect, it, vi } from "vitest";
import {
	completeGoalParams,
	createGoalParams,
	executeCompleteGoal,
	executeCreateGoal,
	executeGetGoal,
	executeProposeGoalDraft,
	executeUpdateGoalProgress,
	formatCompleteGoalToolResult,
	formatGoalToolCall,
	formatGoalToolResult,
	formatProposeGoalDraftToolCall,
	formatUpdateGoalProgressToolCall,
	getGoalParams,
	proposeGoalDraftParams,
	proposeGoalDraftPromptGuidelines,
	proposeGoalDraftPromptSnippet,
	registerGoalTools,
	updateGoalProgressParams,
} from "../src/tools.js";
import { saveGoalState } from "../src/state.js";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { GoalStateEntry } from "../src/types.js";

function createHarness() {
	const branch: Array<{ type: string; customType?: string; data?: unknown }> = [];
	const tools = new Map<
		string,
		{
			name: string;
			parameters: unknown;
			executionMode?: string;
			promptSnippet?: string;
			promptGuidelines?: string[];
			execute: (...args: never[]) => Promise<unknown>;
			renderCall?: (
				args: Record<string, unknown>,
				theme?: { fg: (token: string, text: string) => string; bold: (text: string) => string },
				context?: { argsComplete: boolean; executionStarted: boolean; isPartial: boolean; expanded: boolean },
			) => { render(width: number): string[] };
			renderResult?: (
				result: Record<string, unknown>,
				options?: Record<string, unknown>,
				theme?: { fg: (token: string, text: string) => string; bold: (text: string) => string },
			) => { render(width: number): string[] };
		}
	>();
	const pi = {
		registerTool: vi.fn((tool) => tools.set(tool.name, tool)),
		appendEntry: vi.fn((customType: string, data: unknown) =>
			branch.push({ type: "custom", customType, data }),
		),
	} as unknown as ExtensionAPI;
	const ui = {
		notify: vi.fn(),
		confirm: vi.fn(async () => true),
		select: vi.fn(async () => "Start"),
		editor: vi.fn(),
		setStatus: vi.fn(),
		setWidget: vi.fn(),
	};
	const ctx = { hasUI: true, sessionManager: { getBranch: vi.fn(() => branch) }, ui };
	return { branch, tools, pi, ctx, ui };
}

function latestGoalEntry(branch: Array<{ data?: unknown }>): GoalStateEntry {
	return branch.at(-1)?.data as GoalStateEntry;
}

describe("goal tool schemas and registration", () => {
	it("defines narrow schemas and registers all goal tools", () => {
		expect((getGoalParams as { additionalProperties?: boolean }).additionalProperties).toBe(false);
		expect((updateGoalProgressParams as { minProperties?: number }).minProperties).toBe(1);
		expect(Object.keys(createGoalParams.properties)).toEqual([
			"objective",
			"explicit_request",
			"source_paths",
			"acceptance_criteria",
		]);
		expect(Object.keys(completeGoalParams.properties)).toEqual(["evidence"]);
		expect(completeGoalParams.required).toEqual(["evidence"]);
		expect(Object.keys(updateGoalProgressParams.properties)).toEqual([
			"done",
			"current",
			"blocked",
			"summary",
		]);

		const { pi, tools } = createHarness();
		registerGoalTools(pi, vi.fn());
		expect(Object.keys(proposeGoalDraftParams.properties)).toEqual([
			"objective",
			"description",
			"acceptanceCriteria",
			"sourcePaths",
			"startImmediately",
			"draftId",
			"commandId",
		]);
		expect([...tools.keys()]).toEqual([
			"get_goal",
			"create_goal",
			"propose_goal_draft",
			"complete_goal",
			"update_goal_progress",
		]);
		expect(pi.registerTool).toHaveBeenCalledTimes(5);
		expect([...tools.values()].every((tool) => tool.executionMode === "sequential")).toBe(true);
	});

	it("scopes Pi's global guidelines to their tools and distinguishes review from permission to save", () => {
		const { pi, tools } = createHarness();
		registerGoalTools(pi, vi.fn());
		expect(proposeGoalDraftPromptSnippet).toContain("user review");
		expect(proposeGoalDraftPromptGuidelines.join(" ")).toContain("Only Start saves");
		expect(tools.get("create_goal")?.promptGuidelines?.join(" ")).toContain("explicit permission to save");
		for (const tool of tools.values()) {
			expect(tool.promptSnippet).toBeTruthy();
			for (const rule of tool.promptGuidelines ?? []) expect(rule).toContain(tool.name);
		}
	});
});

describe("goal tool execution", () => {
	it("registered execute callbacks dispatch complete and progress tools", async () => {
		const { pi, ctx, tools } = createHarness();
		registerGoalTools(pi, vi.fn());
		executeCreateGoal({ objective: "Dispatch callbacks", explicit_request: true }, ctx, pi);

		const progress = await tools
			.get("update_goal_progress")
			?.execute(
				"call-1" as never,
				{ summary: "callback progress" } as never,
				undefined as never,
				undefined as never,
				ctx as never,
			);
		expect(progress).toMatchObject({ details: { progress: { lastSummary: "callback progress" } } });

		const complete = await tools
			.get("complete_goal")
			?.execute(
				"call-2" as never,
				{ evidence: "callback complete" } as never,
				undefined as never,
				undefined as never,
				ctx as never,
			);
		expect(complete).toMatchObject({ details: { evidence: "callback complete" } });
		expect(complete).not.toHaveProperty("terminate", true);
	});

	it("get_goal returns no-goal and current state details including source paths", () => {
		const { pi, ctx, branch } = createHarness();
		expect(executeGetGoal(ctx)).toMatchObject({
			details: { goal: null },
			structuredContent: { goal: null, sourcePaths: [] },
		});

		executeCreateGoal(
			{
				objective: "Ship tools",
				explicit_request: true,
				source_paths: ["docs/prd.md"],
				acceptance_criteria: ["tools pass"],
			},
			ctx,
			pi,
		);
		const result = executeGetGoal(ctx);
		expect(result.content[0].text).toContain("Goal: Ship tools");
		expect(result.details).toMatchObject({ sourcePaths: ["docs/prd.md"] });
		expect(result.structuredContent).toMatchObject({
			goal: { objective: "Ship tools", status: "active", acceptanceCriteria: ["tools pass"] },
			sourcePaths: ["docs/prd.md"],
		});
		expect(latestGoalEntry(branch).state?.acceptanceCriteria).toEqual(["tools pass"]);
	});

	it("create_goal soft-refuses without explicit authorization and when a goal exists", () => {
		const { pi, ctx, branch, ui } = createHarness();
		const denied = executeCreateGoal({ objective: "No permission", explicit_request: false }, ctx, pi);
		expect(denied).toMatchObject({ details: { status: "refused", reason: "permission_denied" } });
		expect(denied).not.toHaveProperty("isError");
		expect(branch).toHaveLength(0);

		const created = executeCreateGoal({ objective: "Allowed", explicit_request: true }, ctx, pi);
		expect(created).not.toHaveProperty("isError");
		expect(latestGoalEntry(branch).action).toBe("create");
		expect(ui.setStatus).toHaveBeenCalledWith("goal", undefined);
		expect(ui.setWidget).toHaveBeenCalledWith(
			"goal",
			expect.arrayContaining(["Goal · Active · AC: 0 · Allowed"]),
		);

		const duplicate = executeCreateGoal({ objective: "Rewrite", explicit_request: true }, ctx, pi);
		expect(duplicate).toMatchObject({ details: { status: "refused", reason: "goal_exists" } });
		expect(duplicate).not.toHaveProperty("isError");
		expect(latestGoalEntry(branch).state?.objective).toBe("Allowed");
	});

	it("propose_goal_draft schedules the saved ID only after Start review", async () => {
		const { pi, ctx, branch, ui } = createHarness();
		const onReview = vi.fn();
		const result = await executeProposeGoalDraft(
			{
				objective: " Ship reviewed goal ",
				acceptanceCriteria: [" done ", "done", " tests pass "],
				sourcePaths: [" docs/prd.md "],
				draftId: " draft-1 ",
				commandId: " command-1 ",
			},
			ctx,
			pi,
			onReview,
		);

		expect(ui.select).toHaveBeenCalledWith(
			expect.stringContaining("Start saves this goal and begins work"),
			["Start", "Edit", "Cancel"],
			{ signal: undefined },
		);
		expect(ui.select.mock.calls[0]).toContainEqual(expect.stringContaining("# Source paths\n- docs/prd.md"));
		expect(latestGoalEntry(branch).action).toBe("create");
		expect(latestGoalEntry(branch).state).toMatchObject({
			objective: "Ship reviewed goal",
			acceptanceCriteria: ["done", "tests pass"],
			sourceDocs: [expect.objectContaining({ path: "docs/prd.md" })],
		});
		expect(onReview).toHaveBeenLastCalledWith(latestGoalEntry(branch).state?.goalId);
		expect(result).toMatchObject({
			terminate: true,
			details: {
				status: "saved",
				action: "create",
				startRequested: true,
				draftId: "draft-1",
				commandId: "command-1",
			},
		});
	});

	it("propose_goal_draft supports Edit review and retries invalid edits", async () => {
		const { pi, ctx, branch, ui } = createHarness();
		const onReview = vi.fn();
		ui.select.mockResolvedValueOnce("Edit").mockResolvedValueOnce("Start");
		ui.editor
			.mockResolvedValueOnce("# Acceptance criteria\n- missing objective")
			.mockResolvedValueOnce("# Objective\nEdited goal\n\n# Acceptance criteria")
			.mockResolvedValueOnce("# Objective\nEdited goal\n\n# Acceptance criteria\n- edited criterion");

		const result = await executeProposeGoalDraft(
			{ objective: "Initial", acceptanceCriteria: ["initial criterion"] },
			ctx,
			pi,
			onReview,
		);

		expect(ui.editor).toHaveBeenCalledTimes(3);
		expect(ui.editor).toHaveBeenNthCalledWith(
			2,
			"Goal draft must include a non-empty Objective section.",
			"# Acceptance criteria\n- missing objective",
		);
		expect(ui.editor).toHaveBeenLastCalledWith(
			expect.stringContaining("acceptance criterion"),
			"# Objective\nEdited goal\n\n# Acceptance criteria",
		);
		expect(ui.notify).not.toHaveBeenCalled();
		expect(ui.select).toHaveBeenCalledTimes(2);
		expect(ui.select).toHaveBeenLastCalledWith(
			expect.stringContaining("- edited criterion"),
			["Start", "Edit", "Cancel"],
			expect.anything(),
		);
		expect(latestGoalEntry(branch).state).toMatchObject({
			objective: "Edited goal",
			acceptanceCriteria: ["edited criterion"],
		});
		expect(onReview).toHaveBeenLastCalledWith(latestGoalEntry(branch).state?.goalId);
		expect(result.details).toMatchObject({ status: "saved", startRequested: true });
	});

	it.each([
		{ initial: [], edited: ["docs/plan  one.md", "docs/api.md"] },
		{ initial: ["guess.md"], edited: [] },
		{ initial: ["wrong.md"], edited: ["team notes; final.md"] },
	])("saves only the reviewed source paths: $edited", async ({ initial, edited }) => {
		const { pi, ctx, ui, branch } = createHarness();
		ui.select.mockResolvedValueOnce("Edit").mockResolvedValueOnce("Start");
		const paths = edited.map((path) => `- ${path}`).join("\n");
		ui.editor.mockResolvedValueOnce(
			`# Objective\nReview\n# Source paths\n${paths}\n# Acceptance criteria\n- Report`,
		);
		await executeProposeGoalDraft(
			{ objective: "Review", acceptanceCriteria: ["Report"], sourcePaths: initial },
			ctx,
			pi,
			vi.fn(),
		);
		expect(ui.editor).toHaveBeenCalledWith("Edit goal proposal", expect.stringContaining("# Source paths"));
		expect(ui.select.mock.calls[1]).toContainEqual(expect.stringContaining(`# Source paths\n${paths}`));
		expect(latestGoalEntry(branch).state?.sourceDocs.map((doc) => doc.path)).toEqual(edited);
	});

	it("returns to the last valid proposal when the user abandons an invalid edit", async () => {
		const { pi, ctx, branch, ui } = createHarness();
		ui.select.mockResolvedValueOnce("Edit").mockResolvedValueOnce("Cancel");
		ui.editor.mockResolvedValueOnce("Edited without checks").mockResolvedValueOnce(undefined);
		await executeProposeGoalDraft({ objective: "Initial", acceptanceCriteria: ["Check"] }, ctx, pi, vi.fn());
		expect(ui.select).toHaveBeenLastCalledWith(
			expect.stringContaining("# Objective\nInitial"),
			["Start", "Edit", "Cancel"],
			expect.anything(),
		);
		expect(branch).toHaveLength(0);
	});

	it("propose_goal_draft cancellation and no-UI policy do not save", async () => {
		const cancelled = createHarness();
		cancelled.ui.select.mockResolvedValueOnce("Cancel");
		const cancelResult = await executeProposeGoalDraft(
			{ objective: "Cancel me", acceptanceCriteria: ["criterion"] },
			cancelled.ctx,
			cancelled.pi,
			vi.fn(),
		);
		expect(cancelled.branch).toHaveLength(0);
		expect(cancelResult).toMatchObject({
			terminate: true,
			details: { status: "cancelled", reason: "user_cancelled" },
		});

		const noUi = createHarness();
		const noUiCtx = { ...noUi.ctx, hasUI: false };
		const noUiResult = await executeProposeGoalDraft(
			{ objective: "No UI", acceptanceCriteria: ["criterion"] },
			noUiCtx,
			noUi.pi,
			vi.fn(),
		);
		expect(noUi.branch).toHaveLength(0);
		expect(noUiResult).toMatchObject({
			terminate: true,
			details: { status: "cancelled", reason: "review_ui_unavailable" },
		});
	});

	it("propose_goal_draft confirms existing goal replacement and rejects stale state", async () => {
		const denied = createHarness();
		denied.ui.confirm.mockResolvedValueOnce(false);
		executeCreateGoal({ objective: "Old goal", explicit_request: true }, denied.ctx, denied.pi);
		const deniedResult = await executeProposeGoalDraft(
			{ objective: "Denied replacement", acceptanceCriteria: ["new criterion"] },
			denied.ctx,
			denied.pi,
			vi.fn(),
		);
		expect(denied.branch).toHaveLength(1);
		expect(latestGoalEntry(denied.branch).state?.objective).toBe("Old goal");
		expect(deniedResult).toMatchObject({
			terminate: true,
			details: { status: "cancelled", reason: "replacement_not_confirmed" },
		});

		const replace = createHarness();
		executeCreateGoal({ objective: "Old goal", explicit_request: true }, replace.ctx, replace.pi);
		const replacement = await executeProposeGoalDraft(
			{ objective: "New goal", acceptanceCriteria: ["new criterion"] },
			replace.ctx,
			replace.pi,
			vi.fn(),
		);
		expect(replace.ui.confirm).toHaveBeenCalledWith(
			"Replace current goal?",
			expect.stringContaining("Old goal"),
			{ signal: undefined },
		);
		expect(latestGoalEntry(replace.branch).action).toBe("replace");
		expect(latestGoalEntry(replace.branch).state?.objective).toBe("New goal");
		expect(replacement.details).toMatchObject({ status: "saved", action: "replace" });

		const stale = createHarness();
		stale.ui.select.mockImplementationOnce(async () => {
			executeCreateGoal({ objective: "Concurrent goal", explicit_request: true }, stale.ctx, stale.pi);
			return "Start";
		});
		await expect(
			executeProposeGoalDraft(
				{ objective: "Stale draft", acceptanceCriteria: ["criterion"] },
				stale.ctx,
				stale.pi,
				vi.fn(),
			),
		).rejects.toMatchObject({
			message: "Goal changed before saving. No goal was saved.",
			code: "stale_goal",
		});
		expect(latestGoalEntry(stale.branch).state?.objective).toBe("Concurrent goal");
	});

	it("propose_goal_draft throws for invalid model-provided draft shape before review", async () => {
		const { pi, ctx, branch, ui } = createHarness();
		await expect(
			executeProposeGoalDraft({ objective: "   ", acceptanceCriteria: [" "] }, ctx, pi, vi.fn()),
		).rejects.toMatchObject({ message: "Goal objective must be non-empty.", code: "invalid_objective" });
		expect(branch).toHaveLength(0);
		expect(ui.select).not.toHaveBeenCalled();
	});

	it("complete_goal handles no-goal cases and persists evidence without rewriting scope", () => {
		const empty = createHarness();
		expect(executeCompleteGoal({ evidence: "done" }, empty.ctx, empty.pi)).toMatchObject({
			details: { status: "refused", reason: "no_goal" },
		});

		const { pi, ctx, branch, ui } = createHarness();
		executeCreateGoal(
			{ objective: "Complete me", explicit_request: true, acceptance_criteria: ["criterion"] },
			ctx,
			pi,
		);
		const result = executeCompleteGoal({ evidence: "all criteria passed" }, ctx, pi);

		expect(ui.setStatus).toHaveBeenCalledWith("goal", undefined);
		expect(ui.setWidget).toHaveBeenCalledWith("goal", undefined);
		expect(result.content[0].text).toContain("Evidence: all criteria passed");
		expect(latestGoalEntry(branch).action).toBe("complete");
		expect(latestGoalEntry(branch).reason).toContain("all criteria passed");
		expect(latestGoalEntry(branch).state).toMatchObject({
			objective: "Complete me",
			acceptanceCriteria: ["criterion"],
			status: "complete",
		});
	});

	it("keeps the goal active until evidence is nonblank and saved blockers are resolved", () => {
		const { pi, ctx, branch } = createHarness();
		executeCreateGoal({ objective: "Compare docs", explicit_request: true }, ctx, pi);
		const blank = executeCompleteGoal({ evidence: "  \n" }, ctx, pi);
		expect(blank.details).toMatchObject({ status: "refused", reason: "missing_evidence" });
		expect(formatCompleteGoalToolResult(blank)).toContain("evidence");
		expect(branch).toHaveLength(1);
		executeUpdateGoalProgress({ blocked: ["Missing API spec"] }, ctx, pi);
		const evidence = "Compared both documents";
		const blocked = executeCompleteGoal({ evidence }, ctx, pi);
		expect(blocked.details).toMatchObject({ status: "refused", reason: "blocked" });
		expect(formatCompleteGoalToolResult(blocked)).toContain("blocked: []");
		expect(branch).toHaveLength(2);
		expect(latestGoalEntry(branch).state?.status).toBe("active");
		executeUpdateGoalProgress({ blocked: [] }, ctx, pi);
		executeCompleteGoal({ evidence }, ctx, pi);
		expect(latestGoalEntry(branch).state?.status).toBe("complete");
	});

	it("update_goal_progress only mutates progress fields", () => {
		const { pi, ctx, branch, ui } = createHarness();
		executeCreateGoal(
			{
				objective: "Track me",
				explicit_request: true,
				source_paths: ["docs/a.md"],
				acceptance_criteria: ["a"],
			},
			ctx,
			pi,
		);
		const result = executeUpdateGoalProgress(
			{ done: ["one"], current: "two", blocked: ["three"], summary: "progress summary" },
			ctx,
			pi,
		);

		expect(result.content[0].text).toBe("Goal progress updated");
		expect(formatGoalToolResult(result)).toBe("Goal progress updated");
		expect(ui.setStatus).toHaveBeenLastCalledWith("goal", undefined);
		expect(ui.setWidget).toHaveBeenLastCalledWith(
			"goal",
			expect.arrayContaining(["Goal · Active · AC: 1 · Blocked: 1 · ✓ 1 · Track me", "Now · two"]),
		);
		expect(latestGoalEntry(branch).action).toBe("progress");
		expect(latestGoalEntry(branch).state).toMatchObject({
			objective: "Track me",
			acceptanceCriteria: ["a"],
			sourceDocs: [expect.objectContaining({ path: "docs/a.md" })],
			progress: { done: ["one"], current: "two", blocked: ["three"], lastSummary: "progress summary" },
		});
	});

	it("replaces supplied progress lists, preserves omitted fields and clears resolved blockers", () => {
		const { pi, ctx, branch } = createHarness();
		executeCreateGoal({ objective: "Compare docs", explicit_request: true }, ctx, pi);
		executeUpdateGoalProgress({ done: ["Read plan"], current: "Compare", blocked: ["Need spec"] }, ctx, pi);
		executeUpdateGoalProgress({ summary: "Requested spec" }, ctx, pi);
		expect(latestGoalEntry(branch).state?.progress.blocked).toEqual(["Need spec"]);
		executeUpdateGoalProgress(
			{ done: ["Checked both", " Checked both "], blocked: [], current: "" },
			ctx,
			pi,
		);
		expect(latestGoalEntry(branch).state?.progress).toEqual({
			done: ["Checked both"],
			current: "",
			blocked: [],
			lastSummary: "Requested spec",
		});
	});

	it("complete_goal and update_goal_progress reject paused goals", () => {
		const { pi, ctx, branch } = createHarness();
		executeCreateGoal({ objective: "Paused", explicit_request: true }, ctx, pi);
		saveGoalState(
			pi,
			{ action: "pause", goalId: latestGoalEntry(branch).state?.goalId ?? "", now: Date.now() },
			latestGoalEntry(branch).state,
		);

		expect(executeCompleteGoal({ evidence: "done" }, ctx, pi)).toMatchObject({
			details: { status: "refused", reason: "goal_inactive" },
		});
		expect(executeUpdateGoalProgress({ summary: "late" }, ctx, pi)).toMatchObject({
			details: { status: "refused", reason: "goal_inactive" },
		});
		expect(latestGoalEntry(branch).state?.status).toBe("paused");
	});

	it("update_goal_progress fails with no goal or complete goal", () => {
		const empty = createHarness();
		expect(executeUpdateGoalProgress({ summary: "x" }, empty.ctx, empty.pi)).toMatchObject({
			details: { status: "refused", reason: "no_goal" },
		});

		const { pi, ctx } = createHarness();
		executeCreateGoal({ objective: "Done", explicit_request: true }, ctx, pi);
		executeCompleteGoal({ evidence: "done" }, ctx, pi);
		expect(executeUpdateGoalProgress({ summary: "late" }, ctx, pi)).toMatchObject({
			details: { status: "refused", reason: "already_complete" },
		});
	});
});

describe("goal tool renderers", () => {
	it("waits for complete draft arguments and collapses the original after review", () => {
		const { pi, tools } = createHarness();
		registerGoalTools(pi, vi.fn());
		const render = tools.get("propose_goal_draft")!.renderCall!;
		const streaming = { argsComplete: false, executionStarted: false, isPartial: true, expanded: false };
		const args = { objective: "Review files", acceptanceCriteria: ["Report findings"] };
		expect(render({}, undefined, streaming).render(60).join("").trim()).toBe("Drafting goal…");
		expect(render({ objective: "Review fi" }, undefined, streaming).render(60).join("").trim()).toBe(
			"Drafting goal…",
		);
		const reviewing = { ...streaming, executionStarted: true };
		expect(render(args, undefined, reviewing).render(60).join("\n")).toContain("1. Report findings");
		const restored = { ...streaming, isPartial: false };
		expect(render(args, undefined, restored).render(60)).toEqual([]);
		const expanded = render(args, undefined, { ...restored, expanded: true });
		expect(expanded.render(60).join("\n")).toContain("Review files");
	});

	it("registered renderers use semantic theme tokens while preserving readable text", () => {
		const { pi, tools } = createHarness();
		registerGoalTools(pi, vi.fn());
		const tokens: string[] = [];
		const theme = {
			fg: (token: string, text: string) => {
				tokens.push(token);
				return text;
			},
			bold: (text: string) => text,
		};

		const callRendered = tools
			.get("create_goal")
			?.renderCall?.({ objective: "Ship themed tools" }, theme)
			.render(120)
			.map((line) => line.trim())
			.filter(Boolean);
		const successRendered = tools
			.get("update_goal_progress")
			?.renderResult?.(
				{ content: [{ type: "text", text: "Goal progress updated" }], details: { progress: {} } },
				{},
				theme,
			)
			.render(120)
			.map((line) => line.trim())
			.filter(Boolean);
		const outputRendered = tools
			.get("get_goal")
			?.renderResult?.(
				{ content: [{ type: "text", text: "No goal is currently set." }], details: {} },
				{},
				theme,
			)
			.render(120)
			.map((line) => line.trim())
			.filter(Boolean);
		formatGoalToolResult(
			{ content: [{ type: "text", text: "Denied" }], details: undefined, isError: true },
			theme,
		);

		expect(callRendered).toEqual(["Create goal", "Ship themed tools"]);
		expect(successRendered).toEqual(["Goal progress updated"]);
		expect(outputRendered).toEqual(["No goal is currently set."]);
		expect(tokens).toEqual(expect.arrayContaining(["toolTitle", "muted", "success", "toolOutput", "error"]));
	});

	it("formats tool calls as human-readable title/body displays", () => {
		expect(formatGoalToolCall("create_goal", "Ship it")).toBe("Create goal\nShip it");
		expect(formatGoalToolCall("get_goal")).toBe("Get goal");
		expect(formatGoalToolCall("unknown_goal_tool")).toBe("unknown_goal_tool");
		expect(formatGoalToolCall("complete_goal", "all checks passed")).toBe("Complete goal\nall checks passed");
		expect(
			formatProposeGoalDraftToolCall({
				objective: "Review branch",
				acceptanceCriteria: ["Review the diff", "Report risks"],
				sourcePaths: ["plan.md"],
			}),
		).toBe(
			"Proposed goal\nReview branch\n\nAcceptance criteria\n1. Review the diff\n2. Report risks\n\nSource paths\n- plan.md",
		);
		expect(
			formatUpdateGoalProgressToolCall({
				summary:
					"Core implementation is complete; one integration test still expects the previous widget format.",
				current: "Fix renderer test",
			}),
		).toBe(
			"Update goal progress\nCore implementation is complete; one integration test still expects the previous widget format.",
		);
		expect(formatUpdateGoalProgressToolCall({ current: "Fix renderer test" })).toBe(
			"Update goal progress\nFix renderer test",
		);
		expect(formatUpdateGoalProgressToolCall({ done: ["implementation", "tests"] })).toBe(
			"Update goal progress\nDone: implementation; tests",
		);
		expect(formatUpdateGoalProgressToolCall({ blocked: ["live TUI unavailable"] })).toBe(
			"Update goal progress\nBlocked: live TUI unavailable",
		);
		expect(formatUpdateGoalProgressToolCall({ done: ["Read plan"], blocked: ["Need API spec"] })).toBe(
			"Update goal progress\nDone: Read plan\nBlocked: Need API spec",
		);
		expect(formatUpdateGoalProgressToolCall({ blocked: [] })).toContain("Blockers cleared");
		expect(formatUpdateGoalProgressToolCall({})).toBe("Update goal progress");
	});

	it("registered update_goal_progress renderCall includes summary args without legacy prefix", () => {
		const { pi, tools } = createHarness();
		registerGoalTools(pi, vi.fn());

		const rendered = tools
			.get("update_goal_progress")
			?.renderCall?.({
				summary:
					"Core implementation is complete; one integration test still expects the previous widget format.",
			})
			.render(120)
			.map((line) => line.trim())
			.filter(Boolean);

		expect(rendered).toEqual([
			"Update goal progress",
			"Core implementation is complete; one integration test still expects the previous widget format.",
		]);
		expect(rendered?.join("\n")).not.toContain("Updated goal progress:");
	});

	it("registered complete_goal renderers show evidence once in the call display", () => {
		const { pi, tools } = createHarness();
		registerGoalTools(pi, vi.fn());

		const callRendered = tools
			.get("complete_goal")
			?.renderCall?.({ evidence: "Reviewed branch compact-goal-widget-ui against likely base main." })
			.render(120)
			.map((line) => line.trim())
			.filter(Boolean);
		const resultRendered = tools
			.get("complete_goal")
			?.renderResult?.({
				content: [
					{
						type: "text",
						text: "Goal complete. Evidence: Reviewed branch compact-goal-widget-ui against likely base main.",
					},
				],
				details: { evidence: "Reviewed branch compact-goal-widget-ui against likely base main." },
			})
			.render(120)
			.map((line) => line.trim())
			.filter(Boolean);

		expect(callRendered).toEqual([
			"Complete goal",
			"Reviewed branch compact-goal-widget-ui against likely base main.",
		]);
		expect(resultRendered).toEqual(["✓ Goal complete"]);
	});

	it("formats tool results concisely", () => {
		expect(
			formatCompleteGoalToolResult({
				content: [{ type: "text", text: "Goal complete. Evidence: all checks passed" }],
				details: { evidence: "all checks passed" },
			}),
		).toBe("✓ Goal complete");
		expect(
			formatCompleteGoalToolResult({
				content: [{ type: "text", text: "No active goal exists to complete." }],
				details: { error: "no_goal" },
				isError: true,
			}),
		).toBe("Error: No active goal exists to complete.");
		expect(
			formatGoalToolResult({
				content: [{ type: "text", text: "Goal progress updated" }],
				details: { progress: { lastSummary: "already shown in the action body" } },
			}),
		).toBe("Goal progress updated");
		expect(
			formatGoalToolResult({
				content: [{ type: "text", text: "Denied" }],
				details: undefined,
				isError: true,
			}),
		).toBe("Error: Denied");
	});
});
