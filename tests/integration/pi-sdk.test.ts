import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	fauxAssistantMessage as reply,
	fauxProvider,
	fauxToolCall,
	getCurrentSystemPrompt,
	getCurrentTools,
	InMemoryModelsStore,
} from "@earendil-works/pi-ai";
import {
	createAgentSession,
	createCodemodeExtension,
	DefaultResourceLoader,
	ModelRuntime,
	SessionManager,
	SettingsManager,
	type ExtensionFactory,
	type ExtensionUIContext,
} from "@earendil-works/pi-coding-agent";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import goalExtension, {
	loadGoalState,
	renderContinuationPrompt,
	renderGoalAgentDraftingPrompt,
	renderGoalStartPrompt,
	toGoalStateEntry,
} from "../../src/index.js";

async function openSession({
	active = true,
	continuation = false,
	codemode = false,
	extra = [] as ExtensionFactory[],
} = {}) {
	const cwd = await mkdtemp(join(tmpdir(), "pi-goal-sdk-"));
	const agentDir = join(cwd, "agent");
	const provider = fauxProvider({ tokensPerSecond: 1_000_000 });
	const modelRuntime = await ModelRuntime.create({
		authPath: join(agentDir, "auth.json"),
		modelsPath: null,
		modelsStore: new InMemoryModelsStore(),
		refreshOnCreate: false,
	});
	modelRuntime.registerNativeProvider(provider.provider);
	const settingsManager = SettingsManager.inMemory({
		defaultTools: codemode ? ["+codemode"] : undefined,
		retry: { enabled: false },
		compaction: { enabled: false, keepRecentTokens: 100 },
	});
	const resourceLoader = new DefaultResourceLoader({
		cwd,
		agentDir,
		settingsManager,
		extensionFactories: [
			goalExtension,
			...(codemode ? [createCodemodeExtension({ mode: "only" })] : []),
			...extra,
		],
		noExtensions: true,
		noSkills: true,
		noThemes: true,
		noPromptTemplates: true,
		noContextFiles: true,
	});
	await resourceLoader.reload();
	const sessionManager = SessionManager.inMemory(cwd);
	if (active) {
		sessionManager.appendCustomEntry(
			"goal-state",
			toGoalStateEntry(
				{
					action: "create",
					goalId: "original",
					objective: "Original objective",
					now: 1,
					constraints: ["Preserve <literal> values"],
				},
				null,
			),
		);
	}
	const { session } = await createAgentSession({
		cwd,
		agentDir,
		resourceLoader,
		sessionManager,
		settingsManager,
		modelRuntime,
		model: provider.getModel(),
	});
	const onError = vi.fn();
	onTestFinished(async () => {
		session.dispose();
		await modelRuntime.dispose();
		await rm(cwd, { force: true, recursive: true });
		expect(onError).not.toHaveBeenCalled();
	});
	const ui = {
		confirm: vi.fn(async () => true),
		select: vi.fn(async () => "Start"),
		editor: vi.fn(),
		notify: vi.fn(),
		setStatus: vi.fn(),
		setWidget: vi.fn(),
	};
	if (continuation) session.extensionRunner.setFlagValue("goal-continuation", true);
	await session.bindExtensions({
		uiContext: ui as unknown as ExtensionUIContext,
		mode: "tui",
		onError,
		commandContextActions: {
			waitForIdle: () => session.waitForIdle(),
			newSession: vi.fn(),
			fork: vi.fn(),
			navigateTree: vi.fn(),
			switchSession: vi.fn(),
			reload: vi.fn(),
		},
	});
	return { session, provider, ui, sessionManager, cwd };
}

const draft = reply(
	fauxToolCall("propose_goal_draft", {
		objective: "New objective",
		acceptanceCriteria: ["Check the result"],
	}),
	{ stopReason: "toolUse" },
);

