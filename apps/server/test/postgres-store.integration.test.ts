import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import {
	type BudgetCheck,
	PostgresStore,
	type ReserveRequest,
	usdToMicroUsd,
} from "@awsaqh/agentguard-core";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import type { SubscriptionEvent } from "../src/billing/provider.js";
import { DrizzleBillingRepository } from "../src/billing/repository.js";
import { issueApiKey } from "../src/keys.js";
import { DrizzleEventRepository } from "../src/repository.js";
import * as schema from "../src/schema.js";

const connectionString = process.env.AGENTGUARD_TEST_DATABASE_URL;
const suite = connectionString ? describe : describe.skip;

suite("PostgresStore integration", () => {
	const pool = new Pool({ connectionString });
	const store = new PostgresStore(pool);
	const runId = `stage5-${randomUUID()}`;
	const scopeKey = `budget:integration:${runId}`;
	const secondScopeKey = `budget:integration:${runId}:second`;
	let ids: string[] = [];
	beforeAll(async () => {
		const sql = await readFile(
			new URL("../migrations/0001_init.sql", import.meta.url),
			"utf8",
		);
		await pool.query(sql);
		const loopEventMigration = await readFile(
			new URL("../migrations/0002_loop_event.sql", import.meta.url),
			"utf8",
		);
		await pool.query(loopEventMigration);
		const billingMigration = await readFile(
			new URL("../migrations/0003_billing.sql", import.meta.url),
			"utf8",
		);
		await pool.query(billingMigration);
	});
	afterAll(async () => {
		if (ids.length)
			await pool.query(
				"DELETE FROM agentguard_reservations WHERE reservation_id = ANY($1::text[])",
				[ids],
			);
		await pool.query(
			"DELETE FROM agentguard_spend_entries WHERE scope_key = $1",
			[scopeKey],
		);
		await pool.end();
	});

	it("serializes concurrent multi-worker reservations and settles atomically", async () => {
		const now = Date.now();
		const check: BudgetCheck = {
			key: scopeKey,
			scope: "integration",
			limitMicroUsd: usdToMicroUsd(5),
			onExceed: "block",
			warnAt: 0.8,
			window: { type: "perRun" },
			at: now,
		};
		const requests: ReserveRequest[] = Array.from(
			{ length: 20 },
			(_, index) => ({
				id: `${runId}-${index}`,
				amountMicroUsd: usdToMicroUsd(1),
				checks: [check],
				ttlMs: 60_000,
				now,
			}),
		);
		ids = requests.map(({ id }) => id);
		const results = await Promise.all(
			requests.map((request) => store.reserve(request)),
		);
		const admitted = results.filter((result) => result.allowed);
		expect(admitted).toHaveLength(5);
		const firstAdmitted = admitted[0];
		if (!firstAdmitted)
			throw new Error("Expected at least one admitted reservation");
		await store.settle(
			firstAdmitted.reservationId,
			usdToMicroUsd(1.5),
			now + 1,
		);
		const snapshot = await store.getSpend(scopeKey, now + 2);
		expect(snapshot.spentMicroUsd).toBe(usdToMicroUsd(1.5));
		expect(snapshot.reservedMicroUsd).toBe(usdToMicroUsd(4));
	});

	it("does not leave a partial hold when a later scope blocks", async () => {
		const now = Date.now();
		const openScope: BudgetCheck = {
			key: scopeKey,
			scope: "global",
			limitMicroUsd: usdToMicroUsd(5),
			onExceed: "block",
			warnAt: 0.8,
			window: { type: "perRun" },
			at: now,
		};
		const fullScope: BudgetCheck = {
			...openScope,
			key: secondScopeKey,
			scope: "customer",
			limitMicroUsd: usdToMicroUsd(0.5),
		};
		const seedId = `${runId}-seed`;
		ids.push(seedId);
		await store.reserve({
			id: seedId,
			amountMicroUsd: usdToMicroUsd(0.5),
			checks: [fullScope],
			ttlMs: 60_000,
			now,
		});
		const denied = await store.reserve({
			id: `${runId}-atomic`,
			amountMicroUsd: usdToMicroUsd(1),
			checks: [openScope, fullScope],
			ttlMs: 60_000,
			now,
		});
		expect(denied.allowed).toBe(false);
		expect((await store.getSpend(scopeKey, now)).reservedMicroUsd).toBe(
			usdToMicroUsd(4),
		);
	});

	it("authenticates hashed keys and performs idempotent paginated SQL event queries", async () => {
		const tenantId = randomUUID();
		const repository = new DrizzleEventRepository(drizzle(pool, { schema }));
		const apiKey = await issueApiKey(repository, tenantId, "integration");
		const keyHash = createHash("sha256").update(apiKey).digest("hex");
		const app = createApp({
			repository,
			rateLimit: { maxRequests: 5, windowMs: 60_000 },
		});
		const server = app.listen(0);
		await once(server, "listening");
		const { port } = server.address() as AddressInfo;
		const call = (path: string, init: RequestInit = {}) =>
			fetch(`http://127.0.0.1:${port}${path}`, {
				...init,
				headers: {
					authorization: `Bearer ${apiKey}`,
					...(init.body ? { "content-type": "application/json" } : {}),
					...init.headers,
				},
			});
		try {
			expect(await repository.authenticateKey(keyHash)).toBe(tenantId);
			const batch = [
				{
					eventId: `${runId}-api-1`,
					type: "settle",
					occurredAt: new Date().toISOString(),
					costMicroUsd: 9,
				},
				{
					eventId: `${runId}-api-2`,
					type: "block",
					occurredAt: new Date().toISOString(),
					costMicroUsd: 0,
				},
			];
			const first = await call("/v1/events", {
				method: "POST",
				body: JSON.stringify(batch),
			});
			expect(first.status).toBe(202);
			expect(await first.json()).toEqual({ accepted: 2, duplicates: 0 });
			const retry = await call("/v1/events", {
				method: "POST",
				body: JSON.stringify(batch),
			});
			expect(await retry.json()).toEqual({ accepted: 0, duplicates: 2 });
			const page1 = await call("/v1/events?limit=1");
			const data1 = (await page1.json()) as {
				events: Array<{ eventId: string }>;
				nextCursor: string;
			};
			expect(data1.events).toHaveLength(1);
			const page2 = await call(
				`/v1/events?limit=1&cursor=${encodeURIComponent(data1.nextCursor)}`,
			);
			const data2 = (await page2.json()) as {
				events: Array<{ eventId: string }>;
				nextCursor: string | null;
			};
			expect(data2.events).toHaveLength(1);
			expect(data2.events[0]?.eventId).not.toBe(data1.events[0]?.eventId);
			expect(data2.nextCursor).toBeNull();
			expect((await call("/v1/events?limit=1%20OR%201%3D1")).status).toBe(400);
			expect((await call("/v1/events?limit=1")).status).toBe(429);
		} finally {
			await new Promise<void>((resolve) => server.close(() => resolve()));
			await pool.query("DELETE FROM events WHERE tenant_id = $1", [tenantId]);
			await pool.query("DELETE FROM api_rate_limits WHERE key_hash = $1", [
				keyHash,
			]);
			await pool.query("DELETE FROM api_keys WHERE tenant_id = $1", [tenantId]);
		}
	});

	it("persists billing subscriptions and applies webhook event IDs once", async () => {
		const tenantId = randomUUID();
		const providerSubscriptionId = `sub_${randomUUID()}`;
		const event: SubscriptionEvent = {
			eventId: `evt_${randomUUID()}`,
			eventType: "subscription.created",
			provider: "paddle",
			providerSubscriptionId,
			tenantId,
			planId: "pro",
			status: "active",
			currentPeriodEndsAt: "2027-01-01T00:00:00.000Z",
		};
		const repository = new DrizzleBillingRepository(drizzle(pool, { schema }));
		try {
			expect(await repository.applySubscriptionEvent(event)).toBe(true);
			expect(await repository.applySubscriptionEvent(event)).toBe(false);
			expect(await repository.getSubscription(tenantId)).toMatchObject({
				provider: "paddle",
				providerSubscriptionId,
				planId: "pro",
				status: "active",
				currentPeriodEndsAt: event.currentPeriodEndsAt,
			});
		} finally {
			await pool.query(
				"DELETE FROM billing_subscriptions WHERE tenant_id = $1",
				[tenantId],
			);
			await pool.query("DELETE FROM billing_webhook_events WHERE id = $1", [
				event.eventId,
			]);
		}
	});
});
