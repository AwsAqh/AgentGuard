import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { usdToMicroUsd } from "../src/money.js";
import { MemoryStore } from "../src/store/memory.js";
import type { BudgetCheck } from "../src/store/types.js";

describe("MemoryStore concurrency invariant", () => {
	it("never admits reservations whose total is over the cap", async () => {
		await fc.assert(
			fc.asyncProperty(
				fc.array(fc.integer({ min: 1, max: 500_000 }), {
					minLength: 1_000,
					maxLength: 1_000,
				}),
				async (amounts) => {
					const store = new MemoryStore(),
						limit = usdToMicroUsd(1),
						now = Date.now();
					const check: BudgetCheck = {
						key: "run:r",
						scope: "run:r",
						limitMicroUsd: limit,
						onExceed: "block",
						warnAt: 0.8,
						window: { type: "perRun" },
						at: now,
					};
					const outcomes = await Promise.all(
						amounts.map((amount, i) =>
							store.reserve({
								id: `r${i}`,
								amountMicroUsd: amount as typeof limit,
								checks: [check],
								ttlMs: 10_000,
								now,
							}),
						),
					);
					const snap = await store.getSpend("run:r", now);
					expect(snap.reservedMicroUsd).toBeLessThanOrEqual(limit);
					expect(outcomes.some((x) => x.allowed)).toBe(true);
					const accepted = outcomes.reduce(
						(sum, x, i) => sum + (x.allowed ? (amounts[i] ?? 0) : 0),
						0,
					);
					expect(accepted).toBeLessThanOrEqual(limit);
				},
			),
			{ numRuns: 1 },
		);
	});
});
