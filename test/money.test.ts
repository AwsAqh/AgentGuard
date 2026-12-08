import { describe, expect, it } from "vitest";
import { microUsdToUsd, usdToMicroUsd } from "../src/money.js";

describe("money", () => {
	it("converts USD to integer micro-USD without float drift", () => {
		expect(usdToMicroUsd(1.234567)).toBe(1_234_567);
		expect(microUsdToUsd(1_234_567)).toBe(1.234567);
	});
	it("rejects invalid values", () => {
		expect(() => usdToMicroUsd(-1)).toThrow();
		expect(() => usdToMicroUsd(Infinity)).toThrow();
	});
});
