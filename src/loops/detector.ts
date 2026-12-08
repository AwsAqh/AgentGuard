import { createHash } from "node:crypto";
import type { GuardContext } from "../context.js";
import { GuardConfigError, LoopDetectedError } from "../errors.js";
import type { GuardEvents } from "../events.js";
export interface LoopConfig {
	maxCalls?: number;
	maxSteps?: number;
	maxDurationMs?: number;
	repeatThreshold?: number;
	repeatWindowMs?: number;
	maxCostMicroUsdPerWindow?: number;
	costWindowMs?: number;
	toolErrorThreshold?: number;
	events?: GuardEvents;
	context?: GuardContext;
	onLoop?: (error: LoopDetectedError) => void;
}
export interface LoopInput {
	model: string;
	messages?: unknown;
	tool?: { name: string; args: unknown };
	step?: number;
	now?: number;
}
function stable(value: unknown): string {
	if (value === null || typeof value !== "object")
		return JSON.stringify(value) ?? "undefined";
	if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
	return `{${Object.keys(value as object)
		.sort()
		.map(
			(k) =>
				`${JSON.stringify(k)}:${stable((value as Record<string, unknown>)[k])}`,
		)
		.join(",")}}`;
}
function digest(value: unknown): string {
	return createHash("sha256").update(stable(value)).digest("hex");
}
export class LoopDetector {
	private calls = 0;
	private startedAt: number;
	private seen: Array<{ key: string; at: number }> = [];
	private costs: Array<{ amount: number; at: number }> = [];
	private toolFailures = new Map<string, number>();
	constructor(
		private readonly config: LoopConfig = {},
		now = Date.now(),
	) {
		this.startedAt = now;
		for (const [key, value] of Object.entries(config))
			if (
				key !== "events" &&
				key !== "context" &&
				key !== "onLoop" &&
				value !== undefined &&
				(!Number.isFinite(value) || Number(value) < 1)
			)
				throw new GuardConfigError(`${key} must be a positive finite number`);
	}
	private stop(message: string, reason: string): never {
		const error = new LoopDetectedError(message, reason);
		this.config.events?.emit("loop", {
			error,
			context: this.config.context,
		});
		try {
			this.config.onLoop?.(error);
		} catch {
			// Observability callbacks cannot change loop enforcement.
		}
		throw error;
	}
	beforeCall(input: LoopInput): void {
		const now = input.now ?? Date.now();
		this.calls++;
		if (this.calls > (this.config.maxCalls ?? 200))
			this.stop("Maximum calls per run exceeded", "maxCalls");
		if (
			this.config.maxSteps !== undefined &&
			(input.step ?? this.calls) > this.config.maxSteps
		)
			this.stop("Maximum steps per run exceeded", "maxSteps");
		if (now - this.startedAt > (this.config.maxDurationMs ?? Infinity))
			this.stop("Maximum run duration exceeded", "maxDurationMs");
		const key = digest([
				input.model,
				input.messages,
				input.tool?.name,
				input.tool?.args,
			]),
			window = this.config.repeatWindowMs ?? 60_000;
		this.seen = this.seen.filter((x) => now - x.at <= window);
		const count = this.seen.filter((x) => x.key === key).length + 1;
		this.seen.push({ key, at: now });
		if (count >= (this.config.repeatThreshold ?? 4))
			this.stop("Repeated identical model/tool request detected", "repeat");
	}
	recordCost(amountMicroUsd: number, now = Date.now()): void {
		this.costs.push({ amount: amountMicroUsd, at: now });
		const window = this.config.costWindowMs ?? 60_000;
		this.costs = this.costs.filter((x) => now - x.at <= window);
		if (
			this.config.maxCostMicroUsdPerWindow !== undefined &&
			this.costs.reduce((s, x) => s + x.amount, 0) >
				this.config.maxCostMicroUsdPerWindow
		)
			this.stop("Cost velocity threshold exceeded", "costVelocity");
	}
	recordToolResult(toolName: string, succeeded: boolean): void {
		const n = succeeded ? 0 : (this.toolFailures.get(toolName) ?? 0) + 1;
		this.toolFailures.set(toolName, n);
		if (n >= (this.config.toolErrorThreshold ?? Infinity))
			this.stop(`Tool ${toolName} failed repeatedly`, "toolErrorSpiral");
	}
}
export function hashLoopInput(input: LoopInput): string {
	return digest(input);
}
