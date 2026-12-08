import { StoreUnavailableError } from "../errors.js";
import type { MicroUsd } from "../money.js";
import type {
	BudgetCheck,
	BudgetStore,
	ReserveRequest,
	ReserveResult,
	SpendSnapshot,
} from "./types.js";

interface Reservation {
	amount: MicroUsd;
	checks: BudgetCheck[];
	expiresAt: number;
	createdAt: number;
}
interface LedgerEntry {
	key: string;
	amount: MicroUsd;
	at: number;
}

export interface MemoryStoreSnapshot {
	version: 1;
	reservations: Record<string, Reservation>;
	ledger: LedgerEntry[];
}

export class MemoryStore implements BudgetStore {
	private reservations = new Map<string, Reservation>();
	private ledger: LedgerEntry[] = [];
	private tail: Promise<void> = Promise.resolve();

	async exportState(): Promise<MemoryStoreSnapshot> {
		return this.exclusive(() => ({
			version: 1,
			reservations: Object.fromEntries(
				[...this.reservations.entries()].map(([id, value]) => [
					id,
					{
						amount: value.amount,
						checks: value.checks.map((check) => ({
							...check,
							window: { ...check.window },
						})),
						expiresAt: value.expiresAt,
						createdAt: value.createdAt,
					},
				]),
			),
			ledger: this.ledger.map((entry) => ({ ...entry })),
		}));
	}

	async importState(snapshot: unknown): Promise<void> {
		await this.exclusive(() => {
			const state = validateSnapshot(snapshot);
			this.reservations = new Map(Object.entries(state.reservations));
			this.ledger = state.ledger;
		});
	}

	private async exclusive<T>(fn: () => T | Promise<T>): Promise<T> {
		let unlock!: () => void;
		const previous = this.tail;
		this.tail = new Promise<void>((resolve) => {
			unlock = resolve;
		});
		await previous;
		try {
			return await fn();
		} catch (cause) {
			if (cause instanceof StoreUnavailableError) throw cause;
			throw new StoreUnavailableError("MemoryStore operation failed", {
				cause,
			});
		} finally {
			unlock();
		}
	}

	private active(check: BudgetCheck, at: number): boolean {
		return (
			check.window.type !== "rolling" ||
			at >= check.at - check.window.durationMs
		);
	}

	private totals(check: BudgetCheck): { spent: number; reserved: number } {
		const cutoff =
			check.window.type === "rolling"
				? check.at - check.window.durationMs
				: -Infinity;
		const spent = this.ledger.reduce(
			(sum, e) => sum + (e.key === check.key && e.at >= cutoff ? e.amount : 0),
			0,
		);
		let reserved = 0;
		for (const r of this.reservations.values()) {
			if (
				r.expiresAt > check.at &&
				r.checks.some(
					(c) => c.key === check.key && this.active(check, r.createdAt),
				)
			)
				reserved += r.amount;
		}
		return { spent, reserved };
	}

	reserve(req: ReserveRequest): Promise<ReserveResult> {
		return this.exclusive(() => {
			if (this.reservations.has(req.id))
				throw new Error(`Reservation ${req.id} already exists`);
			const violations: ReserveResult["violations"] = [];
			const warnings: ReserveResult["warnings"] = [];
			for (const check of req.checks) {
				const { spent, reserved } = this.totals(check);
				const item = {
					scope: check.scope,
					limitMicroUsd: check.limitMicroUsd as MicroUsd,
					spentMicroUsd: spent as MicroUsd,
					reservedMicroUsd: reserved as MicroUsd,
					requestedMicroUsd: req.amountMicroUsd,
					resetsAt: check.resetsAt,
				};
				if (spent + reserved + req.amountMicroUsd > check.limitMicroUsd) {
					if (check.onExceed === "block") violations.push(item);
					else warnings.push(item);
				} else if (
					(spent + reserved + req.amountMicroUsd) / check.limitMicroUsd >=
					check.warnAt
				)
					warnings.push(item);
			}
			if (violations.length)
				return { allowed: false, reservationId: req.id, violations, warnings };
			this.reservations.set(req.id, {
				amount: req.amountMicroUsd,
				checks: req.checks,
				expiresAt: req.now + req.ttlMs,
				createdAt: req.now,
			});
			return { allowed: true, reservationId: req.id, violations, warnings };
		});
	}

