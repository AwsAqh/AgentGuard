import { describe, expect, it } from "vitest";
import { wrapAnthropic } from "../src/adapters/anthropic.js";
import { wrapOpenAI } from "../src/adapters/openai.js";
import { createGuard } from "../src/budgets.js";

const request = {
	model: "gpt-6.2-sol",
	messages: [{ role: "user", content: "hello" }],
	max_tokens: 50,
};

describe("provider adapters", () => {
	it("blocks an OpenAI call before the provider is invoked", async () => {
		let called = false;
		const client = {
			chat: {
				completions: {
					create: async (_request?: unknown) => {
						called = true;
						return { usage: { prompt_tokens: 1, completion_tokens: 1 } };
					},
				},
			},
		};
		const guard = createGuard({ budgets: [{ scope: "run", limit: 0.00001 }] });
		const openai = wrapOpenAI(client, guard, {
			runId: "blocked-run",
			agentId: "test",
		});
		await expect(openai.chat.completions.create(request)).rejects.toMatchObject(
			{ code: "BUDGET_EXCEEDED" },
		);
		expect(called).toBe(false);
	});

	it("settles using OpenAI response usage and inherits AsyncLocalStorage context", async () => {
		const settled: unknown[] = [];
		const client = {
			chat: {
				completions: {
					create: async (_request?: unknown) => ({
						usage: { prompt_tokens: 10, completion_tokens: 2 },
					}),
				},
			},
		};
		const guard = createGuard({
			budgets: [{ scope: "agent", limit: 1 }],
			onSettle: (event) => settled.push(event),
		});
		const openai = wrapOpenAI(client, guard);
		await guard.run(
			{ agentId: "nested-agent", tags: { source: "test" } },
			async () => {
				await openai.chat.completions.create(request);
			},
		);
		expect(settled).toHaveLength(1);
		expect(settled[0]).toMatchObject({
			actualMicroUsd: 20,
			context: { agentId: "nested-agent", tags: { source: "test" } },
		});
		expect(
			(settled[0] as { context: { runId: string } }).context.runId,
		).toBeTruthy();
	});

	it("settles and aborts when a stream consumer exits early", async () => {
		let signal: AbortSignal | undefined;
		const settled: unknown[] = [];
		const client = {
			chat: {
				completions: {
					create: async (
						_body: unknown,
						options?: { signal?: AbortSignal },
					) => {
						signal = options?.signal;
						return {
							async *[Symbol.asyncIterator]() {
								yield { choices: [{ delta: { content: "first chunk" } }] };
								yield { choices: [{ delta: { content: "second chunk" } }] };
							},
						};
					},
				},
			},
		};
		const guard = createGuard({
			budgets: [{ scope: "run", limit: 1 }],
			onSettle: (event) => settled.push(event),
		});
		const openai = wrapOpenAI(client, guard, { runId: "stream-run" });
		const stream = await openai.chat.completions.create({
			...request,
			stream: true,
		});
		for await (const _chunk of stream) break;
		expect(signal?.aborted).toBe(true);
		expect(settled).toHaveLength(1);
	});

	it("aborts an over-budget stream after the chunk that crosses its reservation", async () => {
		let signal: AbortSignal | undefined;
		const settled: unknown[] = [];
		const client = {
			chat: {
				completions: {
					create: async (
						_body: unknown,
						options?: { signal?: AbortSignal },
					) => {
						signal = options?.signal;
						return {
							async *[Symbol.asyncIterator]() {
								yield { choices: [{ delta: { content: "x".repeat(2_000) } }] };
							},
						};
					},
				},
			},
		};
		const guard = createGuard({
			budgets: [{ scope: "run", limit: 1 }],
			onSettle: (event) => settled.push(event),
		});
		const openai = wrapOpenAI(client, guard, { runId: "overrun-run" });
		const stream = await openai.chat.completions.create({
			...request,
			max_tokens: 1,
			stream: true,
		});
		await expect(async () => {
			for await (const _chunk of stream) {
				/* consume */
			}
		}).rejects.toMatchObject({ code: "BUDGET_EXCEEDED" });
		expect(signal?.aborted).toBe(true);
		expect(settled).toHaveLength(1);
	});

	it("wraps Anthropic messages and uses its usage shape", async () => {
		const settled: unknown[] = [];
		const client = {
			messages: {
				create: async (_request?: unknown) => ({
					usage: {
						input_tokens: 10,
						output_tokens: 3,
						cache_read_input_tokens: 4,
					},
				}),
			},
		};
		const guard = createGuard({
			budgets: [{ scope: "run", limit: 1 }],
			onSettle: (event) => settled.push(event),
		});
		const anthropic = wrapAnthropic(client, guard, {
			runId: "claude-run",
			agentId: "writer",
		});
		await anthropic.messages.create({
			model: "claude-sonnet-5-5",
			messages: [{ role: "user", content: "hello" }],
			max_tokens: 50,
		});
		expect(settled).toHaveLength(1);
		expect(settled[0]).toMatchObject({
			context: { runId: "claude-run", agentId: "writer" },
		});
		expect((settled[0] as { actualMicroUsd: number }).actualMicroUsd).toBe(58);
	});

	it("settles Anthropic streaming usage assembled from message and delta events", async () => {
		const settled: unknown[] = [];
		const client = {
			messages: {
				create: async (_request?: unknown) => ({
					async *[Symbol.asyncIterator]() {
						yield {
							type: "message_start",
							message: {
								usage: { input_tokens: 10, cache_read_input_tokens: 0 },
							},
						};
						yield {
							type: "content_block_delta",
							delta: { type: "text_delta", text: "hello" },
						};
						yield { type: "message_delta", usage: { output_tokens: 3 } };
					},
				}),
			},
		};
		const guard = createGuard({
			budgets: [{ scope: "run", limit: 1 }],
			onSettle: (event) => settled.push(event),
		});
		const anthropic = wrapAnthropic(client, guard, { runId: "claude-stream" });
		const stream = await anthropic.messages.create({
			model: "claude-sonnet-5-5",
			messages: [{ role: "user", content: "hello" }],
			max_tokens: 50,
			stream: true,
		});
		for await (const _event of stream) {
			/* consume */
		}
		expect(settled).toHaveLength(1);
		expect((settled[0] as { actualMicroUsd: number }).actualMicroUsd).toBe(50);
	});

	it("supports generic guard.wrap", async () => {
		const settled: unknown[] = [];
		const guard = createGuard({
			budgets: [{ scope: "run", limit: 1 }],
			onSettle: (event) => settled.push(event),
		});
		const call = guard.wrap(
			async (input: { text: string }) => ({
				usage: { input_tokens: 4, output_tokens: 1 },
				value: input.text,
			}),
			{
				estimate: () => ({
					model: "gpt-6.2-sol",
					usage: { inputTokens: 100, outputTokens: 100 },
				}),
				extractUsage: (result) => ({
					inputTokens: result.usage.input_tokens,
					outputTokens: result.usage.output_tokens,
				}),
			},
		);
		const result = await guard.run({ runId: "generic-run" }, () =>
			call({ text: "ok" }),
		);
		expect(result.value).toBe("ok");
		expect(settled).toHaveLength(1);
		expect((settled[0] as { actualMicroUsd: number }).actualMicroUsd).toBe(9);
	});
});
