import { randomUUID } from "node:crypto";
import { currentContext } from "../context.js";
import type { GuardEvent, GuardEvents } from "../events.js";

export type ReportedEventType = "warn" | "block" | "loop" | "settle" | "error";

export interface CloudEvent {
	eventId: string;
	type: ReportedEventType;
	occurredAt: string;
	agentId?: string;
	runId?: string;
	customerId?: string;
	model?: string;
	costMicroUsd: number;
	inputTokens?: number;
	outputTokens?: number;
}

export interface CloudReporterOptions {
	apiKey: string;
	endpoint?: string;
	batchSize?: number;
	flushIntervalMs?: number;
	maxQueueSize?: number;
	requestTimeoutMs?: number;
	fetch?: typeof fetch;
	onError?: (error: Error) => void;
}

function object(value: unknown): Record<string, unknown> {
	return typeof value === "object" && value !== null
		? (value as Record<string, unknown>)
		: {};
}

function text(value: unknown): string | undefined {
	return typeof value === "string" && value.length <= 128 ? value : undefined;
}

function integer(value: unknown): number | undefined {
	return Number.isSafeInteger(value) && (value as number) >= 0
		? (value as number)
		: undefined;
}

/** Converts SDK events to the allow-listed event contract; prompt content is never serialized. */
export function toCloudEvent(event: GuardEvent): CloudEvent {
	const data = object(event.data);
	const context = object(data.context ?? currentContext());
	const details = object(data.error ?? data);
	const cost =
		integer(data.actualMicroUsd) ??
		integer(data.requestedMicroUsd) ??
		integer(details.requested) ??
		integer(data.costMicroUsd) ??
		0;
	const record: CloudEvent = {
		eventId: randomUUID(),
		type: event.type,
		occurredAt: new Date(event.at).toISOString(),
		costMicroUsd: cost,
	};
	const agentId = text(context.agentId);
	const runId = text(context.runId);
	const customerId = text(context.customerId);
	const model = text(data.model);
	const inputTokens = integer(data.inputTokens);
	const outputTokens = integer(data.outputTokens);
	if (agentId) record.agentId = agentId;
	if (runId) record.runId = runId;
	if (customerId) record.customerId = customerId;
	if (model) record.model = model;
	if (inputTokens !== undefined) record.inputTokens = inputTokens;
	if (outputTokens !== undefined) record.outputTokens = outputTokens;
	return record;
}

/** Batches telemetry off the enforcement path. Delivery failures are queued and reported asynchronously. */
export class CloudReporter {
	private readonly endpoint: string;
	private readonly fetcher: typeof fetch;
	private readonly batchSize: number;
	private readonly maxQueueSize: number;
	private readonly requestTimeoutMs: number;
	private readonly queue: CloudEvent[] = [];
	private readonly interval: ReturnType<typeof setInterval>;
	private flushing?: Promise<void>;
	private droppedCount = 0;
	private detachListeners: Array<() => void> = [];

	constructor(private readonly options: CloudReporterOptions) {
		if (!options.apiKey.trim()) throw new TypeError("apiKey is required");
		const base = options.endpoint ?? "http://localhost:8080";
		let endpoint: URL;
		try {
			endpoint = new URL(base);
		} catch {
			throw new TypeError("endpoint must be an absolute HTTP(S) URL");
		}
		if (
			(endpoint.protocol !== "https:" &&
				endpoint.hostname !== "localhost" &&
				endpoint.hostname !== "127.0.0.1" &&
				endpoint.hostname !== "[::1]") ||
			endpoint.username ||
			endpoint.password
		)
			throw new TypeError(
				"endpoint must use HTTPS except for local development",
			);
		this.endpoint = `${base.replace(/\/$/, "")}/v1/events`;
		this.fetcher = options.fetch ?? globalThis.fetch;
		this.batchSize = options.batchSize ?? 50;
		this.maxQueueSize = options.maxQueueSize ?? 1_000;
		this.requestTimeoutMs = options.requestTimeoutMs ?? 10_000;
		if (this.batchSize > 100)
			throw new TypeError("batchSize cannot exceed the server limit of 100");
		for (const [name, value] of Object.entries({
			batchSize: this.batchSize,
			maxQueueSize: this.maxQueueSize,
			requestTimeoutMs: this.requestTimeoutMs,
		}))
			if (!Number.isSafeInteger(value) || value < 1)
				throw new TypeError(`${name} must be a positive integer`);
		const flushIntervalMs = options.flushIntervalMs ?? 2_000;
		if (!Number.isSafeInteger(flushIntervalMs) || flushIntervalMs < 1)
			throw new TypeError("flushIntervalMs must be a positive integer");
		this.interval = setInterval(() => void this.flush(), flushIntervalMs);
		this.interval.unref?.();
	}

	attach(events: GuardEvents): () => void {
		const detach = (["warn", "block", "loop", "settle", "error"] as const).map(
			(type) => events.on(type, (event) => this.report(event)),
		);
		this.detachListeners.push(...detach);
		return () => {
			for (const remove of detach) remove();
			this.detachListeners = this.detachListeners.filter(
				(remove) => !detach.includes(remove),
			);
		};
	}

	/** Synchronous and bounded. It never awaits network I/O. */
	report(event: GuardEvent): void {
		if (this.queue.length >= this.maxQueueSize) {
			this.queue.shift();
			this.droppedCount++;
		}
		this.queue.push(toCloudEvent(event));
		if (this.queue.length >= this.batchSize)
			queueMicrotask(() => void this.flush());
	}

	get queuedCount(): number {
		return this.queue.length;
	}

	get droppedEvents(): number {
		return this.droppedCount;
	}

	flush(): Promise<void> {
		if (this.flushing) return this.flushing;
		this.flushing = this.sendQueued();
		return this.flushing.finally(() => {
			this.flushing = undefined;
		});
	}

	async close(options: { flush?: boolean } = {}): Promise<void> {
		clearInterval(this.interval);
		for (const remove of this.detachListeners) remove();
		this.detachListeners = [];
		if (options.flush !== false) await this.flush();
	}

	private async sendQueued(): Promise<void> {
		while (this.queue.length) {
			const batch = this.queue.splice(0, this.batchSize);
			try {
				const response = await this.fetcher(this.endpoint, {
					method: "POST",
					headers: {
						authorization: `Bearer ${this.options.apiKey}`,
						"content-type": "application/json",
					},
					body: JSON.stringify(batch),
					signal: AbortSignal.timeout(this.requestTimeoutMs),
				});
				if (!response.ok)
					throw new Error(`Cloud event request failed (${response.status}).`);
			} catch (cause) {
				const remaining = Math.max(0, this.maxQueueSize - this.queue.length);
				const retryBatch = remaining ? batch.slice(-remaining) : [];
				this.queue.unshift(...retryBatch);
				this.droppedCount += batch.length - retryBatch.length;
				this.notifyError(
					cause instanceof Error
						? cause
						: new Error("Cloud event delivery failed."),
				);
				return;
			}
		}
	}

	private notifyError(error: Error): void {
		try {
			this.options.onError?.(error);
		} catch {
			// Telemetry errors cannot escape into application code.
		}
	}
}

export function createCloudReporter(
	options: CloudReporterOptions,
): CloudReporter {
	return new CloudReporter(options);
}
