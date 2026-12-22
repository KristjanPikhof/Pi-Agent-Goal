import { describe, expect, it } from "vitest";
import {
	renderGoalAgentDraftingPrompt,
	renderGoalSystemPromptSection,
	renderGoalStartPrompt,
} from "../src/prompts.js";

import type { GoalState } from "../src/types.js";

function goal(overrides: Partial<GoalState> = {}): GoalState {
	return {
		version: 1,
		goalId: "goal-1",
		objective: "Ship <runtime> & preserve context",
		status: "active",
		sourceDocs: [
			{
				path: "docs/prd.md",
				kind: "prd",
				brief: "Use <brief> & criteria safely",
				extractedAt: 1,
			},
		],
		constraints: [],
		acceptanceCriteria: ["Escape <xml> & do not rewrite scope"],
		progress: {
			done: ["state"],
			current: "runtime hooks",
			blocked: ["none <really>"],
			lastSummary: "Implementing & testing goal context",
		},
		createdAt: 1,
		updatedAt: 2,
		owner: "user",
		...overrides,
	};
}

describe("goal prompt rendering", () => {
	it("renders agent drafting prompt with propose_goal_draft tool-call instructions", () => {
		const prompt = renderGoalAgentDraftingPrompt("Review the deep branch and flag risks, no fixes yet", {
			start: true,
		});

		expect(prompt).toContain("Call the propose_goal_draft tool exactly once");
		expect(prompt).toContain("Do not answer in prose");
		expect(prompt).toContain("Do not call create_goal for this drafting flow");
		expect(prompt).toContain("Set startImmediately to true");
		expect(prompt).toContain("pass startImmediately: true");
		expect(prompt).not.toContain("Set start to true");
		expect(prompt).toContain("Review the deep branch and flag risks, no fixes yet");
	});

	it("renders agent drafting prompt with meaning-preservation and acceptance criteria guardrails", () => {
		const prompt = renderGoalAgentDraftingPrompt("Audit src/auth for regressions <only>");

		expect(prompt).toContain("Preserve the user's meaning and boundaries exactly");
		expect(prompt).toContain("do not add unrelated scope");
		expect(prompt).toContain("acceptanceCriteria");
		expect(prompt).toContain("concrete checks directly implied by the user's request");
		expect(prompt).toContain("do not leave the draft criteria-free");
		expect(prompt).toContain("deep branch review");
		expect(prompt).toContain("do not expand into fixing issues unless the user asked for fixes");
		expect(prompt).toContain("Audit src/auth for regressions &lt;only&gt;");
		expect(prompt).not.toContain("return an empty acceptanceCriteria array");
		expect(prompt).not.toContain("criteria-free goal");
	});

	it("escapes user data including imported constraints", () => {
		const context = renderGoalSystemPromptSection(goal({ constraints: ["Preserve <paths> & spaces"] }));

		expect(context).toContain('<goal_context goal_id="goal-1">');
		expect(context).toContain("Objective: Ship &lt;runtime&gt; &amp; preserve context");
		expect(context).toContain("- Escape &lt;xml&gt; &amp; do not rewrite scope");
		expect(context).toContain("Constraints:\n- Preserve &lt;paths&gt; &amp; spaces");
		expect(context).toContain("docs/prd.md (prd): Use &lt;brief&gt; &amp; criteria safely");
		expect(context).toContain("complete_goal with evidence");
		expect(context).not.toContain("<runtime>");
	});

	it("renders the structured system section with user-data boundaries", () => {
		const section = renderGoalSystemPromptSection(goal());

		expect(section).toContain("user-provided task data");
		expect(section).toContain('<goal_context goal_id="goal-1">');
		expect(section).toContain("Objective: Ship &lt;runtime&gt; &amp; preserve context");
		expect(section).toContain(
			"Do not change the objective, source documents, constraints, or acceptance criteria",
		);
	});

	it("renders a concise start handoff that points to the structured goal section", () => {
		const prompt = renderGoalStartPrompt(
			goal({ acceptanceCriteria: ["Build the thing", "Tests prove the behavior"] }),
		);

		expect(prompt).toContain("Start working toward active goal goal-1 now.");
		expect(prompt).toContain("goal system section as the source of truth");
		expect(prompt).not.toContain("Acceptance criteria:");
	});

	it("renders intentional empty acceptance criteria copy in prompts", () => {
		const emptyGoal = goal({ acceptanceCriteria: [] });
		const startPrompt = renderGoalStartPrompt(emptyGoal);
		const context = renderGoalSystemPromptSection(emptyGoal);
		expect(context).toContain(
			"No acceptance criteria were specified for this goal; use the objective as the source of truth.",
		);
		expect(startPrompt).not.toContain("Acceptance criteria:\n- none");
		expect(context).not.toContain("Acceptance criteria:\n- none");
	});
});
