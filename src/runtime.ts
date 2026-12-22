import { isDeepStrictEqual } from "node:util";
import type { AgentActivityOutcome, ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { startActiveGoal } from "./commands.js";
import { loadGoalState } from "./state.js";
import { applyGoalUi, renderContinuationStatus } from "./ui.js";
import {
	GOAL_CONTEXT_CUSTOM_TYPE,
	GOAL_SYSTEM_PROMPT_SECTION,
	isGoalDraftingPrompt,
	renderContinuationPrompt,
	renderGoalSystemPromptSection,
} from "./prompts.js";

import type { GoalState } from "./types.js";

export const GOAL_CONTINUATION_CUSTOM_TYPE = "goal-continuation";
export const DEFAULT_GOAL_CONTINUATION_MAX_TURNS = 3;

interface GoalRuntimeContext {
	sessionManager: { getBranch(): Array<{ type: string; customType?: string; data?: unknown }> };
}

interface ContinuationContext extends GoalRuntimeContext {
	isIdle?: () => boolean;
	hasPendingMessages?: () => boolean;
	mode?: "tui" | "rpc" | "json" | "print";
	hasUI?: boolean;
	ui?: {
		setStatus?: (key: string, value: string | undefined) => void;
		setWidget?: (key: string, value: string[] | undefined) => void;
	};
}

interface ContinuationAPI {
	appendEntry(customType: string, data?: unknown): unknown;
	sendUserMessage(
		message: string,
		options?: { deliverAs?: "followUp" | "steer"; expandPromptTemplates?: boolean },
	): unknown;
	getFlag?: (name: string) => unknown;
}

export interface GoalContinuationRecord {
	action: "queued" | "started" | "stopped" | "completed-turn";
	goalId: string;
	at: number;
	reason?: GoalContinuationStopReason;
	turnCount: number;
}

export type GoalContinuationStopReason =
	| "disabled"
	| "not-active"
	| "busy"
	| "pending-messages"
	| "stale-goal"
	| "duplicate-queue"
	| "blocked"
	| "no-progress"
	| "max-turns"
	| "error"
	| "user-interrupt";

export interface GoalContinuationState {
	queuedGoalId?: string;
	runningGoalId?: string;
	progressAtStart?: GoalState["progress"];
	stoppedGoalId?: string;
	stoppedReason?: GoalContinuationStopReason;
	turnCounts: Map<string, number>;
}

export interface GoalContinuationDecision {
	queued: boolean;
	reason?: GoalContinuationStopReason;
	goalId?: string;
}

interface GoalRun {
	outcome?: AgentActivityOutcome;
	draft?: "requested" | "reviewed";
	reviewedGoalId?: string;
	interrupted?: boolean;
}

export function registerGoalRuntime(pi: ExtensionAPI) {
	const continuationState = createGoalContinuationState();
	let run: GoalRun = {};

	pi.registerFlag?.("goal-continuation", {
		description: "Opt in to automatic idle continuation for active /goal state",
		type: "boolean",
		default: false,
	});
	pi.registerFlag?.("goal-continuation-max-turns", {
		description: "Maximum automatic continuation turns per goal",
		type: "string",
		default: String(DEFAULT_GOAL_CONTINUATION_MAX_TURNS),
	});

	pi.on("before_agent_start", (event, ctx) => {
		// An input hook can consume a submitted draft before a run starts.
		if (event.messageType === "user" && isGoalDraftingPrompt(event.prompt)) {
			run.draft = "requested";
			return;
		}
		const goal = loadGoalState(ctx);
		if (!isActiveGoal(goal)) return;
		event.systemPromptOptions.sections[GOAL_SYSTEM_PROMPT_SECTION] = renderGoalSystemPromptSection(goal);
	});

	pi.on("tool_call", ({ toolName }) => {
		if (!run.draft) return;
		// Pi runs every call in a batch, even after a tool returns terminate: true.
		if (run.draft === "requested" && toolName === "propose_goal_draft") return;
		return {
			block: true,
			terminate: true,
			reason:
				run.draft === "reviewed"
					? "This run already reviewed a goal proposal."
					: "Only propose_goal_draft is allowed during /goal drafting.",
		};
	});

	pi.on("context", (event) => {
		// Resumed sessions may still contain snapshots from before structured sections.
		const messages = event.messages.filter(
			(message) => message.role !== "custom" || message.customType !== GOAL_CONTEXT_CUSTOM_TYPE,
		);
		if (messages.length !== event.messages.length) return { messages };
	});

	pi.on("input", (event, ctx) => {
		if (event.source === "extension") return;
		// Pi may drain user input before the settlement hook sees the queue.
		if (event.streamingBehavior || !ctx.isIdle()) run.interrupted = true;
		if (continuationState.queuedGoalId || continuationState.runningGoalId) {
			stopGoalContinuation(pi, continuationState, "user-interrupt");
			updateContinuationStatus(ctx, continuationState);
		}
	});

	pi.on("agent_start", (_event, ctx) => {
		startQueuedGoalContinuation(pi, continuationState, ctx);
	});

	pi.on("agent_before_settle", (event) => {
		run.outcome = event.outcome;
	});

	pi.on("agent_settled", async (event, ctx) => {
		const { outcome, draft, reviewedGoalId, interrupted } = run;
		run = {};
		if (event.aborted || interrupted || outcome === "aborted" || outcome === "error") {
			stopGoalContinuation(pi, continuationState, outcome === "error" ? "error" : "user-interrupt");
			updateContinuationStatus(ctx, continuationState);
			return;
		}
		if (outcome !== "completed") return;
		const stopped = finishRunningGoalContinuation(pi, continuationState, ctx);
		if (draft) {
			// A follow-up inside the drafting run would reuse its stale system prompt.
			if (reviewedGoalId && ctx.isIdle() && !ctx.hasPendingMessages()) {
				await startActiveGoal(pi, ctx, reviewedGoalId);
			}
			return;
		}
		if (!stopped) await maybeQueueGoalContinuation(pi, continuationState, ctx);
	});

	pi.on("session_start", (_event, ctx) => {
		refreshGoalUi(ctx);
		updateContinuationStatus(ctx, continuationState);
	});

	pi.on("session_shutdown", (_event, ctx) => {
		run = {};
		stopGoalContinuation(pi, continuationState, "stale-goal");
		updateContinuationStatus(ctx, continuationState);
	});

	pi.on("session_tree", (_event, ctx) => {
		run = {};
		stopGoalContinuation(pi, continuationState, "stale-goal");
		refreshGoalUi(ctx);
		updateContinuationStatus(ctx, continuationState);
	});

	return {
		interruptRun() {
			run.interrupted = true;
		},
		onDraftReview(goalId?: string) {
			run.draft = "reviewed";
			run.reviewedGoalId = goalId;
		},
	};
}

export function createGoalContinuationState(): GoalContinuationState {
	return { turnCounts: new Map() };
}

export async function maybeQueueGoalContinuation(
	api: ContinuationAPI,
	state: GoalContinuationState,
	ctx: ContinuationContext,
	now = Date.now(),
): Promise<GoalContinuationDecision> {
	if (api.getFlag?.("goal-continuation") !== true) return stopDecision("disabled");
	if (state.queuedGoalId || state.runningGoalId)
		return stopDecision("duplicate-queue", state.queuedGoalId ?? state.runningGoalId);
	if (ctx.isIdle?.() !== true) return stopDecision("busy");
	if (ctx.hasPendingMessages?.() === true) return stopDecision("pending-messages");

	const goal = loadGoalState(ctx);
	if (!isActiveGoal(goal)) return stopDecision("not-active");
	if (state.stoppedGoalId === goal.goalId && state.stoppedReason === "no-progress")
		return stopDecision("no-progress", goal.goalId);
	if (state.stoppedGoalId === goal.goalId && state.stoppedReason === "user-interrupt")
		return stopDecision("user-interrupt", goal.goalId);
	const maxTurns = getMaxContinuationTurns(api);
	const turnCount = state.turnCounts.get(goal.goalId) ?? 0;
	if (turnCount >= maxTurns) return stopDecision("max-turns", goal.goalId);

	const rechecked = loadGoalState(ctx);
	if (!isActiveGoal(rechecked) || rechecked.goalId !== goal.goalId)
		return stopDecision("stale-goal", goal.goalId);
	if (rechecked.progress.blocked.length) return stopDecision("blocked", goal.goalId);

	state.queuedGoalId = goal.goalId;
	recordGoalContinuation(api, { action: "queued", goalId: goal.goalId, at: now, turnCount });
	updateContinuationStatus(ctx, state);
	api.sendUserMessage(renderContinuationPrompt(goal), {
		deliverAs: "followUp",
		expandPromptTemplates: false,
	});
	return { queued: true, goalId: goal.goalId };
}

export function startQueuedGoalContinuation(
	api: ContinuationAPI,
	state: GoalContinuationState,
	ctx: ContinuationContext,
	now = Date.now(),
): void {
	const goalId = state.queuedGoalId;
	if (!goalId) return;
	const goal = loadGoalState(ctx);
	if (!isActiveGoal(goal) || goal.goalId !== goalId) {
		stopGoalContinuation(api, state, "stale-goal", now);
		updateContinuationStatus(ctx, state);
		return;
	}
	if (goal.progress.blocked.length) {
		stopGoalContinuation(api, state, "blocked", now);
		updateContinuationStatus(ctx, state);
		return;
	}
	const turnCount = (state.turnCounts.get(goalId) ?? 0) + 1;
	state.turnCounts.set(goalId, turnCount);
	state.queuedGoalId = undefined;
	state.runningGoalId = goalId;
	state.progressAtStart = goal.progress;
	state.stoppedGoalId = undefined;
	state.stoppedReason = undefined;
	recordGoalContinuation(api, { action: "started", goalId, at: now, turnCount });
	updateContinuationStatus(ctx, state);
}

export function finishRunningGoalContinuation(
	api: ContinuationAPI,
	state: GoalContinuationState,
	ctx: ContinuationContext,
	now = Date.now(),
): GoalContinuationStopReason | undefined {
	const goalId = state.runningGoalId;
	if (!goalId) return undefined;
	const turnCount = state.turnCounts.get(goalId) ?? 0;
	const goal = loadGoalState(ctx);
	let reason: GoalContinuationStopReason | undefined;
	if (!isActiveGoal(goal) || goal.goalId !== goalId) reason = "stale-goal";
	else if (goal.progress.blocked.length) reason = "blocked";
	else if (isDeepStrictEqual(state.progressAtStart, goal.progress)) reason = "no-progress";
	else if (turnCount >= getMaxContinuationTurns(api)) reason = "max-turns";

	if (reason) stopGoalContinuation(api, state, reason, now);
	else {
		state.runningGoalId = undefined;
		state.progressAtStart = undefined;
		recordGoalContinuation(api, { action: "completed-turn", goalId, at: now, turnCount });
	}
	updateContinuationStatus(ctx, state);
	return reason;
}

export function stopGoalContinuation(
	api: ContinuationAPI,
	state: GoalContinuationState,
	reason: GoalContinuationStopReason,
	now = Date.now(),
): void {
	const goalId = state.runningGoalId ?? state.queuedGoalId;
	state.queuedGoalId = undefined;
	state.runningGoalId = undefined;
	state.progressAtStart = undefined;
	if (!goalId) return;
	state.stoppedGoalId = goalId;
	state.stoppedReason = reason;
	recordGoalContinuation(api, {
		action: "stopped",
		goalId,
		at: now,
		turnCount: state.turnCounts.get(goalId) ?? 0,
		reason,
	});
}

function recordGoalContinuation(api: ContinuationAPI, record: GoalContinuationRecord): void {
	api.appendEntry(GOAL_CONTINUATION_CUSTOM_TYPE, record);
}

function refreshGoalUi(ctx: ContinuationContext): void {
	applyGoalUi(ctx, loadGoalState(ctx));
}

function updateContinuationStatus(ctx: ContinuationContext, state: GoalContinuationState): void {
	if (state.queuedGoalId) {
		ctx.ui?.setStatus?.("goal-continuation", renderContinuationStatus("queued"));
		return;
	}
	if (state.runningGoalId) {
		ctx.ui?.setStatus?.("goal-continuation", renderContinuationStatus("running"));
		return;
	}
	ctx.ui?.setStatus?.("goal-continuation", undefined);
}

function getMaxContinuationTurns(api: ContinuationAPI): number {
	const configured = api.getFlag?.("goal-continuation-max-turns");
	const value =
		typeof configured === "number" ? configured : typeof configured === "string" ? Number(configured) : NaN;
	return Number.isFinite(value) && value > 0 ? Math.floor(value) : DEFAULT_GOAL_CONTINUATION_MAX_TURNS;
}

function stopDecision(reason: GoalContinuationStopReason, goalId?: string): GoalContinuationDecision {
	return { queued: false, reason, goalId };
}

function isActiveGoal(goal: GoalState | null): goal is GoalState {
	return goal !== null && goal.status === "active";
}
