import type { SpendGuard } from "../budgets.js";
import type { GuardContext } from "../context.js";
import { GuardConfigError } from "../errors.js";
import type { CallEstimate, GenericWrapOptions } from "../wrap.js";

export type UnknownRecord = Record<string, unknown>;
export type CreatePath = string;

export function proxySdk<T extends object>(
	client: T,
	guard: SpendGuard,
	context: GuardContext | undefined,
	paths: Set<CreatePath>,
	provider: "openai" | "anthropic",
): T {
	const prefixes = [...paths].flatMap((path) =>
		path.split(".").map((_, i, parts) => parts.slice(0, i + 1).join(".")),
	);
	const cache = new WeakMap<object, unknown>();
	const warnedDefaults = new Set<string>();
	const build = (target: object, path: string[]): object => {
		const existing = cache.get(target);
		if (existing) return existing as object;
		const proxy = new Proxy(target, {
			get(object, property, receiver) {
				const value = Reflect.get(object, property, receiver) as unknown;
				if (typeof property !== "string") return value;
				const next = [...path, property];
				const joined = next.join(".");
				if (typeof value === "function" && paths.has(joined)) {
					return (...args: unknown[]) => {
						const invoke = (...callArgs: unknown[]) =>
							Reflect.apply(value, object, callArgs);
						const opts: GenericWrapOptions<unknown[], unknown> = {
							estimate: (callArgs) =>
								estimateRequest(
									provider,
									joined,
									callArgs[0],
									guard,
									(model, ceiling) => {
										const key = `${provider}:${model}`;
										if (!warnedDefaults.has(key)) {
											warnedDefaults.add(key);
											guard.notifyWarning(
												`No output token ceiling supplied for ${model}; reserving for ${ceiling} output tokens`,
											);
										}
									},
								),
							extractUsage: (result) => extractUsage(provider, result),
							extractChunkUsage: (chunk) => extractChunkUsage(provider, chunk),
							extractChunkText: (chunk) => extractChunkText(provider, chunk),
							addSignal: (callArgs, signal) =>
								addSignal(provider, joined, callArgs, signal),
							context,
						};
						return guard.wrap(invoke, opts)(...args);
					};
				}
				if (
					value &&
					typeof value === "object" &&
					prefixes.some((prefix) => prefix === joined)
				)
					return build(value, next);
				return value;
			},
		});
		cache.set(target, proxy);
		return proxy;
	};
	return build(client, []) as T;
}

function asRecord(value: unknown): UnknownRecord | undefined {
	return typeof value === "object" && value !== null
		? (value as UnknownRecord)
		: undefined;
}
function numeric(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value) && value >= 0
		? Math.floor(value)
		: undefined;
}
function tokensFromRequest(value: unknown): number {
	let serialized: string;
	try {
		serialized = JSON.stringify(value) ?? String(value);
	} catch {
		throw new GuardConfigError(
			"Could not estimate request tokens; use a JSON-serializable request",
		);
	}
	return Math.ceil((serialized.length / 3) * 1.2);
}
function estimateRequest(
	provider: "openai" | "anthropic",
	path: string,
	raw: unknown,
	guard: SpendGuard,
	onDefault: (model: string, ceiling: number) => void,
): CallEstimate {
	const request = asRecord(raw);
	if (!request || typeof request.model !== "string")
		throw new GuardConfigError(`${provider} request requires a model string`);
	const input = request.messages ?? request.input ?? request.prompt ?? request;
	const maxKey =
		provider === "anthropic"
			? request.max_tokens
			: (request.max_output_tokens ??
				request.max_completion_tokens ??
				request.max_tokens);
	const noOutput = path === "embeddings.create";
	let outputTokens = numeric(maxKey);
	if (outputTokens === undefined && !noOutput) {
		outputTokens = guard.defaultMaxOutputTokens;
		onDefault(request.model, outputTokens);
	}
	return {
		model: request.model,
		usage: {
			inputTokens: tokensFromRequest(input),
			outputTokens: outputTokens ?? 0,
		},
	};
}

