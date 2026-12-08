import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { type BillingOptions, createApp } from "../src/app.js";
import type {
	BillingProvider,
	BillingRepository,
	BillingSubscription,
	SubscriptionEvent,
} from "../src/billing/provider.js";
import { BillingSignatureError } from "../src/billing/provider.js";
import type {
	EventCursor,
	EventRecord,
	EventRepository,
	IngestEvent,
} from "../src/events.js";
import { hashApiKey, issueApiKey } from "../src/keys.js";

class MemoryRepository implements EventRepository {
	readonly keyHashes = new Map<string, string>();
	readonly rows: Array<EventRecord & { tenantId: string }> = [];
	private readonly limits = new Map<string, { start: number; count: number }>();
	private id = 0;

	async authenticateKey(hash: string): Promise<string | undefined> {
		return this.keyHashes.get(hash);
	}
	async issueKey(tenantId: string, hash: string): Promise<void> {
		this.keyHashes.set(hash, tenantId);
	}
	async consumeRateLimit(
		hash: string,
		now: number,
		maximum: number,
		windowMs: number,
	): Promise<boolean> {
		const start = now - (now % windowMs);
		const current = this.limits.get(hash);
		const bucket =
			!current || current.start !== start ? { start, count: 0 } : current;
		bucket.count++;
		this.limits.set(hash, bucket);
		return bucket.count <= maximum;
	}
	async insertEvents(tenantId: string, items: IngestEvent[]): Promise<number> {
		let accepted = 0;
		for (const item of items) {
			if (
				this.rows.some(
					(row) => row.eventId === item.eventId && row.tenantId === tenantId,
				)
			)
				continue;
			this.rows.push({
				...item,
				tenantId,
				id: String(++this.id),
				receivedAt: new Date(Date.now() + this.id).toISOString(),
			});
			accepted++;
		}
		return accepted;
	}
	async listEvents(
		_tenantId: string,
		limit: number,
		cursor?: EventCursor,
	): Promise<EventRecord[]> {
		return [...this.rows]
			.filter((row) => row.tenantId === _tenantId)
			.sort((a, b) => Number(b.id) - Number(a.id))
			.filter((row) => !cursor || Number(row.id) < Number(cursor.id))
			.map(({ tenantId: _id, ...row }) => row)
			.slice(0, limit);
	}
}

const servers: Array<ReturnType<ReturnType<typeof createApp>["listen"]>> = [];
afterEach(async () => {
	for (const server of servers.splice(0))
		await new Promise<void>((resolve) => server.close(() => resolve()));
});

async function start(maxRequests = 20, billing?: BillingOptions) {
	const repository = new MemoryRepository();
	const tenantId = "tenant-a";
	const key = await issueApiKey(repository, tenantId, "test");
	const app = createApp({
		repository,
		rateLimit: { maxRequests, windowMs: 60_000 },
		...(billing ? { billing } : {}),
	});
	const server = app.listen(0);
	servers.push(server);
	await once(server, "listening");
	const { port } = server.address() as AddressInfo;
	const request = (path: string, init: RequestInit = {}) => {
		const headers = new Headers(init.headers);
		if (!headers.has("authorization"))
			headers.set("authorization", `Bearer ${key}`);
		if (init.body && !headers.has("content-type"))
			headers.set("content-type", "application/json");
		return fetch(`http://127.0.0.1:${port}${path}`, { ...init, headers });
	};
	return { repository, key, request, tenantId };
}

class MemoryBillingRepository implements BillingRepository {
	readonly events = new Set<string>();
	private readonly rows = new Map<string, BillingSubscription>();
	async applySubscriptionEvent(event: SubscriptionEvent): Promise<boolean> {
		if (this.events.has(event.eventId)) return false;
		this.events.add(event.eventId);
		this.rows.set(event.tenantId, {
			...event,
			updatedAt: new Date().toISOString(),
		});
		return true;
	}
	async getSubscription(tenantId: string) {
		return this.rows.get(tenantId);
	}
}

function event(eventId: string): IngestEvent {
	return {
		eventId,
		type: "settle",
		occurredAt: new Date().toISOString(),
		costMicroUsd: 42,
		model: "test-model",
	};
}

