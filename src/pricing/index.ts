import { GuardConfigError } from "../errors.js";
import { type MicroUsd, usdToMicroUsd } from "../money.js";
import prices from "./prices.json" with { type: "json" };
export interface ModelPrice {
	provider: string;
	input: number;
	output: number;
	cachedInput?: number;
	reasoning?: number;
}
export interface TokenUsage {
	inputTokens: number;
	outputTokens: number;
	cachedInputTokens?: number;
	reasoningTokens?: number;
}
export type UnknownModelPolicy = "conservative" | "block" | "warn";
export interface PriceLookupOptions {
	pricing?: Record<
		string,
		Partial<ModelPrice> & { input: number; output: number }
	>;
	unknownModel?: UnknownModelPolicy;
	onWarning?: (message: string) => void;
}
export interface PriceEstimate {
	model: string;
	amountMicroUsd: MicroUsd;
	warning?: string;
}
const bundled = prices.models as Record<string, ModelPrice>;
export const pricesUpdatedAt = prices.updatedAt;
function providerFor(model: string): string {
	if (/^(gpt|o[1-9]|chatgpt)/i.test(model)) return "openai";
	if (/^claude/i.test(model)) return "anthropic";
	return "unknown";
}
export function lookupPrice(
	model: string,
	options: PriceLookupOptions = {},
): ModelPrice {
	const direct = options.pricing?.[model] ?? bundled[model];
	if (direct)
		return {
			provider: (direct as ModelPrice).provider ?? providerFor(model),
			...direct,
		} as ModelPrice;
	const policy = options.unknownModel ?? "conservative",
		provider = providerFor(model);
	const candidates = Object.entries({ ...bundled, ...options.pricing })
		.filter(
			([name, p]) =>
				providerFor(name) === provider &&
				(p as ModelPrice).provider !== undefined,
		)
		.map(([, p]) => p as ModelPrice);
	if (policy === "block" || !candidates.length)
		throw new GuardConfigError(`Unknown model pricing: ${model}`);
	options.onWarning?.(
		`No exact price for model ${model}; using conservative fallback`,
	);
	return {
		provider,
		input: Math.max(...candidates.map((p) => p.input)),
		output: Math.max(...candidates.map((p) => p.output)),
		cachedInput: Math.max(...candidates.map((p) => p.input)),
		reasoning: Math.max(...candidates.map((p) => p.output)),
	};
}
export function estimateCost(
	model: string,
	usage: TokenUsage,
	options: PriceLookupOptions = {},
): PriceEstimate {
	for (const [name, value] of Object.entries(usage))
		if (value !== undefined && (!Number.isSafeInteger(value) || value < 0))
			throw new GuardConfigError(`${name} must be a non-negative integer`);
	const p = lookupPrice(model, options),
		cached = usage.cachedInputTokens ?? 0,
		uncached = Math.max(0, usage.inputTokens - cached);
	const usd =
		(uncached * p.input +
			cached * (p.cachedInput ?? p.input) +
			usage.outputTokens * p.output +
			(usage.reasoningTokens ?? 0) * (p.reasoning ?? p.output)) /
		1_000_000;
	return { model, amountMicroUsd: usdToMicroUsd(usd) };
}
