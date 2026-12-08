import type { GuardEvent, GuardEventName, GuardEvents } from "../events.js";

interface TargetBase {
	id?: string;
	events?: GuardEventName[];
	debounceMs?: number;
}

export type AlertTarget =
	| (TargetBase & { type: "slack"; webhookUrl: string })
	| (TargetBase & {
			type: "email";
			apiKey: string;
			from: string;
			to: string | string[];
	  })
	| (TargetBase & {
			type: "webhook";
			url: string;
			headers?: Record<string, string>;
	  });

export interface AlertNotifierOptions {
	targets: AlertTarget[];
	fetch?: typeof fetch;
	requestTimeoutMs?: number;
	onError?: (error: Error, target: AlertTarget) => void;
}

interface PendingAlert {
	target: AlertTarget;
	event: GuardEvent;
	timer: ReturnType<typeof setTimeout>;
}

function safeUrl(raw: string, label: string): string {
	let url: URL;
	try {
		url = new URL(raw);
	} catch {
		throw new TypeError(`${label} must be an absolute HTTPS URL`);
	}
	if (url.protocol !== "https:") throw new TypeError(`${label} must use HTTPS`);
	return url.toString();
}

function record(value: unknown): Record<string, unknown> {
	return typeof value === "object" && value !== null
		? (value as Record<string, unknown>)
		: {};
}

function describe(event: GuardEvent): string {
	const data = record(event.data);
	const context = record(data.context);
	const agent =
		typeof context.agentId === "string" ? ` · agent ${context.agentId}` : "";
	const run =
		typeof context.runId === "string" ? ` · run ${context.runId}` : "";
	const when = new Date(event.at).toISOString();
	const rawCost =
		data.actualMicroUsd ??
		data.requestedMicroUsd ??
		data.requested ??
		record(data.error).requested;
	const cost =
		Number.isSafeInteger(rawCost) && Number(rawCost) >= 0
			? ` · estimated $${(Number(rawCost) / 1_000_000).toFixed(4)}`
			: "";
	return `AgentGuard ${event.type}${agent}${run}${cost} · ${when}`;
}

/** Delivers alerts after a quiet period. Event callbacks only schedule work and never await a notifier. */
export function createAlertNotifier(
	events: GuardEvents,
	options: AlertNotifierOptions,
) {
	const fetcher = options.fetch ?? globalThis.fetch;
	const timeoutMs = options.requestTimeoutMs ?? 8_000;
	if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1)
		throw new TypeError("requestTimeoutMs must be a positive integer");
	const targets = options.targets.map((target, index) => {
		const id = target.id ?? `target-${index}`;
		if (target.type === "slack")
			safeUrl(target.webhookUrl, "Slack webhook URL");
		if (target.type === "webhook") safeUrl(target.url, "Webhook URL");
		if (
			target.type === "email" &&
			(!target.apiKey || !target.from || !target.to)
		)
			throw new TypeError(
				"Email alerts require an API key, from, and to address",
			);
		const debounceMs = target.debounceMs ?? 30_000;
		if (!Number.isSafeInteger(debounceMs) || debounceMs < 0)
			throw new TypeError("debounceMs must be a non-negative integer");
		return { id, target, debounceMs };
	});
	const pending = new Map<string, PendingAlert>();
	let closed = false;

	const deliver = async (target: AlertTarget, event: GuardEvent) => {
		const message = describe(event);
		try {
			let response: Response;
			if (target.type === "slack") {
				response = await fetcher(
					safeUrl(target.webhookUrl, "Slack webhook URL"),
					{
						method: "POST",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ text: message }),
						signal: AbortSignal.timeout(timeoutMs),
					},
				);
			} else if (target.type === "email") {
				response = await fetcher("https://api.resend.com/emails", {
					method: "POST",
					headers: {
						authorization: `Bearer ${target.apiKey}`,
						"content-type": "application/json",
					},
					body: JSON.stringify({
						from: target.from,
						to: target.to,
						subject: `AgentGuard ${event.type} alert`,
						text: message,
					}),
					signal: AbortSignal.timeout(timeoutMs),
				});
			} else {
				const headers = new Headers(target.headers);
				headers.set("content-type", "application/json");
				response = await fetcher(safeUrl(target.url, "Webhook URL"), {
					method: "POST",
					headers,
					body: JSON.stringify({
						source: "agentguard",
						type: event.type,
						occurredAt: new Date(event.at).toISOString(),
						message,
					}),
					signal: AbortSignal.timeout(timeoutMs),
				});
			}
			if (!response.ok)
				throw new Error(`Alert delivery failed (${response.status}).`);
		} catch (cause) {
			try {
				options.onError?.(
					cause instanceof Error ? cause : new Error("Alert delivery failed."),
					target,
				);
			} catch {
				// Alert errors cannot interrupt the guarded operation.
			}
		}
	};

	const flushOne = (key: string) => {
		const alert = pending.get(key);
		if (!alert) return Promise.resolve();
		clearTimeout(alert.timer);
		pending.delete(key);
		return deliver(alert.target, alert.event);
	};

	const schedule = (event: GuardEvent) => {
		if (closed) return;
		for (const { id, target, debounceMs } of targets) {
			if (target.events && !target.events.includes(event.type)) continue;
			const key = `${id}:${event.type}`;
			const current = pending.get(key);
			if (current) clearTimeout(current.timer);
			const timer = setTimeout(() => void flushOne(key), debounceMs);
			timer.unref?.();
			pending.set(key, { target, event, timer });
		}
	};

	const detach = (["warn", "block", "loop", "settle", "error"] as const).map(
		(type) => events.on(type, schedule),
	);
	return {
		flush: async () => {
			await Promise.all([...pending.keys()].map((key) => flushOne(key)));
		},
		close: async (flushPending = true) => {
			closed = true;
			for (const remove of detach) remove();
			if (flushPending) await Promise.all([...pending.keys()].map(flushOne));
			else {
				for (const alert of pending.values()) clearTimeout(alert.timer);
				pending.clear();
			}
		},
	};
}
