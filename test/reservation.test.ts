import { describe, expect, it } from "vitest";
import { createGuard } from "../src/budgets.js";
import { BudgetExceededError } from "../src/errors.js";
import { usdToMicroUsd } from "../src/money.js";

describe("reservation and settlement", () => {
	it("reserves before calls, then releases unused headroom on settle", async () => {
		const guard = createGuard({ budgets: [{ scope: "run", limit: 1 }] });
		const a = await guard.reserve({ runId: "r" }, usdToMicroUsd(0.8));
		await expect(
			guard.reserve({ runId: "r" }, usdToMicroUsd(0.3)),
		).rejects.toBeInstanceOf(BudgetExceededError);
		await guard.settle(a, usdToMicroUsd(0.2));
		await expect(
			guard.reserve({ runId: "r" }, usdToMicroUsd(0.8)),
		).resolves.toBeTruthy();
	});
	it("checks every applicable scope and allows explicit warn mode", async () => {
		const guard = createGuard({
			budgets: [
				{ scope: "global", limit: 2 },
				{ scope: "agent", limit: 0.1, onExceed: "warn" },
			],
		});
		const reservation = await guard.reserve(
			{ runId: "r", agentId: "a" },
			usdToMicroUsd(0.2),
		);
		expect(reservation.amountMicroUsd).toBe(200_000);
	});
	it("sweeps expired holds", async () => {
		const guard = createGuard({
			budgets: [{ scope: "run", limit: 1 }],
			reservationTtlMs: 1,
		});
		await guard.reserve({ runId: "r" }, usdToMicroUsd(0.8));
		const count = await guard.sweepExpired(Date.now() + 5);
		expect(count).toBe(1);
	});
});
