import { createGuard, wrapAnthropic } from "../dist/index.js";

const fakeClient = {
	messages: {
		async create(request) {
			return {
				model: request.model,
				usage: { input_tokens: 10, output_tokens: 6 },
				content: [{ type: "text", text: "Fake response" }],
			};
		},
	},
};
const guard = createGuard({ budgets: [{ scope: "run", limit: 0.05 }] });
const client = wrapAnthropic(fakeClient, guard, {
	agentId: "example-anthropic",
});
const result = await guard.run({ runId: "example-run" }, () =>
	client.messages.create({
		model: "claude-sonnet-5-5",
		messages: [{ role: "user", content: "Say hello" }],
		max_tokens: 32,
	}),
);
console.log(`Fake Anthropic adapter completed: ${result.content[0].text}`);
