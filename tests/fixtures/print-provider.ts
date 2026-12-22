import {
	fauxAssistantMessage,
	fauxProvider,
	fauxToolCall,
	getCurrentSystemPrompt,
} from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function printProvider(pi: ExtensionAPI): void {
	const faux = fauxProvider({ provider: "goal-smoke", models: [{ id: "offline" }] });
	faux.setResponses([
		({ messages }) => {
			const prompt = getCurrentSystemPrompt(messages);
			if (prompt.includes("Objective: Test automatic continuation")) {
				return fauxAssistantMessage("Approved goal started");
			}
			if (!prompt.includes("Objective: Test the approved start")) {
				return fauxAssistantMessage("Missing goal context");
			}
			return fauxAssistantMessage(fauxToolCall("complete_goal", { evidence: "Approved start verified" }), {
				stopReason: "toolUse",
			});
		},
		({ messages }) => {
			if (messages.at(-1)?.role === "user") return fauxAssistantMessage("Automatic continuation stopped");
			const complete = JSON.stringify(messages.at(-1)).includes("Goal complete.");
			return fauxAssistantMessage(complete ? "Approved start verified" : "Completion failed");
		},
	]);
	pi.registerProvider(faux.provider);
}
