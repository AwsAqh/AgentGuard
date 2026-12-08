import {
	createRunContext,
	currentContext,
	type GuardContext,
	runWithContext,
} from "./context.js";
import {
	BudgetExceededError,
	GuardConfigError,
	StoreUnavailableError,
} from "./errors.js";
import { GuardEvents } from "./events.js";
import { type MicroUsd, usdToMicroUsd } from "./money.js";
import type { TokenUsage } from "./pricing/index.js";
import {
	estimateCost,
	type ModelPrice,
	type PriceLookupOptions,
	type UnknownModelPolicy,
} from "./pricing/index.js";
import { MemoryStore } from "./store/memory.js";
import type {
	BudgetCheck,
	BudgetStore,
	BudgetWindow,
	SpendSnapshot,
} from "./store/types.js";
import { createWrappedFunction, type GenericWrapOptions } from "./wrap.js";

export type BudgetScope = "global" | "customer" | "agent" | "run";
export interface BudgetDefinition {
	scope: BudgetScope;
	limit: number;
	warnAt?: number;
	onExceed?: "block" | "warn";
	window?: "perRun" | "day" | "month" | { rollingMs: number };
}
export interface GuardConfig {
	budgets: BudgetDefinition[];
	store?: BudgetStore;
	failMode?: "closed" | "open";
	reservationTtlMs?: number;
	events?: GuardEvents;
	onWarn?: (e: unknown) => void;
	onBlock?: (e: unknown) => void;
	onError?: (e: unknown) => void;
	onSettle?: (e: unknown) => void;
	pricing?: Record<
		string,
		Partial<ModelPrice> & { input: number; output: number }
	>;
	unknownModel?: UnknownModelPolicy;
	defaultMaxOutputTokens?: number;
}
export interface Reservation {
	id: string;
	amountMicroUsd: MicroUsd;
	context: GuardContext & { runId: string };
	limits: Array<{ scope: string; limitMicroUsd: MicroUsd }>;
}

let idSequence = 0;
let failOpenWarningLogged = false;
function makeId(): string {
	return `ag_${Date.now().toString(36)}_${(++idSequence).toString(36)}`;
}
function windowFor(value: BudgetDefinition["window"]): BudgetWindow {
	if (!value || value === "perRun") return { type: "perRun" };
	if (value === "day" || value === "month")
		return { type: "calendar", unit: value };
	if (
		"rollingMs" in value &&
		Number.isFinite(value.rollingMs) &&
		value.rollingMs > 0
	)
		return { type: "rolling", durationMs: value.rollingMs };
	throw new GuardConfigError(
		"Budget rollingMs must be a positive finite number",
	);
}
function resolveKey(
	scope: BudgetScope,
	i: number,
	ctx: GuardContext,
	now: number,
	w: BudgetWindow,
): { key: string; scopeLabel: string; resetsAt?: number } | undefined {
	let id: string;
	if (scope === "global") id = "global";
	else if (scope === "customer") {
		if (!ctx.customerId) return undefined;
		id = `customer:${ctx.customerId}`;
	} else if (scope === "agent") {
		if (!ctx.agentId)
			throw new GuardConfigError(
				"agentId is required for agent-scoped budgets",
			);
		id = `agent:${ctx.agentId}`;
	} else {
		if (!ctx.runId)
			throw new GuardConfigError("runId is required for run-scoped budgets");
		id = `run:${ctx.runId}`;
	}
	const base = `budget:${i}:${id}`;
	if (w.type === "perRun") return { key: `${base}:perRun`, scopeLabel: id };
	if (w.type === "rolling")
		return {
			key: `${base}:rolling`,
			scopeLabel: id,
			resetsAt: now + w.durationMs,
		};
	const d = new Date(now);
	if (w.unit === "day") {
		const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
		return {
			key: `${base}:day:${start}`,
			scopeLabel: id,
			resetsAt: start + 86_400_000,
		};
	}
	const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
	return {
		key: `${base}:month:${start}`,
		scopeLabel: id,
		resetsAt: Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1),
	};
}

