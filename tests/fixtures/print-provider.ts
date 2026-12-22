import { fauxAssistantMessage, fauxProvider, getCurrentSystemPrompt } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function printProvider(pi: ExtensionAPI): void {
	const faux = fauxProvider({ provider: "goal-smoke", models: [{ id: "offline" }] });
	faux.setResponses([
		({ messages }) => {
			const goal = getCurrentSystemPrompt(messages).includes("Objective: Test the approved start");
			return fauxAssistantMessage(goal ? "Approved goal started" : "Missing goal context");
		},
		fauxAssistantMessage("Automatic continuation stopped"),
	]);
	pi.registerProvider(faux.provider);
}