describe("Pi SDK goal lifecycle", () => {
	it("shows just the request in the transcript while the agent receives the protected draft", async () => {
		const { session, provider, sessionManager, ui } = await openSession();
		const goal = loadGoalState({ sessionManager })!;
		const request = `Don't change "A & B". Report \`<items>\` and the literal &amp;.\n\n\`\`\`ts\nif (a < b) return;\n\`\`\``;
		const prompt = renderGoalAgentDraftingPrompt(request, { currentGoal: goal });
		let received = "";
		ui.select.mockResolvedValueOnce("Cancel");
		provider.setResponses([
			(ctx) => {
				received = JSON.stringify(ctx.messages.at(-1));
				return draft;
			},
		]);
		await session.prompt(`/goal ${request} --replace`);
		await vi.waitFor(() => expect(received).not.toBe(""));
		await session.waitForIdle();
		expect(received).toContain(JSON.stringify(prompt));
		expect(ui.notify).not.toHaveBeenCalledWith("Goal draft queued for review.", "info");
		const [transform] = session.extensionRunner.getMarkdownTransformers();
		const render = (text: string, messageType: "user" | "assistant" = "user") =>
			transform(text, { messageType, isStreaming: false, availableWidth: 80 });
		expect(render(prompt)).toBe(`**/goal**\n\n${request}`);
		expect(render(prompt, "assistant")).toBe(prompt);
		expect(render(`Here's a prompt:\n${prompt}`)).toBe(`Here's a prompt:\n${prompt}`);
		expect(render(`${prompt}\nKeep this`)).toBe(`${prompt}\nKeep this`);
		expect(render(renderGoalStartPrompt(goal))).toBe("**Starting goal**");
		expect(render(renderContinuationPrompt(goal))).toBe("**Continuing goal automatically**");
		expect(render("Start working toward active goal today.")).toBe("Start working toward active goal today.");
	});

	it("keeps review and terminal decisions directly available in Codemode only", async () => {
		const { session, provider } = await openSession({ codemode: true });
		const read = session.getToolDefinition("get_goal");
		expect(read?.annotations?.readOnlyHint).toBe(true);
		let declared: string[] = [];
		let scriptResult = "";
		provider.setResponses([
			(ctx) => {
				declared = getCurrentTools(ctx.messages).map((tool) => tool.name);
				return reply(
					fauxToolCall("codemode", {
						code: `
					await tools.update_goal_progress({summary: "Saved"});
					const {goal} = await tools.get_goal({});
					return goal.objective + ": " + goal.progress.lastSummary;
				`,
					}),
					{ stopReason: "toolUse" },
				);
			},
			(ctx) => {
				scriptResult = JSON.stringify(ctx.messages.at(-1));
				return reply("OK");
			},
		]);
		await session.prompt("Record and read progress");
		expect(declared).toEqual(
			expect.arrayContaining(["codemode", "propose_goal_draft", "create_goal", "complete_goal"]),
		);
		expect(declared).not.toContain("get_goal");
		expect(declared).not.toContain("update_goal_progress");
		expect(scriptResult).toContain("Original objective: Saved");
	});

	it("keeps native conversation summaries and restores the current goal after repeated compactions", async () => {
		const { session, provider, sessionManager } = await openSession();
		sessionManager.appendCustomEntry(
			"goal-state",
			toGoalStateEntry(
				{ action: "progress", goalId: "original", now: 2, progress: { done: ["Checked <input>"] } },
				loadGoalState({ sessionManager }),
			),
		);
		for (const iteration of [1, 2]) {
			const decision = `Important decision ${iteration}`;
			let summaryInput = "";
			provider.setResponses([
				reply("Recorded"),
				reply("OK"),
				(ctx) => {
					summaryInput = JSON.stringify(ctx.messages);
					return reply(`Summary ${iteration}`);
				},
			]);
			await session.prompt(decision + " earlier details".repeat(60));
			await session.prompt("Recent work".repeat(80));
			const result = await session.compact("Keep the decisions");
			expect(summaryInput).toContain(decision);
			expect(summaryInput).toContain("Keep the decisions");
			if (iteration === 2) expect(summaryInput).toContain("Summary 1");
			expect(result.summary).toBe(`Summary ${iteration}`);
			expect(loadGoalState({ sessionManager })?.goalId).toBe("original");
		}
		let prompt = "";
		provider.setResponses([
			(ctx) => {
				prompt = getCurrentSystemPrompt(ctx.messages);
				return reply("OK");
			},
		]);
		await session.prompt("Continue");
		expect(prompt.match(/<goal_context /g)).toHaveLength(1);
		expect(prompt).toContain("Objective: Original objective");
		expect(prompt).toContain("Preserve &lt;literal&gt; values");
		expect(prompt).toContain("Checked &lt;input&gt;");
		expect(prompt).not.toContain("No progress recorded yet.");
	});

	it("filters even matching legacy goal messages from resumed conversations", async () => {
		const { session, provider, sessionManager } = await openSession();
		sessionManager.appendCustomMessageEntry("goal-context", "Outdated content", false, {
			goalId: "original",
		});
		sessionManager.appendCustomMessageEntry("other", "Unrelated content", false);
		session.refreshContext();
		let messages = "";
		provider.setResponses([
			(ctx) => {
				messages = JSON.stringify(ctx.messages);
				return reply("OK");
			},
		]);
		await session.prompt("Continue");
		expect(messages).toContain("Unrelated content");
		expect(messages).not.toContain("Outdated content");
	});

	it("does not pursue the old goal if a replacement draft gets only a prose reply", async () => {
		const { session, provider, sessionManager } = await openSession({ continuation: true });
		let prompt = "";
		provider.setResponses([
			(ctx) => {
				prompt = getCurrentSystemPrompt(ctx.messages);
				return reply("I need more information");
			},
			reply("Unexpected continuation"),
		]);
		await session.prompt("/goal New objective --replace --start");
		await vi.waitFor(() => expect(prompt).not.toBe(""));
		await session.waitForIdle();
		expect(provider.state.callCount).toBe(1);
		expect(prompt).not.toContain("<goal_context ");
		expect(loadGoalState({ sessionManager })?.goalId).toBe("original");
	});

	it.each([
		["create_goal", { objective: "Unreviewed", explicit_request: true }],
		["complete_goal", { evidence: "Unreviewed" }],
		["update_goal_progress", { summary: "Unreviewed" }],
		["codemode", { code: 'await tools.update_goal_progress({summary: "Unreviewed"})' }],
	] as const)("prevents %s from changing a goal during drafting", async (tool, args) => {
		const { session, provider, sessionManager } = await openSession({
			active: tool !== "create_goal",
			codemode: tool === "codemode",
		});
		const original = loadGoalState({ sessionManager });
		provider.setResponses([reply(fauxToolCall(tool, args), { stopReason: "toolUse" }), reply("Stopped")]);
		await session.prompt("/goal New objective --replace --start");
		await vi.waitFor(() => expect(provider.state.callCount).toBeGreaterThan(0));
		await session.waitForIdle();
		expect(loadGoalState({ sessionManager })).toEqual(original);
	});

	it.each(["Cancel", "Start"])("keeps file writes out of a draft batch through %s", async (choice) => {
		const { session, provider, ui, cwd } = await openSession({ active: false });
		ui.select.mockResolvedValueOnce(choice);
		const write = (path: string) => fauxToolCall("write", { path, content: "written" });
		provider.setResponses([
			reply([write("before"), ...draft.content, write("after")], { stopReason: "toolUse" }),
			reply(write("approved"), { stopReason: "toolUse" }),
			reply("Done"),
		]);
		await session.prompt(renderGoalAgentDraftingPrompt("Write a file"));
		expect(ui.select).toHaveBeenCalledOnce();
		for (const name of ["before", "after"]) {
			await expect(readFile(join(cwd, name))).rejects.toMatchObject({ code: "ENOENT" });
		}
		expect(session.getActiveToolNames()).toContain("write");
		if (choice === "Start") expect(await readFile(join(cwd, "approved"), "utf8")).toBe("written");
		else expect(provider.state.callCount).toBe(1);
	});

	it.each(["Cancel", "Start"])("honors the first %s when a reply includes two proposals", async (choice) => {
		const { session, provider, sessionManager, ui } = await openSession({ active: false });
		ui.select.mockResolvedValueOnce(choice);
		const proposals = ["First", "Second"].map((objective) =>
			fauxToolCall("propose_goal_draft", { objective, acceptanceCriteria: ["Verify"] }),
		);
		provider.setResponses([reply(proposals, { stopReason: "toolUse" }), reply("Started")]);
		await session.prompt(renderGoalAgentDraftingPrompt("First"));
		expect(ui.select).toHaveBeenCalledOnce();
		expect(loadGoalState({ sessionManager })?.objective).toBe(choice === "Start" ? "First" : undefined);
		expect(provider.state.callCount).toBe(choice === "Start" ? 2 : 1);
	});

	it("keeps goal context on an explicit start after another extension handles a draft", async () => {
		const intercepted = vi.fn();
		const { session, provider } = await openSession({
			extra: [
				(pi) => {
					pi.on("input", (event) => {
						if (!event.text.includes("<goal_request>")) return;
						intercepted();
						return { action: "handled" };
					});
				},
			],
		});
		let prompt = "";
		provider.setResponses([
			(ctx) => {
				prompt = getCurrentSystemPrompt(ctx.messages);
				return reply("Started");
			},
		]);
		await session.prompt("/goal New objective --replace");
		await vi.waitFor(() => expect(intercepted).toHaveBeenCalledOnce());
		await session.prompt("/goal start");
		await vi.waitFor(() => expect(prompt).not.toBe(""));
		await session.waitForIdle();
		expect(prompt).toContain("Objective: Original objective");
		expect(provider.state.callCount).toBe(1);
	});

	it.each(["work", "review"])("applies a pause during %s before any extra run", async (phase) => {
		const { session, provider, sessionManager, ui } = await openSession({ continuation: true });
		let pause: Promise<void> | undefined;
		ui.select.mockImplementationOnce(async () => {
			pause = session.prompt("/goal pause");
			return "Start";
		});
		provider.setResponses([
			() => {
				if (phase === "review") return draft;
				pause = session.prompt("/goal pause");
				return reply("Finished this step");
			},
			reply("Unexpected start"),
			reply("Unexpected continuation"),
		]);
		await session.prompt("Work");
		await pause;
		expect(loadGoalState({ sessionManager })?.status).toBe("paused");
		expect(provider.state.callCount).toBe(1);
	});

	it("honors user input during draft review without sending an extra start", async () => {
		const { session, provider, ui } = await openSession({ continuation: true });
		ui.select.mockImplementationOnce(async () => {
			await session.followUp("Wait for my next instruction");
			return "Start";
		});
		let next = "";
		provider.setResponses([
			draft,
			(ctx) => {
				next = JSON.stringify(ctx.messages.at(-1));
				return reply("OK");
			},
			reply("Unexpected start"),
			reply("Unexpected continuation"),
		]);
		await session.prompt(renderGoalAgentDraftingPrompt("New objective"));
		expect(next).toContain("Wait for my next instruction");
		expect(provider.state.callCount).toBe(2);
	});

	it("does not save or start when aborted during approval", async () => {
		const { session, provider, ui, sessionManager } = await openSession({ continuation: true });
		ui.select.mockImplementationOnce(async () => {
			void session.abort();
			return "Start";
		});
		provider.setResponses([draft, reply("Unexpected start")]);
		await session.prompt(renderGoalAgentDraftingPrompt("New objective"));
		expect(loadGoalState({ sessionManager })?.goalId).toBe("original");
		expect(provider.state.callCount).toBe(1);
	});

	it.each([false, true])("starts the reviewed objective once (existing goal: %s)", async (active) => {
		const { session, provider, ui } = await openSession({ active });
		let prompt = "";
		provider.setResponses([
			draft,
			(ctx) => {
				prompt = getCurrentSystemPrompt(ctx.messages);
				return reply("Started");
			},
		]);
		await session.prompt(renderGoalAgentDraftingPrompt("New objective"));
		expect(provider.state.callCount).toBe(2);
		expect(ui.notify).not.toHaveBeenCalledWith("Goal start queued.", "info");
		expect(prompt).toContain("Objective: New objective");
		expect(prompt).toContain("Check the result");
		expect(prompt).not.toContain("Original objective");
	});

	it.each(["abort", "error", "cancel", "decline"])(
		"stops after %s with continuation enabled",
		async (reason) => {
			const { session, provider, ui, sessionManager } = await openSession({ continuation: true });
			if (reason === "decline") ui.confirm.mockResolvedValue(false);
			if (reason === "cancel") ui.select.mockResolvedValue("Cancel");
			provider.setResponses([
				() => {
					if (reason === "abort") {
						void session.abort();
						return reply("Interrupted");
					}
					return reason === "error"
						? reply("", { stopReason: "error", errorMessage: "Terminal failure" })
						: draft;
				},
				reply("Unexpected request"),
			]);
			await session.prompt("Stop here");
			expect(provider.state.callCount).toBe(1);
			expect(loadGoalState({ sessionManager })?.goalId).toBe("original");
		},
	);

	it("requires evidence and lets the model deliver the result without another automatic run", async () => {
		const { session, provider, sessionManager } = await openSession({ continuation: true });
		const evidence = "Compared all sections. Only /reset is missing.";
		let validation = "";
		let completion = "";
		provider.setResponses([
			reply(fauxToolCall("complete_goal", {}), { stopReason: "toolUse" }),
			(ctx) => {
				validation = JSON.stringify(ctx.messages.at(-1));
				return reply(fauxToolCall("complete_goal", { evidence }), { stopReason: "toolUse" });
			},
			(ctx) => {
				completion = JSON.stringify(ctx.messages.at(-1));
				return reply("Missing endpoint: /reset");
			},
		]);
		await session.prompt("Report missing endpoints");
		expect(validation).toContain("evidence");
		expect(completion).toContain(evidence);
		expect(loadGoalState({ sessionManager })?.status).toBe("complete");
		expect(session.getLastAssistantText()).toBe("Missing endpoint: /reset");
		expect(provider.state.callCount).toBe(3);
	});

	it.each([false, true])("waits on a saved blocker (automatic: %s)", async (automatic) => {
		const { session, provider, sessionManager } = await openSession({ continuation: true });
		const progress = (blocked: string[]) =>
			reply(fauxToolCall("update_goal_progress", { blocked }), { stopReason: "toolUse" });
		provider.setResponses([
			...(automatic ? [reply("Checked the first section")] : []),
			progress(["Need the API spec"]),
			reply("Please supply the API spec."),
			reply("Unexpected continuation"),
		]);
		await session.prompt("Compare the docs");
		expect(session.getLastAssistantText()).toBe("Please supply the API spec.");
		expect(loadGoalState({ sessionManager })?.progress.blocked).toEqual(["Need the API spec"]);
		let prompt = "";
		provider.setResponses([
			(ctx) => {
				prompt = getCurrentSystemPrompt(ctx.messages);
				return progress([]);
			},
			reply("Spec received"),
			reply("Resumed comparison"),
		]);
		await session.prompt("Here is the spec");
		expect(prompt).toContain("Blocked: Need the API spec");
		expect(loadGoalState({ sessionManager })?.progress.blocked).toEqual([]);
		expect(session.getLastAssistantText()).toBe("Resumed comparison");
	});

	it("stops after a continuation that saves the same progress again", async () => {
		const { session, provider } = await openSession({ continuation: true });
		provider.setResponses([
			reply("First step"),
			reply(fauxToolCall("update_goal_progress", { done: [] }), { stopReason: "toolUse" }),
			reply("Nothing changed"),
			reply("Unexpected continuation"),
		]);
		await session.prompt("Work");
		expect(provider.state.callCount).toBe(3);
	});

	it("continues a successful active goal once and stops on no progress", async () => {
		const { session, provider } = await openSession({ continuation: true });
		provider.setResponses([reply("Done for now"), reply("No progress")]);
		await session.prompt("Work");
		expect(provider.state.callCount).toBe(2);
	});
});
