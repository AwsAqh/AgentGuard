import { randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, rm, stat } from "node:fs/promises";
import { hostname } from "node:os";
import { dirname, resolve } from "node:path";
import { StoreUnavailableError } from "../errors.js";
import { MemoryStore, type MemoryStoreSnapshot } from "./memory.js";
import type {
	BudgetStore,
	ReserveRequest,
	ReserveResult,
	SpendSnapshot,
} from "./types.js";

export interface FileStoreOptions {
	path: string;
	lockTimeoutMs?: number;
	staleLockMs?: number;
	retryMs?: number;
}

/** Persistent single-host store. Lockfiles serialize independent instances/processes. */
export class FileStore implements BudgetStore {
	private readonly path: string;
	private readonly lockTimeoutMs: number;
	private readonly staleLockMs: number;
	private readonly retryMs: number;

	constructor(options: FileStoreOptions) {
		if (!options.path) throw new TypeError("FileStore path is required");
		this.path = resolve(options.path);
		this.lockTimeoutMs = options.lockTimeoutMs ?? 5_000;
		this.staleLockMs = options.staleLockMs ?? 30_000;
		this.retryMs = options.retryMs ?? 10;
		if (
			![this.lockTimeoutMs, this.staleLockMs, this.retryMs].every(
				Number.isSafeInteger,
			) ||
			this.lockTimeoutMs < 1 ||
			this.staleLockMs < 1 ||
			this.retryMs < 1
		)
			throw new TypeError("FileStore lock timings must be positive integers");
	}

	reserve(req: ReserveRequest): Promise<ReserveResult> {
		return this.mutate((store) => store.reserve(req));
	}
	settle(
		id: string,
		amount: Parameters<BudgetStore["settle"]>[1],
		now?: number,
	): Promise<void> {
		return this.mutate((store) => store.settle(id, amount, now));
	}
	release(id: string): Promise<void> {
		return this.mutate((store) => store.release(id));
	}
	getSpend(key: string, now?: number): Promise<SpendSnapshot> {
		return this.withStore((store) => store.getSpend(key, now), false);
	}
	sweepExpired(now?: number): Promise<number> {
		return this.mutate((store) => store.sweepExpired(now));
	}

	private async withStore<T>(
		fn: (store: MemoryStore) => Promise<T>,
		persist: boolean,
	): Promise<T> {
		let lock: Awaited<ReturnType<typeof open>> | undefined;
		const lockPath = `${this.path}.lock`;
		const owner = randomUUID();
		try {
			await mkdir(dirname(this.path), { recursive: true });
			const deadline = Date.now() + this.lockTimeoutMs;
			while (!lock) {
				try {
					lock = await open(lockPath, "wx", 0o600);
					await lock.writeFile(
						JSON.stringify({
							owner,
							pid: process.pid,
							host: hostname(),
							at: Date.now(),
						}),
					);
					await lock.sync();
				} catch (error) {
					if (lock) {
						await lock.close().catch(() => undefined);
						lock = undefined;
					}
					if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
					try {
						const info = await stat(lockPath);
						let ownerAlive = false;
						try {
							const ownerInfo = JSON.parse(
								await readFile(lockPath, "utf8"),
							) as { pid?: number; host?: string };
							if (
								ownerInfo.host === hostname() &&
								Number.isSafeInteger(ownerInfo.pid)
							) {
								try {
									process.kill(ownerInfo.pid as number, 0);
									ownerAlive = true;
								} catch (killError) {
									ownerAlive =
										(killError as NodeJS.ErrnoException).code === "EPERM";
								}
							}
						} catch {
							/* an incomplete lock can age out */
						}
						if (!ownerAlive && Date.now() - info.mtimeMs > this.staleLockMs) {
							await rm(lockPath, { force: true });
							continue;
						}
					} catch (statError) {
						if ((statError as NodeJS.ErrnoException).code === "ENOENT")
							continue;
						throw statError;
					}
					if (Date.now() >= deadline)
						throw new Error("Timed out waiting for FileStore lock");
					await new Promise((resolveDelay) =>
						setTimeout(resolveDelay, this.retryMs),
					);
				}
			}
			const store = new MemoryStore();
			let snapshot: unknown;
			try {
				snapshot = JSON.parse(await readFile(this.path, "utf8"));
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
				snapshot = {
					version: 1,
					reservations: {},
					ledger: [],
				} satisfies MemoryStoreSnapshot;
			}
			await store.importState(snapshot);
			const result = await fn(store);
			if (persist) {
				const temp = `${this.path}.${owner}.tmp`;
				const file = await open(temp, "wx", 0o600);
				try {
					await file.writeFile(JSON.stringify(await store.exportState()));
					await file.sync();
				} finally {
					await file.close();
				}
				try {
					await rename(temp, this.path);
				} catch (error) {
					await rm(temp, { force: true });
					throw error;
				}
			}
			return result;
		} catch (cause) {
			if (cause instanceof StoreUnavailableError) throw cause;
			throw new StoreUnavailableError("FileStore operation failed", { cause });
		} finally {
			if (lock) {
				await lock.close().catch(() => undefined);
				try {
					const data = JSON.parse(await readFile(lockPath, "utf8")) as {
						owner?: string;
					};
					if (data.owner === owner) await rm(lockPath, { force: true });
				} catch {
					/* another owner replaced a stale lock */
				}
			}
		}
	}

	private mutate<T>(fn: (store: MemoryStore) => Promise<T>): Promise<T> {
		return this.withStore(fn, true);
	}
}
