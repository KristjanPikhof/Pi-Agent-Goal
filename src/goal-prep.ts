import { renderGoalProposalPrompt } from "./prompts.js";
import { validateObjective } from "./state.js";

export interface GoalDraftProposal {
	objective: string;
	acceptanceCriteria: string[];
}

export type GoalProposalGenerator = (
	prompt: string,
	input: { objective: string },
) => Promise<GoalDraftProposal | string | undefined>;

export interface PreparedGoalDraft {
	proposal: GoalDraftProposal;
	prompt: string;
	warning?: string;
}

export async function preparePlainGoalDraft(
	objective: string,
	generate?: GoalProposalGenerator,
): Promise<PreparedGoalDraft> {
	const prompt = renderGoalProposalPrompt(objective);
	const fallback = {
		objective,
		acceptanceCriteria: [],
	};

	if (!generate) {
		return {
			proposal: fallback,
			prompt,
			warning: "No generator was provided. Add acceptance criteria before review.",
		};
	}

	try {
		const generated = await generate(prompt, { objective });
		const parsed: unknown = typeof generated === "string" ? JSON.parse(generated) : generated;
		if (!isProposal(parsed)) throw new Error("Invalid goal proposal.");
		return { proposal: normalizeProposal(parsed), prompt };
	} catch {
		return {
			proposal: fallback,
			prompt,
			warning: "Could not generate a usable draft. Add acceptance criteria to the original objective.",
		};
	}
}

export function normalizeProposal(proposal: GoalDraftProposal): GoalDraftProposal {
	let objective: string;
	try {
		objective = validateObjective(proposal.objective);
	} catch (error) {
		if (error instanceof Error) Object.assign(error, { code: "invalid_objective" });
		throw error;
	}
	const acceptanceCriteria = normalizeStringList(proposal.acceptanceCriteria);
	if (!acceptanceCriteria.length) {
		throw Object.assign(new Error("Add at least one non-empty acceptance criterion."), {
			code: "invalid_acceptance_criteria",
		});
	}
	return { objective, acceptanceCriteria };
}

export function normalizeStringList(values?: string[]): string[] {
	return [...new Set((values ?? []).map((item) => item.trim()).filter(Boolean))];
}

function isProposal(value: unknown): value is GoalDraftProposal {
	return (
		typeof value === "object" &&
		value !== null &&
		"objective" in value &&
		typeof value.objective === "string" &&
		"acceptanceCriteria" in value &&
		Array.isArray(value.acceptanceCriteria) &&
		value.acceptanceCriteria.every((item) => typeof item === "string")
	);
}
