import { createGuard, wrapOpenAI } from "../dist/index.js";

const fakeClient = {
	chat: {
		completions: {
			async create(request) {
				return {
					model: request.model,
					usage: { prompt_tokens: 12, completion_tokens: 8 },
					choices: [{ message: { content: "Fake response" } }],
				};
			},
		},
	},
};
const guard = createGuard({ budgets: [{ scope: "run", limit: 0.05 }] });
const client = wrapOpenAI(fakeClient, guard, { agentId: "example-openai" });
const result = await guard.run({ runId: "example-run" }, () =>
	client.chat.completions.create({
		model: "gpt-6.2-sol",
		messages: [{ role: "user", content: "Say hello" }],
		max_tokens: 32,
	}),
);
console.log(
	`Fake OpenAI adapter completed: ${result.choices[0].message.content}`,
);
