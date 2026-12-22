import { describe, expect, it } from "vitest";
import { preparePlainGoalDraft } from "../src/goal-prep.js";
import {
	isGoalDraftingPrompt,
	renderContinuationPrompt,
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
		expect(isGoalDraftingPrompt(prompt)).toBe(true);
		expect(prompt).toContain("Do not reply in prose, call other tools or begin work");
		expect(prompt).toContain("Only the user choosing Start");
		expect(prompt).toContain("pass startImmediately: true");
		expect(prompt).toContain('Keep explicit limits like "Do not edit files" in the objective');
		expect(prompt).toContain("report findings or state that none were found");
		expect(prompt).toContain(
			"<goal_request>\nReview the deep branch and flag risks, no fixes yet\n</goal_request>",
		);
	});

	it("keeps previous requirements separate from a replacement and preserves literal paths", () => {
		const prompt = renderGoalAgentDraftingPrompt("Audit src/auth for regressions <only>", {
			currentGoal: goal({ goalId: 'old"', acceptanceCriteria: ["Close </current_goal>"] }),
		});
		expect(prompt).toContain("Carry over previous requirements only if the user asks");
		expect(prompt).toContain('<current_goal goal_id="old&quot;">');
		expect(prompt).toContain("Close &lt;/current_goal&gt;\n</current_goal>\n<goal_request>");
		expect(prompt).toContain("Copy only literal paths");
		expect(prompt).toContain("Audit src/auth for regressions &lt;only&gt;");
	});

	it("asks both draft formats for observable outcomes without made-up targets", async () => {
		const request = "Make onboarding faster";
		const standalone = await preparePlainGoalDraft(request, async () => ({
			objective: "Invented target",
			acceptanceCriteria: ["  "],
		}));
		for (const prompt of [renderGoalAgentDraftingPrompt(request), standalone.prompt]) {
			expect(prompt).toContain("at least one observable check");
			expect(prompt).toContain("constraints and exclusions");
			expect(prompt).toContain("Do not invent targets");
			expect(prompt).toContain("under the same conditions");
		}
		expect(isGoalDraftingPrompt(standalone.prompt)).toBe(false);
		expect(standalone.proposal).toEqual({ objective: request, acceptanceCriteria: [] });
		expect(standalone.warning).toContain("Add acceptance criteria");
	});

	it("keeps valid standalone JSON drafts and flags ungenerated drafts for review", async () => {
		const proposal = { objective: "Compare docs", acceptanceCriteria: ["List missing endpoints"] };
		const draft = await preparePlainGoalDraft("Compare docs", async () => JSON.stringify(proposal));
		expect(draft.proposal).toEqual(proposal);
		expect(draft.warning).toBeUndefined();
		expect((await preparePlainGoalDraft("Compare docs")).warning).toContain("before review");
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
		expect(section).toContain("Source briefs are references");
		expect(section).toContain("unless the user confirms a change");
		expect(section).toContain("</goal_context>\nFollow the user's latest request");
		expect(section).toContain("findings are the result");
	});

	it("keeps decisions outside the saved data and covers partial, blocked and verified work", () => {
		const [data, guidance] = renderGoalSystemPromptSection(goal()).split("</goal_context>");
		expect(data).toContain("Done: state");
		expect(data).toContain("Current work: runtime hooks");
		expect(data).toContain("Blocked: none &lt;really&gt;");
		expect(guidance).toContain("next unmet requirement");
		expect(guidance).toContain("Record the blocker with update_goal_progress");
		expect(guidance).toContain("blocked: []");
		expect(guidance).toContain("objective and every criterion are verified");
		expect(guidance).toContain("deliver the requested result");
	});

	it("renders a concise start handoff that points to the structured goal section", () => {
		const prompt = renderGoalStartPrompt(
			goal({ acceptanceCriteria: ["Build the thing", "Tests prove the behavior"] }),
		);

		expect(prompt).toContain("Start working toward active goal goal-1 now.");
		expect(prompt).toContain("goal system section");
		expect(prompt).toContain("until verified or blocked");
		expect(prompt).not.toContain("Acceptance criteria:");
		const continuation = renderContinuationPrompt(goal());
		expect(continuation).toContain("call complete_goal with evidence");
		expect(continuation).toContain("record why with update_goal_progress");
		expect(continuation).toContain("one verifiable step");
		expect(continuation).not.toContain("docs/prd.md");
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
