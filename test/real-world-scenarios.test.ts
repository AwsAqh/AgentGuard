import { describe, expect, it } from "vitest";
import { wrapOpenAI } from "../src/adapters/openai.js";
import { createGuard } from "../src/budgets.js";
import { BudgetExceededError } from "../src/errors.js";
import { LoopDetector } from "../src/loops/detector.js";

const request = {
	model: "gpt-demo",
	messages: [{ role: "user", content: "Summarize this support ticket." }],
	max_tokens: 1,
};
const pricing = { "gpt-demo": { provider: "openai", input: 0, output: 1 } };

function fakeClient(onCall: () => void = () => undefined) {
	return {
		chat: {
			completions: {
				create: async (_request?: unknown) => {
					onCall();
					return { usage: { prompt_tokens: 0, completion_tokens: 1 } };
				},
			},
		},
	};
}

describe("real-world AgentGuard scenarios", () => {
	it("support bot: stops later model calls when the customer's shared cap is spent", async () => {
		let providerCalls = 0;
		const guard = createGuard({
			budgets: [{ scope: "customer", limit: 0.000002 }],
			pricing,
		});
		const openai = wrapOpenAI(
			fakeClient(() => providerCalls++),
			guard,
		);
		for (const runId of ["ticket-101", "ticket-102"]) {
			await guard.run({ customerId: "acme", runId }, async () => {
				await openai.chat.completions.create(request);
			});
		}
		await expect(
			guard.run({ customerId: "acme", runId: "ticket-103" }, () =>
				openai.chat.completions.create(request),
			),
		).rejects.toBeInstanceOf(BudgetExceededError);
		expect(providerCalls).toBe(2);
	});

	it("parallel research agents: atomically share one global cap", async () => {
		let providerCalls = 0;
		const guard = createGuard({
			budgets: [{ scope: "global", limit: 0.000005 }],
			pricing,
		});
		const openai = wrapOpenAI(
			fakeClient(() => providerCalls++),
			guard,
		);
		const results = await Promise.allSettled(
			Array.from({ length: 12 }, (_, i) =>
				guard.run({ runId: `research-${i}`, agentId: `worker-${i}` }, () =>
					openai.chat.completions.create(request),
				),
			),
		);
		expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(5);
		expect(results.filter((r) => r.status === "rejected")).toHaveLength(7);
		expect(providerCalls).toBe(5);
	});

	it("retry spiral: repeated identical work is stopped before another provider call", async () => {
		let providerCalls = 0;
		const detector = new LoopDetector({ repeatThreshold: 3 });
		const guard = createGuard({
			budgets: [{ scope: "run", limit: 1 }],
			pricing,
		});
		const openai = wrapOpenAI(
			fakeClient(() => providerCalls++),
			guard,
		);
		await expect(
			guard.run({ runId: "retry-run" }, async () => {
				for (let i = 0; i < 3; i++) {
					detector.beforeCall({
						model: request.model,
						messages: request.messages,
					});
					await openai.chat.completions.create(request);
				}
			}),
		).rejects.toMatchObject({ code: "LOOP_DETECTED" });
		expect(providerCalls).toBe(2);
	});

	it("provider timeout: conservatively charges the reservation, then blocks the retry", async () => {
		let providerCalls = 0;
		const guard = createGuard({
			budgets: [{ scope: "run", limit: 0.000001 }],
			pricing,
		});
		const failing = wrapOpenAI(
			{
				chat: {
					completions: {
						create: async (_request?: unknown) => {
							providerCalls++;
							throw new Error("simulated timeout");
						},
					},
				},
			},
			guard,
		);
		await expect(
			guard.run({ runId: "timeout-run" }, () =>
				failing.chat.completions.create(request),
			),
		).rejects.toThrow("simulated timeout");
		const succeeding = wrapOpenAI(
			fakeClient(() => providerCalls++),
			guard,
		);
		await expect(
			guard.run({ runId: "timeout-run" }, () =>
				succeeding.chat.completions.create(request),
			),
		).rejects.toBeInstanceOf(BudgetExceededError);
		expect(providerCalls).toBe(1);
	});
});