export class SpendGuard {
	readonly events: GuardEvents;
	readonly store: BudgetStore;
	private readonly budgets: BudgetDefinition[];
	private readonly failMode: "closed" | "open";
	private readonly ttl: number;
	private readonly warnedModels = new Set<string>();
	readonly defaultMaxOutputTokens: number;
	constructor(private readonly config: GuardConfig) {
		if (!Array.isArray(config.budgets) || !config.budgets.length)
			throw new GuardConfigError("At least one budget is required");
		this.budgets = config.budgets.map((b) => {
			usdToMicroUsd(b.limit);
			const warnAt = b.warnAt ?? 0.8;
			if (!Number.isFinite(warnAt) || warnAt < 0 || warnAt > 1)
				throw new GuardConfigError("warnAt must be between 0 and 1");
			if (!["global", "customer", "agent", "run"].includes(b.scope))
				throw new GuardConfigError(`Invalid budget scope: ${b.scope}`);
			windowFor(b.window);
			return { ...b, warnAt, onExceed: b.onExceed ?? "block" };
		});
		this.store = config.store ?? new MemoryStore();
		this.failMode = config.failMode ?? "closed";
		this.ttl = config.reservationTtlMs ?? 120_000;
		if (!Number.isSafeInteger(this.ttl) || this.ttl < 1)
			throw new GuardConfigError("reservationTtlMs must be a positive integer");
		this.events = config.events ?? new GuardEvents();
		this.defaultMaxOutputTokens = config.defaultMaxOutputTokens ?? 4096;
		if (
			!Number.isSafeInteger(this.defaultMaxOutputTokens) ||
			this.defaultMaxOutputTokens < 1
		)
			throw new GuardConfigError(
				"defaultMaxOutputTokens must be a positive integer",
			);
	}
	estimate(model: string, usage: TokenUsage): MicroUsd {
		const options: PriceLookupOptions = {
			pricing: this.config.pricing,
			unknownModel: this.config.unknownModel ?? "conservative",
			onWarning: (message) => {
				if (this.warnedModels.has(model)) return;
				this.warnedModels.add(model);
				this.notifyWarning(message);
			},
		};
		return estimateCost(model, usage, options).amountMicroUsd;
	}
	notifyWarning(data: unknown): void {
		this.events.emit("warn", data);
		try {
			this.config.onWarn?.(data);
		} catch {
			/* callbacks isolated */
		}
	}
	async run<T>(
		context: GuardContext,
		fn: (call: {
			context: GuardContext & { runId: string };
			guard: SpendGuard;
		}) => T | Promise<T>,
	): Promise<T> {
		const runContext = createRunContext(context);
		return await runWithContext(runContext, () =>
			fn({ context: runContext, guard: this }),
		);
	}
	wrap<A extends unknown[], R>(
		fn: (...args: A) => R,
		options: GenericWrapOptions<A, Awaited<R>>,
	): (...args: A) => Promise<Awaited<R>> {
		return createWrappedFunction<A, Awaited<R>>(
			this,
			fn as (...args: A) => Awaited<R>,
			options as GenericWrapOptions<A, Awaited<R>>,
		);
	}
	async reserve(
		context: GuardContext,
		amountMicroUsd: MicroUsd,
	): Promise<Reservation> {
		if (!Number.isSafeInteger(amountMicroUsd) || amountMicroUsd < 0)
			throw new GuardConfigError(
				"Reservation amount must be non-negative integer micro-USD",
			);
		const now = Date.now(),
			activeContext = currentContext(),
			ctx = {
				...activeContext,
				...context,
				runId: context.runId ?? activeContext?.runId ?? makeId(),
				tags: { ...activeContext?.tags, ...context.tags },
			},
			checks: BudgetCheck[] = [];
		this.budgets.forEach((budget, i) => {
			const window = windowFor(budget.window),
				key = resolveKey(budget.scope, i, ctx, now, window);
			if (key)
				checks.push({
					key: key.key,
					scope: key.scopeLabel,
					limitMicroUsd: usdToMicroUsd(budget.limit),
					onExceed: budget.onExceed ?? "block",
					warnAt: budget.warnAt ?? 0.8,
					window,
					at: now,
					resetsAt: key.resetsAt,
				});
		});
		const id = makeId();
		try {
			const result = await this.store.reserve({
				id,
				amountMicroUsd,
				checks,
				ttlMs: this.ttl,
				now,
			});
			for (const warning of result.warnings) {
				this.events.emit("warn", warning);
				try {
					this.config.onWarn?.(warning);
				} catch {
					/* callbacks isolated */
				}
			}
			if (!result.allowed) {
				const v = result.violations[0];
				if (!v)
					throw new StoreUnavailableError(
						"Store denied a reservation without reporting a violated budget",
					);
				const error = new BudgetExceededError({
					scope: v.scope,
					limit: v.limitMicroUsd,
					spent: v.spentMicroUsd,
					reserved: v.reservedMicroUsd,
					requested: v.requestedMicroUsd,
					resetsAt: v.resetsAt,
				});
				this.events.emit("block", error);
				try {
					this.config.onBlock?.(error);
				} catch {
					/* callbacks isolated */
				}
				throw error;
			}
			return {
				id,
				amountMicroUsd,
				context: ctx,
				limits: checks.map((check) => ({
					scope: check.scope,
					limitMicroUsd: check.limitMicroUsd,
				})),
			};
		} catch (error) {
			if (error instanceof BudgetExceededError) throw error;
			this.events.emit("error", error);
			try {
				this.config.onError?.(error);
			} catch {
				/* callbacks isolated */
			}
			if (this.failMode === "closed")
				throw error instanceof StoreUnavailableError
					? error
					: new StoreUnavailableError(undefined, { cause: error });
			if (!failOpenWarningLogged) {
				failOpenWarningLogged = true;
				console.error(
					"AgentGuard failMode=open: budget storage failed; allowing calls without enforcing spend limits. This warning is shown once per process.",
				);
			}
			return { id, amountMicroUsd: 0 as MicroUsd, context: ctx, limits: [] };
		}
	}
	streamExceeded(
		reservation: Reservation,
		actualMicroUsd: MicroUsd,
	): BudgetExceededError {
		const selected = reservation.limits.reduce(
			(lowest, item) =>
				item.limitMicroUsd < lowest.limitMicroUsd ? item : lowest,
			reservation.limits[0] ?? {
				scope: reservation.context.runId,
				limitMicroUsd: reservation.amountMicroUsd,
			},
		);
		return new BudgetExceededError({
			scope: selected.scope,
			limit: selected.limitMicroUsd,
			spent: actualMicroUsd,
			reserved: reservation.amountMicroUsd,
			requested: Math.max(0, actualMicroUsd - reservation.amountMicroUsd),
		});
	}
	async settle(
		reservation: Reservation,
		actualMicroUsd: MicroUsd,
	): Promise<void> {
		if (!Number.isSafeInteger(actualMicroUsd) || actualMicroUsd < 0)
			throw new GuardConfigError(
				"Settlement must be a non-negative safe integer in micro-USD",
			);
		if (!reservation.amountMicroUsd) return;
		await this.store.settle(reservation.id, actualMicroUsd);
		const data = {
			reservationId: reservation.id,
			actualMicroUsd,
			context: reservation.context,
		};
		this.events.emit("settle", data);
		try {
			this.config.onSettle?.(data);
		} catch {
			/* callbacks isolated */
		}
	}
	async release(reservation: Reservation): Promise<void> {
		if (reservation.amountMicroUsd) await this.store.release(reservation.id);
	}
	async getSpend(scopeKey: string): Promise<SpendSnapshot> {
		return this.store.getSpend(scopeKey);
	}
	async sweepExpired(now?: number): Promise<number> {
		return this.store.sweepExpired(now);
	}
}
export function createGuard(config: GuardConfig): SpendGuard {
	return new SpendGuard(config);
}
