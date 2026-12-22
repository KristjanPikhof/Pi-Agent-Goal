import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	fauxAssistantMessage as reply,
	fauxProvider,
	fauxToolCall,
	getCurrentSystemPrompt,
	InMemoryModelsStore,
} from "@earendil-works/pi-ai";
import {
	createAgentSession,
	DefaultResourceLoader,
	ModelRuntime,
	SessionManager,
	SettingsManager,
	type ExtensionUIContext,
} from "@earendil-works/pi-coding-agent";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import goalExtension, {
	loadGoalState,
	renderGoalAgentDraftingPrompt,
	toGoalStateEntry,
} from "../../src/index.js";

async function openSession({ active = true, continuation = false } = {}) {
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
		retry: { enabled: false },
		compaction: { enabled: false, keepRecentTokens: 100 },
	});
	const resourceLoader = new DefaultResourceLoader({
		cwd,
		agentDir,
		settingsManager,
		extensionFactories: [goalExtension],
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
	await session.bindExtensions({ uiContext: ui as unknown as ExtensionUIContext, mode: "tui", onError });
	return { session, provider, ui, sessionManager };
}

const draft = reply(
	fauxToolCall("propose_goal_draft", {
		objective: "New objective",
		acceptanceCriteria: ["Check the result"],
	}),
	{ stopReason: "toolUse" },
);

describe("Pi SDK goal lifecycle", () => {
	it.each([false, true])("starts the reviewed objective once (existing goal: %s)", async (active) => {
		const { session, provider } = await openSession({ active });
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

	it("continues a successful active goal once and stops on no progress", async () => {
		const { session, provider } = await openSession({ continuation: true });
		provider.setResponses([reply("Done for now"), reply("No progress")]);
		await session.prompt("Work");
		expect(provider.state.callCount).toBe(2);
	});
});
