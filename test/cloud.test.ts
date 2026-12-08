import { describe, expect, it, vi } from "vitest";
import { createAlertNotifier } from "../src/alerts/notifiers.js";
import { createCloudReporter } from "../src/cloud/reporter.js";
import { GuardEvents } from "../src/events.js";
import { LoopDetector } from "../src/loops/detector.js";

describe("cloud event reporter", () => {
	it("queues sanitized events synchronously and batches them to the ingest API", async () => {
		const events = new GuardEvents();
		const requests: RequestInit[] = [];
		const fetcher: typeof fetch = async (_input, init) => {
			requests.push(init ?? {});
			return new Response(null, { status: 202 });
		};
		const reporter = createCloudReporter({
			apiKey: "ag_live_test",
			endpoint: "https://api.example.test",
			batchSize: 10,
			fetch: fetcher,
		});
		reporter.attach(events);
		events.emit("settle", {
			actualMicroUsd: 1_250,
			context: { agentId: "writer", runId: "run-1", customerId: "acct-1" },
			prompt: "private prompt text",
		});
		expect(reporter.queuedCount).toBe(1);
		expect(requests).toHaveLength(0);
		await reporter.flush();
		expect(requests).toHaveLength(1);
		const request = requests[0];
		expect(request?.headers).toMatchObject({
			authorization: "Bearer ag_live_test",
		});
		const body = JSON.parse(String(request?.body)) as Array<
			Record<string, unknown>
		>;
		expect(body[0]).toMatchObject({
			type: "settle",
			costMicroUsd: 1_250,
			agentId: "writer",
			runId: "run-1",
			customerId: "acct-1",
		});
		expect(JSON.stringify(body)).not.toContain("private prompt text");
		await reporter.close();
	});

	it("keeps a failed batch queued for a later retry and bounds memory", async () => {
		const statuses = [503, 202];
		let calls = 0;
		const fetcher: typeof fetch = async () =>
			new Response(null, { status: statuses[calls++] ?? 200 });
		const reporter = createCloudReporter({
			apiKey: "test",
			maxQueueSize: 2,
			fetch: fetcher,
		});
		reporter.report({ type: "warn", at: 1, data: { requestedMicroUsd: 1 } });
		reporter.report({ type: "block", at: 2, data: {} });
		reporter.report({ type: "error", at: 3, data: {} });
		expect(reporter.queuedCount).toBe(2);
		expect(reporter.droppedEvents).toBe(1);
		await reporter.flush();
		expect(reporter.queuedCount).toBe(2);
		await reporter.flush();
		expect(reporter.queuedCount).toBe(0);
		expect(calls).toBe(2);
		await reporter.close();
	});

	it("publishes loop detector stops through the shared event bus", () => {
		const events = new GuardEvents();
		const listener = vi.fn();
		events.on("loop", listener);
		const detector = new LoopDetector(
			{
				maxCalls: 1,
				events,
				context: { agentId: "worker", runId: "loop-run" },
			},
			100,
		);
		const input = { model: "test-model", now: 101 };
		detector.beforeCall(input);
		expect(() => detector.beforeCall(input)).toThrow("Maximum calls");
		expect(listener).toHaveBeenCalledOnce();
		expect(listener.mock.calls[0]?.[0].data).toMatchObject({
			context: { agentId: "worker", runId: "loop-run" },
		});
	});
});

describe("debounced alert notifiers", () => {
	it("debounces event bursts and sends concise Slack alerts", async () => {
		const events = new GuardEvents();
		const requests: RequestInit[] = [];
		const fetcher: typeof fetch = async (_input, init) => {
			requests.push(init ?? {});
			return new Response("ok", { status: 200 });
		};
		const notifier = createAlertNotifier(events, {
			targets: [
				{
					type: "slack",
					webhookUrl: "https://hooks.slack.com/services/test",
					debounceMs: 30_000,
				},
			],
			fetch: fetcher,
		});
		events.emit("block", { requested: 25_000, prompt: "do not send" });
		events.emit("block", { requested: 30_000, prompt: "do not send" });
		expect(requests).toHaveLength(0);
		await notifier.flush();
		expect(requests).toHaveLength(1);
		const payload = JSON.parse(String(requests[0]?.body)) as {
			text: string;
		};
		expect(payload.text).toContain("AgentGuard block");
		expect(payload.text).not.toContain("do not send");
		await notifier.close();
	});

	it("supports Resend email and generic JSON webhooks without propagating failures", async () => {
		const events = new GuardEvents();
		const statuses = [202, 500];
		let calls = 0;
		const fetcher: typeof fetch = async () =>
			new Response(null, { status: statuses[calls++] ?? 200 });
		const onError = vi.fn();
		const notifier = createAlertNotifier(events, {
			targets: [
				{
					type: "email",
					apiKey: "re_test",
					from: "alerts@example.test",
					to: "owner@example.test",
					debounceMs: 10,
				},
				{
					type: "webhook",
					url: "https://receiver.example.test/events",
					debounceMs: 10,
				},
			],
			fetch: fetcher,
			onError,
		});
		events.emit("warn", { requestedMicroUsd: 10 });
		await notifier.flush();
		expect(calls).toBe(2);
		expect(onError).toHaveBeenCalledOnce();
		await notifier.close();
	});

	it("rejects insecure outbound notifier URLs", () => {
		const events = new GuardEvents();
		expect(() =>
			createAlertNotifier(events, {
				targets: [{ type: "webhook", url: "http://127.0.0.1/private" }],
			}),
		).toThrow("must use HTTPS");
	});
});
