import type { GuardContext, SpendGuard } from "@awsaqh/agentguard-core";
import type {
	LanguageModelV3Middleware,
	LanguageModelV3StreamPart,
} from "@ai-sdk/provider";

/** Optional example for AI SDK 5+; install ai and @ai-sdk/provider in your app. */
export function agentGuardMiddleware(
	guard: SpendGuard,
	context?: GuardContext,
): LanguageModelV3Middleware {
	return {
		specificationVersion: "v3",
		wrapGenerate: async ({ doGenerate, params, model }) => {
			const wrapped = guard.wrap(doGenerate, {
				estimate: () => ({
					model: model.modelId,
					usage: {
						inputTokens: estimatePromptTokens(params.prompt),
						outputTokens:
							params.maxOutputTokens ?? guard.defaultMaxOutputTokens,
					},
				}),
				extractUsage: (result) => {
					const usage = result.usage;
					if (
						usage.inputTokens === undefined ||
						usage.outputTokens === undefined
					)
						return undefined;
					return {
						inputTokens: usage.inputTokens,
						outputTokens: usage.outputTokens,
						reasoningTokens: usage.reasoningTokens,
						cachedInputTokens: usage.cachedInputTokens,
					};
				},
				context,
			});
			return wrapped();
		},
		wrapStream: async ({ doStream, params, model }) => {
			let metadata: Record<string, unknown> = {};
			const wrapped = guard.wrap(
				async () => {
					const result = await doStream();
					const { stream, ...rest } = result;
					metadata = rest;
					return toAsyncIterable(stream);
				},
				{
					estimate: () => ({
						model: model.modelId,
						usage: {
							inputTokens: estimatePromptTokens(params.prompt),
							outputTokens:
								params.maxOutputTokens ?? guard.defaultMaxOutputTokens,
						},
					}),
					extractUsage: () => undefined,
					extractChunkUsage: (raw) => {
						const part = raw as LanguageModelV3StreamPart;
						if (part.type !== "finish") return undefined;
						const usage = part.usage;
						if (
							usage.inputTokens === undefined ||
							usage.outputTokens === undefined
						)
							return undefined;
						return {
							inputTokens: usage.inputTokens,
							outputTokens: usage.outputTokens,
							reasoningTokens: usage.reasoningTokens,
							cachedInputTokens: usage.cachedInputTokens,
						};
					},
					extractChunkText: (raw) => {
						const part = raw as LanguageModelV3StreamPart;
						return part.type === "text" ? part.text : undefined;
					},
					context,
				},
			);
			const stream = await wrapped();
			return {
				...metadata,
				stream: fromAsyncIterable(
					stream as AsyncIterable<LanguageModelV3StreamPart>,
				),
			};
		},
	};
}

function estimatePromptTokens(prompt: unknown): number {
	const serialized = JSON.stringify(prompt) ?? String(prompt);
	return Math.ceil((serialized.length / 3) * 1.2);
}

function toAsyncIterable<T>(stream: ReadableStream<T>): AsyncIterable<T> {
	return {
		async *[Symbol.asyncIterator]() {
			const reader = stream.getReader();
			let complete = false;
			try {
				while (true) {
					const item = await reader.read();
					if (item.done) {
						complete = true;
						return;
					}
					yield item.value;
				}
			} finally {
				if (!complete) await reader.cancel().catch(() => undefined);
				reader.releaseLock();
			}
		},
	};
}

function fromAsyncIterable<T>(iterable: AsyncIterable<T>): ReadableStream<T> {
	const iterator = iterable[Symbol.asyncIterator]();
	return new ReadableStream<T>({
		async pull(controller) {
			try {
				const item = await iterator.next();
				if (item.done) controller.close();
				else controller.enqueue(item.value);
			} catch (error) {
				controller.error(error);
			}
		},
		async cancel(reason) {
			await iterator.return?.(reason);
		},
	});
}
