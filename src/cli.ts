#!/usr/bin/env node
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createGuard } from "./budgets.js";
import {
	type BudgetExceededError,
	isBudgetExceededError,
	StoreUnavailableError,
} from "./errors.js";
import { microUsdToUsd, usdToMicroUsd } from "./money.js";
import type { BudgetStore } from "./store/types.js";

const money = (amount: number) => `$${amount.toFixed(3)}`;

export async function runDemo(): Promise<void> {
	const cap = usdToMicroUsd(0.01);
	const estimate = usdToMicroUsd(0.004);
	const actual = usdToMicroUsd(0.003);
	const guard = createGuard({ budgets: [{ scope: "run", limit: 0.01 }] });
	let allowed = 0;
	let blocked: BudgetExceededError | undefined;
	console.log("AgentGuard demo · fake provider · no API key required");
	for (let attempt = 1; attempt <= 4; attempt++) {
		try {
			const hold = await guard.reserve(
				{ runId: "demo-run", agentId: "runaway-demo" },
				estimate,
			);
			// Fake provider response. No network request is made.
			await guard.settle(hold, actual);
			allowed++;
			console.log(
				`  call ${attempt}: allowed · settled ${money(microUsdToUsd(actual))}`,
			);
		} catch (error) {
			if (!isBudgetExceededError(error)) throw error;
			blocked = error as BudgetExceededError;
			console.log(
				`  call ${attempt}: blocked before provider call (${blocked.code})`,
			);
			break;
		}
	}
	console.log(
		`Summary: ${allowed} calls completed · ${money(microUsdToUsd(actual) * allowed)} settled · ${money(microUsdToUsd(cap))} run cap`,
	);
}

export async function runInit(force: boolean): Promise<void> {
	const destination = resolve(process.cwd(), "agentguard.config.mjs");
	const starter = `import { createGuard } from "@awsaqh/agentguard-core";\n\nexport const guard = createGuard({\n  budgets: [\n    { scope: "run", limit: 2, window: "perRun" },\n    { scope: "agent", limit: 25, window: "day" },\n  ],\n  unknownModel: "conservative",\n  failMode: "closed",\n});\n`;
	try {
		await writeFile(destination, starter, {
			encoding: "utf8",
			flag: force ? "w" : "wx",
		});
		console.log(`Created ${destination}`);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "EEXIST") {
			throw new Error(
				"agentguard.config.mjs already exists; pass --force to replace it",
			);
		}
		throw error;
	}
}

export async function runStress(): Promise<void> {
	const started = performance.now();
	const parallelRuns = 250;
	const guard = createGuard({ budgets: [{ scope: "global", limit: 0.05 }] });
	let admitted = 0;
	let denied = 0;
	await Promise.all(
		Array.from({ length: parallelRuns }, async (_, i) => {
			try {
				const reservation = await guard.reserve(
					{ runId: `stress-${i}`, agentId: "parallel-agent" },
					usdToMicroUsd(0.001),
				);
				admitted++;
				await guard.settle(reservation, usdToMicroUsd(0.001));
			} catch (error) {
				if (!isBudgetExceededError(error)) throw error;
				denied++;
			}
		}),
	);
	const elapsedMs = performance.now() - started;
	const exactCapOvershoot = Math.max(0, admitted * 1_000 - 50_000);
	if (admitted + denied !== parallelRuns || exactCapOvershoot !== 0)
		throw new Error("Parallel reservation invariant failed");
	console.log("AgentGuard reproducible stress suite");
	console.log(
		`  parallel burst: ${parallelRuns} requests · ${admitted} admitted · ${denied} blocked · measured cap overshoot ${money(exactCapOvershoot / 1_000_000)}`,
	);
	console.log(`  burst duration: ${elapsedMs.toFixed(2)} ms on this machine`);

	const oversized = createGuard({ budgets: [{ scope: "run", limit: 0.01 }] });
	const hold = await oversized.reserve(
		{ runId: "oversized-response" },
		usdToMicroUsd(0.01),
	);
	await oversized.settle(hold, usdToMicroUsd(0.015));
	const over = await oversized.store.getSpend(
		"budget:0:run:oversized-response:perRun",
	);
	const overshootUsd = Math.max(0, microUsdToUsd(over.spentMicroUsd) - 0.01);
	console.log(
		`  oversized settlement: reserved $0.010 · settled $${microUsdToUsd(over.spentMicroUsd).toFixed(3)} · measured overshoot ${money(overshootUsd)}`,
	);

	const brokenStore: BudgetStore = {
		async reserve() {
			throw new StoreUnavailableError("simulated stress-store outage");
		},
		async settle() {},
		async release() {},
		async getSpend() {
			return {
				spentMicroUsd: 0 as ReturnType<typeof usdToMicroUsd>,
				reservedMicroUsd: 0 as ReturnType<typeof usdToMicroUsd>,
				asOf: Date.now(),
			};
		},
		async sweepExpired() {
			return 0;
		},
	};
	const outageGuard = createGuard({
		budgets: [{ scope: "run", limit: 1 }],
		store: brokenStore,
	});
	let outageBlocked = false;
	try {
		await outageGuard.reserve({ runId: "outage" }, usdToMicroUsd(0.001));
	} catch (error) {
		outageBlocked = error instanceof StoreUnavailableError;
	}
	console.log(
		`  store outage: ${outageBlocked ? "blocked closed as configured" : "unexpected result"}`,
	);
	if (!outageBlocked)
		throw new Error("Fail-closed store outage scenario failed");
	console.log(
		"  process restart persistence: deferred until Stage 4 adds a persistent store",
	);
}

async function main(args: string[]): Promise<void> {
	const [command, ...options] = args;
	if (command === "demo") return runDemo();
	if (command === "stress") return runStress();
	if (command === "init") return runInit(options.includes("--force"));
	console.log("Usage: agentguard <demo|init|stress> [--force]");
}

void main(process.argv.slice(2)).catch((error: unknown) => {
	console.error(
		`agentguard: ${error instanceof Error ? error.message : String(error)}`,
	);
	process.exitCode = 1;
});
