export class GuardConfigError extends Error {
	static [Symbol.hasInstance](value: unknown): boolean {
		return (
			typeof value === "object" &&
			value !== null &&
			"code" in value &&
			value.code === "GUARD_CONFIG_ERROR"
		);
	}
	readonly code = "GUARD_CONFIG_ERROR";
	constructor(message: string) {
		super(message);
		this.name = "GuardConfigError";
	}
}

export class StoreUnavailableError extends Error {
	static [Symbol.hasInstance](value: unknown): boolean {
		return (
			typeof value === "object" &&
			value !== null &&
			"code" in value &&
			value.code === "STORE_UNAVAILABLE"
		);
	}
	readonly code = "STORE_UNAVAILABLE";
	constructor(message = "Budget store is unavailable", options?: ErrorOptions) {
		super(message, options);
		this.name = "StoreUnavailableError";
	}
}

export interface BudgetViolation {
	scope: string;
	limit: number;
	spent: number;
	reserved: number;
	requested: number;
	resetsAt?: number;
}

export class BudgetExceededError extends Error {
	static [Symbol.hasInstance](value: unknown): boolean {
		return (
			typeof value === "object" &&
			value !== null &&
			"code" in value &&
			value.code === "BUDGET_EXCEEDED"
		);
	}
	readonly code = "BUDGET_EXCEEDED";
	readonly scope: string;
	readonly limit: number;
	readonly spent: number;
	readonly reserved: number;
	readonly requested: number;
	readonly resetsAt?: number;
	constructor(v: BudgetViolation) {
		super(`Budget exceeded for ${v.scope}`);
		this.name = "BudgetExceededError";
		this.scope = v.scope;
		this.limit = v.limit;
		this.spent = v.spent;
		this.reserved = v.reserved;
		this.requested = v.requested;
		this.resetsAt = v.resetsAt;
	}
	toJSON(): BudgetViolation & { code: string; message: string } {
		return {
			code: this.code,
			message: this.message,
			scope: this.scope,
			limit: this.limit,
			spent: this.spent,
			reserved: this.reserved,
			requested: this.requested,
			resetsAt: this.resetsAt,
		};
	}
}

export class LoopDetectedError extends Error {
	static [Symbol.hasInstance](value: unknown): boolean {
		return (
			typeof value === "object" &&
			value !== null &&
			"code" in value &&
			value.code === "LOOP_DETECTED"
		);
	}
	readonly code = "LOOP_DETECTED";
	constructor(
		message: string,
		readonly reason: string,
	) {
		super(message);
		this.name = "LoopDetectedError";
	}
}

export function isBudgetExceededError(
	error: unknown,
): error is BudgetExceededError {
	return (
		typeof error === "object" &&
		error !== null &&
		"code" in error &&
		error.code === "BUDGET_EXCEEDED"
	);
}
