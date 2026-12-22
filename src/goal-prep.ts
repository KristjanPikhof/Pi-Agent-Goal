import { renderGoalProposalPrompt } from "./prompts.js";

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
		const generated = normalizeGeneratedProposal(await generate(prompt, { objective }));
		if (!generated) throw new Error("Goal proposal generator returned no usable proposal.");
		return { proposal: generated, prompt };
	} catch {
		return {
			proposal: fallback,
			prompt,
			warning: "Could not generate a usable draft. Add acceptance criteria to the original objective.",
		};
	}
}

function normalizeGeneratedProposal(value: GoalDraftProposal | string | undefined): GoalDraftProposal | null {
	const parsed = typeof value === "string" ? parseJsonObject(value) : value;
	if (!isRecord(parsed)) return null;
	if (typeof parsed.objective !== "string") return null;
	if (!Array.isArray(parsed.acceptanceCriteria)) return null;
	if (!parsed.acceptanceCriteria.every((item) => typeof item === "string")) return null;

	const objective = parsed.objective.trim();
	const acceptanceCriteria = parsed.acceptanceCriteria
		.map((item) => item.trim())
		.filter((item) => item.length > 0);
	if (!objective || !acceptanceCriteria.length) return null;
	return { objective, acceptanceCriteria };
}

function parseJsonObject(value: string): unknown {
	try {
		return JSON.parse(value);
	} catch {
		return undefined;
	}
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}
