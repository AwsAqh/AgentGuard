import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
	BillingSignatureError,
	PaddleBillingProvider,
} from "../src/billing/provider.js";

const secret = "webhook-secret";

function signed(body: string, timestamp: number): string {
	const signature = createHmac("sha256", secret)
		.update(`${timestamp}:`)
		.update(body)
		.digest("hex");
	return `ts=${timestamp};h1=${signature}`;
}

describe("Paddle billing adapter", () => {
	it("creates a sandbox transaction with server-owned plan metadata", async () => {
		let requestUrl = "";
		let request: RequestInit | undefined;
		const fetcher: typeof fetch = async (input, init) => {
			requestUrl = String(input);
			request = init;
			return Response.json({
				data: {
					id: "txn_test_123",
					checkout: { url: "https://checkout.paddle.com/test" },
				},
			});
		};
		const provider = new PaddleBillingProvider({
			apiKey: "sandbox-secret",
			webhookSecret: secret,
			environment: "sandbox",
			fetch: fetcher,
		});
		const session = await provider.createCheckoutSession({
			tenantId: "tenant-123",
			planId: "pro",
			priceId: "pri_test_123",
		});
		expect(requestUrl).toBe("https://sandbox-api.paddle.com/transactions");
		expect(new Headers(request?.headers).get("paddle-version")).toBe("1");
		expect(JSON.parse(String(request?.body))).toEqual({
			items: [{ price_id: "pri_test_123", quantity: 1 }],
			custom_data: { tenant_id: "tenant-123", plan_id: "pro" },
		});
		expect(session).toEqual({
			provider: "paddle",
			transactionId: "txn_test_123",
			checkoutUrl: "https://checkout.paddle.com/test",
		});
	});

	it("verifies raw webhook signatures and maps subscription state", () => {
		const now = 1_800_000_000_000;
		const provider = new PaddleBillingProvider({
			apiKey: "sandbox-secret",
			webhookSecret: secret,
			environment: "sandbox",
			now: () => now,
		});
		const body = JSON.stringify({
			event_id: "evt_test_123",
			event_type: "subscription.updated",
			data: {
				id: "sub_test_123",
				status: "active",
				custom_data: { tenant_id: "tenant-123", plan_id: "team" },
				current_billing_period: { ends_at: "2027-01-01T00:00:00.000Z" },
			},
		});
		const timestamp = now / 1_000;
		expect(
			provider.parseWebhook(Buffer.from(body), signed(body, timestamp)),
		).toEqual({
			eventId: "evt_test_123",
			eventType: "subscription.updated",
			provider: "paddle",
			providerSubscriptionId: "sub_test_123",
			tenantId: "tenant-123",
			planId: "team",
			status: "active",
			currentPeriodEndsAt: "2027-01-01T00:00:00.000Z",
		});
		expect(() =>
			provider.parseWebhook(Buffer.from(body), "ts=1;h1=invalid"),
		).toThrow(BillingSignatureError);
	});

	it("rejects stale signatures and ignores verified unrelated events", () => {
		const now = 1_800_000_000_000;
		const provider = new PaddleBillingProvider({
			apiKey: "sandbox-secret",
			webhookSecret: secret,
			environment: "sandbox",
			now: () => now,
		});
		const body = JSON.stringify({
			event_id: "evt_other",
			event_type: "customer.created",
		});
		expect(
			provider.parseWebhook(Buffer.from(body), signed(body, now / 1_000)),
		).toBeUndefined();
		expect(() =>
			provider.parseWebhook(Buffer.from(body), signed(body, now / 1_000 - 10)),
		).toThrow(BillingSignatureError);
	});

	it("rejects checkout links that are not HTTPS", async () => {
		const fetch = vi.fn(async () =>
			Response.json({
				data: { id: "txn_test", checkout: { url: "http://unsafe.test" } },
			}),
		);
		const provider = new PaddleBillingProvider({
			apiKey: "sandbox-secret",
			webhookSecret: secret,
			environment: "sandbox",
			fetch,
		});
		await expect(
			provider.createCheckoutSession({
				tenantId: "tenant",
				planId: "pro",
				priceId: "pri",
			}),
		).rejects.toThrow("must use HTTPS");
	});
});
