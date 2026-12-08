import { mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	createGuard,
	FileStore,
	RedisStore,
	StoreUnavailableError,
	usdToMicroUsd,
} from "../src/index.js";
import type { BudgetCheck, ReserveRequest } from "../src/store/types.js";

const directories: string[] = [];
async function tempDirectory(): Promise<string> {
	const directory = await mkdtemp(join(tmpdir(), "agentguard-chaos-"));
	directories.push(directory);
	return directory;
}
afterEach(async () => {
	for (const directory of directories.splice(0))
		await rm(directory, { recursive: true, force: true });
});

function request(id: string): ReserveRequest {
	const now = Date.now();
	const check: BudgetCheck = {
		key: "budget:global:test",
		scope: "global",
		limitMicroUsd: usdToMicroUsd(0.01),
		onExceed: "block",
		warnAt: 0.8,
		window: { type: "perRun" },
		at: now,
	};
	return {
		id,
		amountMicroUsd: usdToMicroUsd(0.001),
		checks: [check],
		ttlMs: 60_000,
		now,
	};
}

describe("FileStore persistence and chaos behavior", () => {
	it("retains settled spend across store instances and serializes a concurrent burst", async () => {
		const path = join(await tempDirectory(), "state.json");
		const first = new FileStore({ path });
		const hold = await first.reserve(request("persisted"));
		expect(hold.allowed).toBe(true);
		await first.settle("persisted", usdToMicroUsd(0.001), Date.now());
		const restarted = new FileStore({ path });
		expect((await restarted.getSpend("budget:global:test")).spentMicroUsd).toBe(
			usdToMicroUsd(0.001),
		);

		const results = await Promise.all(
			Array.from({ length: 25 }, (_, i) =>
				new FileStore({ path }).reserve({
					...request(`burst-${i}`),
					amountMicroUsd: usdToMicroUsd(0.001),
				}),
			),
		);
		expect(results.filter((result) => result.allowed)).toHaveLength(9);
		expect(results.filter((result) => !result.allowed)).toHaveLength(16);
	});

	it("fails closed on a corrupt snapshot and times out on a live lock", async () => {
		const directory = await tempDirectory();
		const corrupt = join(directory, "corrupt.json");
		await writeFile(corrupt, "{not-json", "utf8");
		await expect(
			new FileStore({ path: corrupt }).reserve(request("bad")),
		).rejects.toBeInstanceOf(StoreUnavailableError);

		const locked = join(directory, "locked.json");
		await writeFile(
			`${locked}.lock`,
			JSON.stringify({
				pid: process.pid,
				host: (await import("node:os")).hostname(),
			}),
		);
		await expect(
			new FileStore({ path: locked, lockTimeoutMs: 30, retryMs: 5 }).reserve(
				request("timeout"),
			),
		).rejects.toBeInstanceOf(StoreUnavailableError);
	});

	it("recovers an abandoned stale lock", async () => {
		const path = join(await tempDirectory(), "stale.json");
		await writeFile(`${path}.lock`, "{incomplete", "utf8");
		const old = new Date(Date.now() - 5_000);
		await utimes(`${path}.lock`, old, old);
		expect(
			(
				await new FileStore({
					path,
					staleLockMs: 500,
					lockTimeoutMs: 500,
				}).reserve(request("recovered"))
			).allowed,
		).toBe(true);
		expect(
			JSON.parse(await readFile(path, "utf8")).reservations.recovered,
		).toBeDefined();
	});
});

describe("RedisStore outage and fail-mode chaos behavior", () => {
	it("maps Redis outages to StoreUnavailableError", async () => {
		const unavailable = async (): Promise<never> => {
			throw new Error("simulated Redis outage");
		};
		const redis = new RedisStore({
			client: {
				eval: unavailable,
				hgetall: unavailable,
				smembers: unavailable,
			},
		});
		await expect(redis.reserve(request("redis-down"))).rejects.toBeInstanceOf(
			StoreUnavailableError,
		);
	});

	it("blocks closed by default and logs loudly once for explicit fail-open", async () => {
		const fail: never = undefined as never;
		const store = {
			reserve: async () => {
				throw new Error("simulated store outage");
			},
			settle: async () => fail,
			release: async () => fail,
			getSpend: async () => fail,
			sweepExpired: async () => fail,
		};
		const closed = createGuard({
			budgets: [{ scope: "global", limit: 1 }],
			store,
		});
		await expect(
			closed.reserve({}, usdToMicroUsd(0.001)),
		).rejects.toBeInstanceOf(StoreUnavailableError);

		const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
		const open = createGuard({
			budgets: [{ scope: "global", limit: 1 }],
			store,
			failMode: "open",
		});
		expect((await open.reserve({}, usdToMicroUsd(0.001))).amountMicroUsd).toBe(
			0,
		);
		expect(log).toHaveBeenCalledOnce();
		log.mockRestore();
	});
});