describe("hosted ingest API", () => {
	it("keeps billing unavailable when no provider is configured", async () => {
		const { request } = await start();
		expect((await request("/v1/billing/plans")).status).toBe(503);
		expect((await request("/v1/billing/subscription")).status).toBe(503);
	});

	it("checks out through the configured billing provider and applies idempotent webhooks", async () => {
		const billingRepository = new MemoryBillingRepository();
		let checkoutTenant = "";
		const subscriptionEvent: SubscriptionEvent = {
			eventId: "evt-subscription-1",
			eventType: "subscription.created",
			provider: "test-mor",
			providerSubscriptionId: "sub-1",
			tenantId: "tenant-a",
			planId: "pro",
			status: "active",
		};
		const provider: BillingProvider = {
			async createCheckoutSession({ tenantId }) {
				checkoutTenant = tenantId;
				return {
					provider: "test-mor",
					transactionId: "txn-1",
					checkoutUrl: "https://checkout.example.test/session",
				};
			},
			parseWebhook(rawBody, signature) {
				if (!rawBody.byteLength || signature !== "valid")
					throw new BillingSignatureError();
				return subscriptionEvent;
			},
		};
		const billing: BillingOptions = {
			provider,
			repository: billingRepository,
			plans: { pro: { name: "Pro", priceId: "pri-pro" } },
		};
		const { request, tenantId } = await start(20, billing);
		const checkout = await request("/v1/billing/checkout", {
			method: "POST",
			body: JSON.stringify({ planId: "pro" }),
		});
		expect(checkout.status).toBe(201);
		expect(checkoutTenant).toBe(tenantId);
		expect(await checkout.json()).toEqual({
			checkoutUrl: "https://checkout.example.test/session",
		});
		const webhook = () =>
			request("/webhooks/paddle", {
				method: "POST",
				headers: { "paddle-signature": "valid" },
				body: JSON.stringify({ event: "subscription.created" }),
			});
		expect((await webhook()).status).toBe(200);
		expect(await (await webhook()).json()).toMatchObject({ duplicate: true });
		const response = await request("/v1/billing/subscription");
		expect(await response.json()).toMatchObject({
			subscription: { planId: "pro", status: "active" },
		});
	});

	it("stores only API-key hashes and ingests batches idempotently", async () => {
		const { repository, key, request } = await start();
		expect(repository.keyHashes.has(hashApiKey(key))).toBe(true);
		expect([...repository.keyHashes.keys()]).not.toContain(key);
		const body = JSON.stringify([event("evt-1")]);
		const first = await request("/v1/events", { method: "POST", body });
		expect(first.status).toBe(202);
		expect(await first.json()).toEqual({ accepted: 1, duplicates: 0 });
		const retry = await request("/v1/events", { method: "POST", body });
		expect(await retry.json()).toEqual({ accepted: 0, duplicates: 1 });
		expect(repository.rows).toHaveLength(1);
	});

	it("accepts and returns loop-stop events", async () => {
		const { request } = await start();
		const response = await request("/v1/events", {
			method: "POST",
			body: JSON.stringify([{ ...event("loop-event"), type: "loop" }]),
		});
		expect(response.status).toBe(202);
		const page = (await (await request("/v1/events")).json()) as {
			events: Array<{ type: string }>;
		};
		expect(page.events[0]?.type).toBe("loop");
	});

	it("rejects missing auth and prompt-like unrecognized fields", async () => {
		const { request, key } = await start();
		const unauthenticated = await request("/v1/events", {
			headers: { authorization: "Bearer invalid" },
		});
		expect(unauthenticated.status).toBe(401);
		const result = await request("/v1/events", {
			method: "POST",
			body: JSON.stringify([
				{ ...event("evt-secret"), prompt: "must not be accepted" },
			]),
		});
		expect(result.status).toBe(400);
		expect(key).toMatch(/^ag_live_/);
	});

	it("returns stable keyset pages and enforces a per-key rate limit", async () => {
		const { request } = await start(10);
		await request("/v1/events", {
			method: "POST",
			body: JSON.stringify([event("page-1"), event("page-2")]),
		});
		const first = await request("/v1/events?limit=1");
		const firstPage = (await first.json()) as {
			events: EventRecord[];
			nextCursor: string | null;
		};
		expect(firstPage.events).toHaveLength(1);
		expect(firstPage.nextCursor).toBeTruthy();
		const second = await request(
			`/v1/events?limit=1&cursor=${encodeURIComponent(firstPage.nextCursor as string)}`,
		);
		const secondPage = (await second.json()) as {
			events: EventRecord[];
			nextCursor: string | null;
		};
		expect(secondPage.events).toHaveLength(1);
		expect(secondPage.events[0]?.eventId).not.toBe(
			firstPage.events[0]?.eventId,
		);
		expect(secondPage.nextCursor).toBeNull();

		const limited = await start(1);
		await limited.request("/v1/events?limit=1");
		expect((await limited.request("/v1/events?limit=1")).status).toBe(429);
	});
});