function usageRecord(
	provider: "openai" | "anthropic",
	result: unknown,
): UnknownRecord | undefined {
	const root = asRecord(result);
	if (!root) return undefined;
	const usage =
		asRecord(root.usage) ?? asRecord(asRecord(root.response)?.usage);
	if (!usage) return undefined;
	return { ...usage, provider };
}
function normalizeUsage(
	provider: "openai" | "anthropic",
	raw: UnknownRecord | undefined,
): Partial<import("../pricing/index.js").TokenUsage> | undefined {
	if (!raw) return undefined;
	if (provider === "anthropic") {
		const input = numeric(raw.input_tokens),
			cacheRead = numeric(raw.cache_read_input_tokens) ?? 0,
			cacheWrite = numeric(raw.cache_creation_input_tokens) ?? 0;
		const output = numeric(raw.output_tokens);
		if (input === undefined && output === undefined) return undefined;
		return {
			inputTokens:
				input === undefined ? undefined : input + cacheRead + cacheWrite,
			cachedInputTokens: cacheRead,
			outputTokens: output,
		};
	}
	const input = numeric(raw.prompt_tokens) ?? numeric(raw.input_tokens),
		output = numeric(raw.completion_tokens) ?? numeric(raw.output_tokens);
	if (input === undefined && output === undefined) return undefined;
	const promptDetails =
		asRecord(raw.prompt_tokens_details) ?? asRecord(raw.input_tokens_details);
	const outputDetails =
		asRecord(raw.completion_tokens_details) ??
		asRecord(raw.output_tokens_details);
	return {
		inputTokens: input,
		outputTokens: output,
		cachedInputTokens: numeric(promptDetails?.cached_tokens),
		reasoningTokens: numeric(outputDetails?.reasoning_tokens),
	};
}
function extractUsage(provider: "openai" | "anthropic", result: unknown) {
	const usage = normalizeUsage(provider, usageRecord(provider, result));
	if (usage?.inputTokens === undefined || usage.outputTokens === undefined)
		return undefined;
	return {
		inputTokens: usage.inputTokens,
		outputTokens: usage.outputTokens,
		cachedInputTokens: usage.cachedInputTokens,
		reasoningTokens: usage.reasoningTokens,
	};
}
function extractChunkUsage(provider: "openai" | "anthropic", raw: unknown) {
	const chunk = asRecord(raw);
	if (!chunk) return undefined;
	if (provider === "anthropic") {
		const message = asRecord(chunk.message),
			msgUsage = asRecord(message?.usage) ?? asRecord(chunk.usage);
		const deltaUsage = asRecord(chunk.usage);
		return normalizeUsage(provider, msgUsage ?? deltaUsage);
	}
	return normalizeUsage(provider, usageRecord(provider, chunk));
}
function extractChunkText(
	provider: "openai" | "anthropic",
	raw: unknown,
): string | undefined {
	const chunk = asRecord(raw);
	if (!chunk) return undefined;
	if (provider === "anthropic") {
		const delta = asRecord(chunk.delta);
		return typeof delta?.text === "string" ? delta.text : undefined;
	}
	if (typeof chunk.delta === "string") return chunk.delta;
	const choices = Array.isArray(chunk.choices) ? chunk.choices : [];
	for (const choice of choices) {
		const content = asRecord(asRecord(choice)?.delta)?.content;
		if (typeof content === "string") return content;
	}
	return undefined;
}
function addSignal(
	provider: "openai" | "anthropic",
	path: string,
	args: unknown[],
	signal: AbortSignal,
): unknown[] {
	const next = [...args];
	if (
		provider === "openai" &&
		path === "chat.completions.create" &&
		asRecord(next[0])?.stream === true
	) {
		const request = {
			...asRecord(next[0]),
			stream_options: {
				...asRecord(asRecord(next[0])?.stream_options),
				include_usage: true,
			},
		};
		next[0] = request;
	}
	const options = asRecord(next[1]) ?? {};
	const priorSignal = options.signal;
	let combined = signal;
	if (
		priorSignal &&
		typeof priorSignal === "object" &&
		"addEventListener" in priorSignal
	) {
		const controller = new AbortController();
		const prior = priorSignal as AbortSignal;
		if (prior.aborted || signal.aborted) controller.abort();
		else {
			prior.addEventListener("abort", () => controller.abort(), { once: true });
			signal.addEventListener("abort", () => controller.abort(), {
				once: true,
			});
		}
		combined = controller.signal;
	}
	next[1] = { ...options, signal: combined };
	return next;
}
