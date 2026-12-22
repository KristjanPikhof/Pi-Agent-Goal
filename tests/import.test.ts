import { mkdtemp, mkdir, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { handleGoalCommand, parseGoalCommand } from "../src/commands.js";
import { extractGoalBrief, importGoalSources, parseEditableGoalDraft } from "../src/import.js";
import { GOAL_CUSTOM_TYPE } from "../src/state.js";

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { GoalStateEntry } from "../src/types.js";

async function makeWorkspace(): Promise<string> {
	return mkdtemp(path.join(tmpdir(), "pi-goal-import-"));
}

function createHarness(cwd: string, options: { hasUI?: boolean; confirm?: boolean } = {}) {
	const branch: Array<{ type: string; customType?: string; data?: unknown }> = [];
	const pi = {
		appendEntry: vi.fn((customType: string, data: unknown) =>
			branch.push({ type: "custom", customType, data }),
		),
		sendUserMessage: vi.fn(),
	} as unknown as ExtensionAPI & { sendUserMessage: ReturnType<typeof vi.fn> };
	const ctx = {
		cwd,
		hasUI: options.hasUI ?? true,
		sessionManager: { getBranch: vi.fn(() => branch) },
		waitForIdle: vi.fn(async () => undefined),
		ui: {
			notify: vi.fn(),
			confirm: vi.fn(async () => options.confirm ?? true),
			editor: vi.fn(),
			setStatus: vi.fn(),
			setWidget: vi.fn(),
		},
	};
	return { pi, ctx, branch };
}

function latestGoalEntry(branch: Array<{ data?: unknown }>): GoalStateEntry {
	return branch.at(-1)?.data as GoalStateEntry;
}

function seedGoal(
	branch: Array<{ type: string; customType?: string; data?: unknown }>,
	overrides: Partial<NonNullable<GoalStateEntry["state"]>> = {},
): NonNullable<GoalStateEntry["state"]> {
	const now = Date.now();
	const state: NonNullable<GoalStateEntry["state"]> = {
		version: 1,
		goalId: "goal-1",
		objective: "Original objective",
		status: "active",
		sourceDocs: [],
		constraints: [],
		acceptanceCriteria: ["Done is verifiable"],
		progress: { done: [], blocked: [], lastSummary: "" },
		createdAt: now,
		updatedAt: now,
		owner: "user",
		...overrides,
	};
	branch.push({ type: "custom", customType: GOAL_CUSTOM_TYPE, data: { action: "create", state } });
	return state;
}

const prd = `# Objective
Ship goal import from docs.

# Constraints
- Stay inside workspace.
- Keep briefs compact.

# Acceptance Criteria
- Reads markdown PRDs.
- Stores source paths.

# Risks
- Binary files could be misread.

# Open Questions
- What size limit is enough?

Referenced path: src/import.ts
`;

describe("goal import extraction", () => {
	it("extracts objective, constraints, acceptance criteria, risks, open questions, and source paths", () => {
		const extracted = extractGoalBrief(prd, "docs/prd.md");

		expect(extracted.objective).toBe("Ship goal import from docs.");
		expect(extracted.constraints).toEqual(["Stay inside workspace.", "Keep briefs compact."]);
		expect(extracted.acceptanceCriteria).toEqual(["Reads markdown PRDs.", "Stores source paths."]);
		expect(extracted.risks).toEqual(["Binary files could be misread."]);
		expect(extracted.openQuestions).toEqual(["What size limit is enough?"]);
		expect(extracted.sourcePaths).toContain("src/import.ts");
		expect(extracted.brief).toContain("Source: docs/prd.md");
	});

	it("parses editable goal drafts with objective and acceptance criteria sections", () => {
		expect(
			parseEditableGoalDraft(
				`# Objective\nShip edited draft.\n\n# Acceptance criteria\n- Saves criteria.\n- Allows edits.`,
			),
		).toEqual({
			objective: "Ship edited draft.",
			acceptanceCriteria: ["Saves criteria.", "Allows edits."],
		});
		expect(parseEditableGoalDraft(`# Objective\nShip without criteria.\n\n# Acceptance criteria\n`)).toEqual({
			objective: "Ship without criteria.",
			acceptanceCriteria: [],
		});
		expect(parseEditableGoalDraft("plain objective remains supported")).toEqual({
			objective: "plain objective remains supported",
			acceptanceCriteria: [],
		});
		const longObjective = "objective ".repeat(80).trim();
		const longCriterion = "criterion ".repeat(50).trim();
		expect(
			parseEditableGoalDraft(`# Objective\n${longObjective}\n\n# Acceptance criteria\n- ${longCriterion}`),
		).toEqual({ objective: longObjective, acceptanceCriteria: [longCriterion] });
		expect(() => parseEditableGoalDraft(`# Acceptance criteria\n- Missing objective`)).toThrow(
			"Objective section",
		);
	});

	it("imports a single markdown PRD file with compact source metadata", async () => {
		const cwd = await makeWorkspace();
		await mkdir(path.join(cwd, "docs"));
		await writeFile(path.join(cwd, "docs/prd.md"), prd);

		const result = await importGoalSources("docs/prd.md", { cwd });

		expect(result.objective).toBe("Ship goal import from docs.");
		expect(result.acceptanceCriteria).toHaveLength(2);
		expect(result.risks).toEqual(["Binary files could be misread."]);
		expect(result.openQuestions).toEqual(["What size limit is enough?"]);
		expect(result.sourceDocs[0]).toMatchObject({ path: "docs/prd.md", kind: "prd" });
		expect(result.sourceDocs[0]?.brief).toContain(
			"Acceptance criteria: Reads markdown PRDs.; Stores source paths.",
		);
	});

	it("imports docs folders, ignores generated/vendor content, and enforces file count limits", async () => {
		const cwd = await makeWorkspace();
		await mkdir(path.join(cwd, "docs/vendor"), { recursive: true });
		await mkdir(path.join(cwd, "docs/guides"), { recursive: true });
		await writeFile(path.join(cwd, "docs/prd.md"), prd);
		await writeFile(
			path.join(cwd, "docs/guides/notes.txt"),
			"# Acceptance Criteria\n- Folder note imported.",
		);
		await writeFile(path.join(cwd, "docs/vendor/ignored.md"), "# Objective\nDo not import vendor.");

		const result = await importGoalSources("docs", { cwd, maxFiles: 10 });

		expect(result.sourceDocs.map((doc) => doc.path).sort()).toEqual(["docs/guides/notes.txt", "docs/prd.md"]);
		expect(result.acceptanceCriteria).toContain("Folder note imported.");

		await expect(importGoalSources("docs", { cwd, maxFiles: 1 })).rejects.toThrow(
			"more than 1 supported docs files",
		);
	});

	it("rejects missing, unsafe, oversized, binary, and symlink escape inputs", async () => {
		const cwd = await makeWorkspace();
		const outside = await makeWorkspace();
		await mkdir(path.join(outside, "docs"));
		await writeFile(path.join(cwd, "big.md"), "x".repeat(20));
		await writeFile(path.join(cwd, "binary.md"), Buffer.from([0, 1, 2, 3]));
		await writeFile(path.join(outside, "outside.md"), prd);
		await writeFile(path.join(outside, "docs/outside.md"), prd);
		await symlink(path.join(outside, "outside.md"), path.join(cwd, "file-link.md"));
		await symlink(path.join(outside, "docs"), path.join(cwd, "dir-link"));

		await expect(importGoalSources("missing.md", { cwd })).rejects.toThrow("missing or unreadable");
		await expect(importGoalSources("../outside.md", { cwd })).rejects.toThrow("inside the current workspace");
		await expect(importGoalSources("file-link.md", { cwd })).rejects.toThrow("inside the current workspace");
		await expect(importGoalSources("dir-link", { cwd })).rejects.toThrow("inside the current workspace");
		await expect(importGoalSources("big.md", { cwd, maxFileBytes: 5 })).rejects.toThrow("too large");
		await expect(importGoalSources("binary.md", { cwd })).rejects.toThrow("binary");
	});
});

describe("/goal import command", () => {
	it("treats only separate, unquoted tokens as flags", () => {
		expect(parseGoalCommand('import "plan.md"--yes')).toMatchObject({
			path: "plan.md--yes",
			confirmed: false,
		});
		expect(parseGoalCommand(`import docs/'scope --start notes.md' --yes`)).toMatchObject({
			path: "docs/scope --start notes.md",
			confirmed: true,
			start: false,
		});
		expect(parseGoalCommand('import --yes"-plan.md"')).toMatchObject({
			path: "--yes-plan.md",
			confirmed: false,
		});
		expect(parseGoalCommand('import plan" --yes --start')).toMatchObject({
			path: "",
			confirmed: false,
			start: false,
		});
	});

	it("requires approval even when removing quoted flags would match a different file", async () => {
		const cwd = await makeWorkspace();
		const { pi, ctx, branch } = createHarness(cwd, { hasUI: false });
		await writeFile(path.join(cwd, "team --yes --start notes.md"), prd);
		await writeFile(path.join(cwd, "team' notes'.md"), prd);
		await handleGoalCommand(pi, "import team' --yes --start notes'.md", ctx);
		expect(branch).toHaveLength(0);
		expect(pi.sendUserMessage).not.toHaveBeenCalled();
		expect(ctx.ui.notify).toHaveBeenLastCalledWith(expect.stringContaining("requires --yes"), "error");
	});

	it.each([
		["import -notes  draft\u202f1.md --yes", "-notes  draft\u202f1.md"],
		["import -y @team  plan.md", "@team  plan.md"],
		['import "@work  --start --replace plan.md" --yes', "@work  --start --replace plan.md"],
		["import --yes ' leading space.md'", " leading space.md"],
		['import @team" --start "draft.md --yes', "@team --start draft.md"],
		["import team's draft.md --yes", "team's draft.md"],
	])("imports the literal path in %s without starting", async (args, file) => {
		const cwd = await makeWorkspace();
		await writeFile(path.join(cwd, file), prd);
		const { pi, ctx, branch } = createHarness(cwd, { hasUI: false });
		expect(parseGoalCommand(args)).toEqual({
			kind: "import",
			path: file,
			confirmed: true,
			replace: false,
			start: false,
		});
		await handleGoalCommand(pi, args, ctx);
		expect(latestGoalEntry(branch).state?.sourceDocs[0]?.path).toBe(file);
		expect(pi.sendUserMessage).not.toHaveBeenCalled();
	});

	it("requires approval outside quotes and checks the unquoted path for traversal", async () => {
		const cwd = await makeWorkspace();
		const { pi, ctx, branch } = createHarness(cwd, { hasUI: false });
		await writeFile(path.join(cwd, "plan --yes notes.md"), prd);
		await handleGoalCommand(pi, 'import "plan --yes notes.md" --start', ctx);
		expect(ctx.ui.notify).toHaveBeenLastCalledWith(expect.stringContaining("requires --yes"), "error");
		await handleGoalCommand(pi, 'import "../outside plan.md" --yes --start', ctx);
		expect(ctx.ui.notify).toHaveBeenLastCalledWith(
			expect.stringContaining("inside the current workspace"),
			"error",
		);
		expect(branch).toHaveLength(0);
		expect(pi.sendUserMessage).not.toHaveBeenCalled();
		expect(parseGoalCommand('import "unfinished --yes --start')).toMatchObject({
			confirmed: false,
			start: false,
		});
	});

	it("parses import path without confirmation flags", () => {
		expect(parseGoalCommand("import docs/prd.md --yes")).toMatchObject({
			kind: "import",
			path: "docs/prd.md",
			confirmed: true,
		});
	});

	it("asks confirmation then creates a goal from imported file and offers start handoff", async () => {
		const cwd = await makeWorkspace();
		await mkdir(path.join(cwd, "docs"));
		await writeFile(path.join(cwd, "docs/prd.md"), prd);
		const { pi, ctx, branch } = createHarness(cwd, { confirm: false });
		ctx.ui.confirm.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

		await handleGoalCommand(pi, "import docs/prd.md", ctx);

		expect(ctx.waitForIdle).toHaveBeenCalledOnce();
		expect(ctx.ui.confirm).toHaveBeenCalledWith(
			"Create goal from import?",
			expect.stringContaining("Ship goal import"),
		);
		expect(ctx.ui.confirm.mock.calls[0]).toContainEqual(expect.stringContaining("- Reads markdown PRDs."));
		expect(ctx.ui.confirm.mock.calls[0]).toContainEqual(expect.stringContaining("- Stay inside workspace."));
		expect(ctx.ui.confirm).toHaveBeenCalledWith(
			"Start working on this goal now?",
			"Ship goal import from docs.",
		);
		expect(latestGoalEntry(branch).action).toBe("create");
		expect(latestGoalEntry(branch).state).toMatchObject({
			objective: "Ship goal import from docs.",
			acceptanceCriteria: ["Reads markdown PRDs.", "Stores source paths."],
			sourceDocs: [expect.objectContaining({ path: "docs/prd.md" })],
		});
		expect(pi.sendUserMessage).not.toHaveBeenCalled();
	});

	it("imports docs into an existing goal without rewriting objective and offers start handoff", async () => {
		const cwd = await makeWorkspace();
		await writeFile(path.join(cwd, "notes.md"), prd);
		const { pi, ctx, branch } = createHarness(cwd, { confirm: false });
		seedGoal(branch, { objective: "Original objective" });
		ctx.ui.confirm.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

		await handleGoalCommand(pi, "import notes.md", ctx);

		expect(ctx.ui.confirm).toHaveBeenCalledWith(
			"Import docs into current goal?",
			expect.stringContaining("Keep objective: Original objective"),
		);
		expect(ctx.ui.confirm).toHaveBeenCalledWith("Start working on this goal now?", "Original objective");
		expect(latestGoalEntry(branch).action).toBe("import-docs");
		expect(latestGoalEntry(branch).state?.objective).toBe("Original objective");
		expect(latestGoalEntry(branch).state?.sourceDocs).toEqual([
			expect.objectContaining({ path: "notes.md" }),
		]);
		expect(pi.sendUserMessage).not.toHaveBeenCalled();
	});

	it("bounds the import preview and explains --start before confirmation", async () => {
		const cwd = await makeWorkspace();
		const checks = Array.from({ length: 10 }, (_, i) => `- Check ${i + 1}`);
		await writeFile(path.join(cwd, "many.md"), ["# Acceptance criteria", ...checks].join("\n"));
		const { pi, ctx, branch } = createHarness(cwd, { confirm: false });
		await handleGoalCommand(pi, "import many.md --start", ctx);
		expect(ctx.ui.confirm.mock.calls[0]).toContainEqual(expect.stringContaining("7 more"));
		expect(ctx.ui.confirm.mock.calls[0]).toContainEqual(expect.stringContaining("Start work after import"));
		expect(branch).toHaveLength(0);
		expect(pi.sendUserMessage).not.toHaveBeenCalled();
	});

	it("queues imported goal start after explicit interactive confirmation", async () => {
		const cwd = await makeWorkspace();
		await writeFile(path.join(cwd, "prd.md"), prd);
		const { pi, ctx, branch } = createHarness(cwd, { confirm: false });
		ctx.ui.confirm.mockResolvedValueOnce(true).mockResolvedValueOnce(true);

		await handleGoalCommand(pi, "import prd.md", ctx);

		expect(latestGoalEntry(branch).action).toBe("create");
		expect(ctx.ui.confirm).toHaveBeenCalledWith(
			"Start working on this goal now?",
			"Ship goal import from docs.",
		);
		expect(pi.sendUserMessage).toHaveBeenCalledOnce();
		expect(pi.sendUserMessage).toHaveBeenCalledWith(
			expect.stringContaining("Start working toward active goal"),
			{
				deliverAs: "followUp",
				expandPromptTemplates: false,
			},
		);
	});

	it("starts imported goals immediately with --start in no-UI mode", async () => {
		const cwd = await makeWorkspace();
		await writeFile(path.join(cwd, "prd.md"), prd);
		const { pi, ctx, branch } = createHarness(cwd, { hasUI: false });

		await handleGoalCommand(pi, "import prd.md --yes --start", ctx);

		expect(latestGoalEntry(branch).action).toBe("create");
		expect(ctx.ui.confirm).not.toHaveBeenCalled();
		expect(pi.sendUserMessage).toHaveBeenCalledOnce();
		expect(pi.sendUserMessage).toHaveBeenCalledWith(
			expect.stringContaining("Start working toward active goal"),
			{
				deliverAs: "followUp",
				expandPromptTemplates: false,
			},
		);
	});

	it("does not start imported goals in no-UI mode without --start", async () => {
		const cwd = await makeWorkspace();
		await writeFile(path.join(cwd, "prd.md"), prd);
		const { pi, ctx, branch } = createHarness(cwd, { hasUI: false });

		await handleGoalCommand(pi, "import prd.md --yes", ctx);

		expect(latestGoalEntry(branch).action).toBe("create");
		expect(ctx.ui.confirm).not.toHaveBeenCalled();
		expect(pi.sendUserMessage).not.toHaveBeenCalled();
	});

	it("does not start when the import start handoff is denied", async () => {
		const cwd = await makeWorkspace();
		await writeFile(path.join(cwd, "prd.md"), prd);
		const { pi, ctx } = createHarness(cwd, { confirm: false });
		ctx.ui.confirm.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

		await handleGoalCommand(pi, "import prd.md", ctx);

		expect(ctx.ui.confirm).toHaveBeenCalledWith(
			"Start working on this goal now?",
			"Ship goal import from docs.",
		);
		expect(pi.sendUserMessage).not.toHaveBeenCalled();
	});

	it("does not start when goal changes while import start confirmation is pending", async () => {
		const cwd = await makeWorkspace();
		await writeFile(path.join(cwd, "prd.md"), prd);
		const { pi, ctx, branch } = createHarness(cwd, { confirm: true });
		ctx.ui.confirm.mockResolvedValueOnce(true).mockImplementationOnce(async () => {
			seedGoal(branch, { goalId: "replacement-goal", objective: "Replacement objective" });
			return true;
		});

		await handleGoalCommand(pi, "import prd.md", ctx);

		expect(branch).toHaveLength(2);
		expect(latestGoalEntry(branch).state?.objective).toBe("Replacement objective");
		expect(pi.sendUserMessage).not.toHaveBeenCalled();
		expect(ctx.ui.notify).toHaveBeenLastCalledWith(
			expect.stringContaining("Goal changed before starting"),
			"error",
		);
	});

	it("aborts when the active goal changes while an import confirmation is pending", async () => {
		const cwd = await makeWorkspace();
		await writeFile(path.join(cwd, "notes.md"), prd);
		const { pi, ctx, branch } = createHarness(cwd, { confirm: false });
		seedGoal(branch, { objective: "Original objective" });
		ctx.ui.confirm.mockClear();

		ctx.ui.confirm.mockImplementationOnce(async () => {
			seedGoal(branch, { goalId: "replacement-goal", objective: "Replacement objective" });
			return true;
		});
		await handleGoalCommand(pi, "import notes.md", ctx);

		expect(branch).toHaveLength(2);
		expect(latestGoalEntry(branch).action).toBe("create");
		expect(latestGoalEntry(branch).state?.objective).toBe("Replacement objective");
		expect(ctx.ui.notify).toHaveBeenLastCalledWith(
			expect.stringContaining("Goal changed before saving"),
			"error",
		);
	});

	it("rejects import into paused or complete goals without mutating state", async () => {
		const cwd = await makeWorkspace();
		await writeFile(path.join(cwd, "prd.md"), prd);

		const paused = createHarness(cwd, { confirm: true });
		seedGoal(paused.branch, { objective: "Paused objective" });
		await handleGoalCommand(paused.pi, "pause", paused.ctx);
		const pausedEntries = paused.branch.length;

		await handleGoalCommand(paused.pi, "import prd.md --yes", paused.ctx);

		expect(paused.branch).toHaveLength(pausedEntries);
		expect(latestGoalEntry(paused.branch).state?.status).toBe("paused");
		expect(paused.ctx.ui.notify).toHaveBeenLastCalledWith(
			expect.stringContaining("Cannot import docs into a paused goal"),
			"error",
		);

		const complete = createHarness(cwd, { confirm: true });
		seedGoal(complete.branch, { objective: "Complete objective" });
		await handleGoalCommand(complete.pi, "complete --yes", complete.ctx);
		const completeEntries = complete.branch.length;

		await handleGoalCommand(complete.pi, "import prd.md --yes", complete.ctx);

		expect(complete.branch).toHaveLength(completeEntries);
		expect(latestGoalEntry(complete.branch).state?.status).toBe("complete");
		expect(complete.ctx.ui.notify).toHaveBeenLastCalledWith(
			expect.stringContaining("Cannot import docs into a complete goal"),
			"error",
		);
	});

	it("requires --yes for import in no-UI mode after extraction", async () => {
		const cwd = await makeWorkspace();
		await writeFile(path.join(cwd, "prd.md"), prd);
		const { pi, ctx, branch } = createHarness(cwd, { hasUI: false });

		await handleGoalCommand(pi, "import prd.md", ctx);
		expect(branch).toHaveLength(0);
		expect(ctx.ui.notify).toHaveBeenLastCalledWith(expect.stringContaining("requires --yes"), "error");

		await handleGoalCommand(pi, "import prd.md --yes", ctx);
		expect(latestGoalEntry(branch).action).toBe("create");
	});
});
