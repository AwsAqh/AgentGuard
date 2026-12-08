import type { MicroUsd } from "../money.js";

export type BudgetWindow =
	| { type: "perRun" }
	| { type: "rolling"; durationMs: number }
	| { type: "calendar"; unit: "day" | "month" };

export interface BudgetCheck {
	key: string;
	scope: string;
	limitMicroUsd: MicroUsd;
	onExceed: "block" | "warn";
	warnAt: number;
	window: BudgetWindow;
	at: number;
	resetsAt?: number;
}

export interface ReserveRequest {
	id: string;
	amountMicroUsd: MicroUsd;
	checks: BudgetCheck[];
	ttlMs: number;
	now: number;
}

export interface ReserveResult {
	allowed: boolean;
	reservationId: string;
	violations: Array<{
		scope: string;
		limitMicroUsd: MicroUsd;
		spentMicroUsd: MicroUsd;
		reservedMicroUsd: MicroUsd;
		requestedMicroUsd: MicroUsd;
		resetsAt?: number;
	}>;
	warnings: Array<{
		scope: string;
		limitMicroUsd: MicroUsd;
		spentMicroUsd: MicroUsd;
		reservedMicroUsd: MicroUsd;
		requestedMicroUsd: MicroUsd;
		resetsAt?: number;
	}>;
}

export interface SpendSnapshot {
	spentMicroUsd: MicroUsd;
	reservedMicroUsd: MicroUsd;
	asOf: number;
}

export interface BudgetStore {
	reserve(req: ReserveRequest): Promise<ReserveResult>;
	settle(id: string, actualMicroUsd: MicroUsd, now?: number): Promise<void>;
	release(id: string): Promise<void>;
	getSpend(scopeKey: string, now?: number): Promise<SpendSnapshot>;
	sweepExpired(now?: number): Promise<number>;
}