	settle(
		id: string,
		actualMicroUsd: MicroUsd,
		now = Date.now(),
	): Promise<void> {
		return this.exclusive(() => {
			if (!Number.isSafeInteger(actualMicroUsd) || actualMicroUsd < 0)
				throw new RangeError("Invalid settlement amount");
			const reservation = this.reservations.get(id);
			if (!reservation) throw new Error(`Unknown or expired reservation ${id}`);
			this.reservations.delete(id);
			for (const check of reservation.checks)
				this.ledger.push({ key: check.key, amount: actualMicroUsd, at: now });
		});
	}

	release(id: string): Promise<void> {
		return this.exclusive(() => {
			this.reservations.delete(id);
		});
	}

	getSpend(scopeKey: string, now = Date.now()): Promise<SpendSnapshot> {
		return this.exclusive(() => {
			const spent = this.ledger.reduce(
				(sum, e) => sum + (e.key === scopeKey ? e.amount : 0),
				0,
			);
			let reserved = 0;
			for (const r of this.reservations.values())
				if (r.expiresAt > now && r.checks.some((c) => c.key === scopeKey))
					reserved += r.amount;
			return {
				spentMicroUsd: spent as MicroUsd,
				reservedMicroUsd: reserved as MicroUsd,
				asOf: now,
			};
		});
	}

	sweepExpired(now = Date.now()): Promise<number> {
		return this.exclusive(() => {
			let count = 0;
			for (const [id, r] of this.reservations)
				if (r.expiresAt <= now) {
					this.reservations.delete(id);
					count++;
				}
			this.ledger = this.ledger.filter(
				(e) => now - e.at < 31 * 24 * 60 * 60 * 1000,
			);
			return count;
		});
	}
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isSafeAmount(value: unknown): value is number {
	return Number.isSafeInteger(value) && (value as number) >= 0;
}

function validateSnapshot(snapshot: unknown): MemoryStoreSnapshot {
	if (
		!isRecord(snapshot) ||
		snapshot.version !== 1 ||
		!isRecord(snapshot.reservations) ||
		!Array.isArray(snapshot.ledger)
	)
		throw new TypeError("Invalid FileStore snapshot format");
	const reservations: Record<string, Reservation> = {};
	for (const [id, raw] of Object.entries(snapshot.reservations)) {
		if (
			!id ||
			!isRecord(raw) ||
			!isSafeAmount(raw.amount) ||
			!Number.isFinite(raw.expiresAt) ||
			!Number.isFinite(raw.createdAt) ||
			!Array.isArray(raw.checks)
		)
			throw new TypeError("Invalid reservation in FileStore snapshot");
		const checks = raw.checks.map((check): BudgetCheck => {
			if (
				!isRecord(check) ||
				typeof check.key !== "string" ||
				typeof check.scope !== "string" ||
				!isSafeAmount(check.limitMicroUsd) ||
				!Number.isFinite(check.warnAt) ||
				!Number.isFinite(check.at) ||
				(check.onExceed !== "block" && check.onExceed !== "warn") ||
				!isRecord(check.window)
			)
				throw new TypeError("Invalid budget check in FileStore snapshot");
			const w = check.window;
			if (w.type === "perRun")
				return { ...check, window: { type: "perRun" } } as BudgetCheck;
			if (
				w.type === "rolling" &&
				Number.isFinite(w.durationMs) &&
				(w.durationMs as number) > 0
			)
				return {
					...check,
					window: { type: "rolling", durationMs: w.durationMs as number },
				} as BudgetCheck;
			if (w.type === "calendar" && (w.unit === "day" || w.unit === "month"))
				return {
					...check,
					window: { type: "calendar", unit: w.unit },
				} as BudgetCheck;
			throw new TypeError("Invalid budget window in FileStore snapshot");
		});
		reservations[id] = {
			amount: raw.amount as MicroUsd,
			checks,
			expiresAt: raw.expiresAt as number,
			createdAt: raw.createdAt as number,
		};
	}
	const ledger = snapshot.ledger.map((entry): LedgerEntry => {
		if (
			!isRecord(entry) ||
			typeof entry.key !== "string" ||
			!isSafeAmount(entry.amount) ||
			!Number.isFinite(entry.at)
		)
			throw new TypeError("Invalid ledger entry in FileStore snapshot");
		return {
			key: entry.key,
			amount: entry.amount as MicroUsd,
			at: entry.at as number,
		};
	});
	return { version: 1, reservations, ledger };
}
