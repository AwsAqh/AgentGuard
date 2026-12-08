import { describe, expect, it } from "vitest";
import { estimateCost, lookupPrice } from "../src/pricing/index.js";

describe("pricing", () => {
	it("estimates normal, cached, and reasoning tokens", () => {
		expect(
			estimateCost("gpt-6.2-sol", {
				inputTokens: 1_000_000,
				outputTokens: 1_000_000,
				cachedInputTokens: 500_000,
			}).amountMicroUsd,
		).toBe(5_525_000);
	});
	it("blocks unknown providers and applies conservative provider fallback", () => {
		expect(() => lookupPrice("mystery-model")).toThrow();
		expect(lookupPrice("gpt-future").input).toBeGreaterThan(0);
		expect(() =>
			lookupPrice("gpt-future", { unknownModel: "block" }),
		).toThrow();
	});
});
