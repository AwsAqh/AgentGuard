import { createHmac, timingSafeEqual } from "node:crypto";

export type PlanId = "pro" | "team";
export type SubscriptionStatus =
	| "active"
	| "trialing"
	| "past_due"
	| "paused"
	| "canceled"
	| "pending";

export interface CheckoutRequest {
	tenantId: string;
	planId: PlanId;
	priceId: string;
}

export interface CheckoutSession {
	provider: string;
	transactionId: string;
	checkoutUrl: string;
}

export interface SubscriptionEvent {
	eventId: string;
	eventType:
		| "subscription.created"
		| "subscription.updated"
		| "subscription.canceled";
	provider: string;
	providerSubscriptionId: string;
	tenantId: string;
	planId: PlanId;
	status: SubscriptionStatus;
	currentPeriodEndsAt?: string;
}

export interface BillingProvider {
	createCheckoutSession(request: CheckoutRequest): Promise<CheckoutSession>;
	parseWebhook(
		rawBody: Uint8Array,
		signature: string | undefined,
	): SubscriptionEvent | undefined;
}

export interface BillingSubscription {
	provider: string;
	providerSubscriptionId: string;
	tenantId: string;
	planId: PlanId;
	status: SubscriptionStatus;
	currentPeriodEndsAt?: string;
	updatedAt: string;
}

export interface BillingRepository {
	applySubscriptionEvent(event: SubscriptionEvent): Promise<boolean>;
	getSubscription(tenantId: string): Promise<BillingSubscription | undefined>;
}

export class BillingSignatureError extends Error {
	constructor() {
		super("Billing webhook signature is invalid or expired.");
		this.name = "BillingSignatureError";
	}
}

export interface PaddleBillingProviderOptions {
	apiKey: string;
	webhookSecret: string;
	environment: "sandbox" | "live";
	fetch?: typeof fetch;
	now?: () => number;
	signatureToleranceMs?: number;
}

type JsonObject = Record<string, unknown>;

function object(value: unknown): JsonObject {
	return typeof value === "object" && value !== null
		? (value as JsonObject)
		: {};
}

function string(value: unknown): string | undefined {
	return typeof value === "string" && value.length > 0 ? value : undefined;
}

function planId(value: unknown): PlanId | undefined {
	return value === "pro" || value === "team" ? value : undefined;
}

function subscriptionStatus(value: unknown): SubscriptionStatus | undefined {
	return value === "active" ||
		value === "trialing" ||
		value === "past_due" ||
		value === "paused" ||
		value === "canceled"
		? value
		: undefined;
}

function checkoutUrl(value: unknown): string {
	if (typeof value !== "string")
		throw new Error(
			"Paddle did not return a checkout URL; configure a default payment link and approved checkout domain.",
		);
	const url = new URL(value);
	if (url.protocol !== "https:")
		throw new Error("Paddle checkout URL must use HTTPS.");
	return url.toString();
}

/** Paddle Billing implementation; credentials and product price IDs stay on the server. */
export class PaddleBillingProvider implements BillingProvider {
	private readonly fetcher: typeof fetch;
	private readonly baseUrl: string;
	private readonly now: () => number;
	private readonly toleranceMs: number;

	constructor(private readonly options: PaddleBillingProviderOptions) {
		if (!options.apiKey.trim())
			throw new TypeError("Paddle API key is required");
		if (!options.webhookSecret.trim())
			throw new TypeError("Paddle webhook secret is required");
		this.fetcher = options.fetch ?? globalThis.fetch;
		this.baseUrl =
			options.environment === "sandbox"
				? "https://sandbox-api.paddle.com"
				: "https://api.paddle.com";
		this.now = options.now ?? Date.now;
		this.toleranceMs = options.signatureToleranceMs ?? 5_000;
		if (!Number.isSafeInteger(this.toleranceMs) || this.toleranceMs < 1)
			throw new TypeError("signatureToleranceMs must be a positive integer");
	}

	async createCheckoutSession(
		request: CheckoutRequest,
	): Promise<CheckoutSession> {
		if (!request.tenantId || !request.priceId)
			throw new TypeError("tenantId and priceId are required");
		const response = await this.fetcher(`${this.baseUrl}/transactions`, {
			method: "POST",
			headers: {
				authorization: `Bearer ${this.options.apiKey}`,
				"content-type": "application/json",
				"paddle-version": "1",
			},
			body: JSON.stringify({
				items: [{ price_id: request.priceId, quantity: 1 }],
				custom_data: {
					tenant_id: request.tenantId,
					plan_id: request.planId,
				},
			}),
			signal: AbortSignal.timeout(10_000),
		});
		if (!response.ok)
			throw new Error(`Paddle checkout request failed (${response.status}).`);
		const payload = object(await response.json());
		const data = object(payload.data);
		const id = string(data.id);
		if (!id) throw new Error("Paddle did not return a transaction ID.");
		return {
			provider: "paddle",
			transactionId: id,
			checkoutUrl: checkoutUrl(object(data.checkout).url),
		};
	}

	parseWebhook(
		rawBody: Uint8Array,
		signature: string | undefined,
	): SubscriptionEvent | undefined {
		this.verifySignature(rawBody, signature);
		let payload: unknown;
		try {
			payload = JSON.parse(new TextDecoder().decode(rawBody));
		} catch {
			throw new TypeError("Billing webhook body is not valid JSON.");
		}
		const root = object(payload);
		const type = string(root.event_type);
		if (
			type !== "subscription.created" &&
			type !== "subscription.updated" &&
			type !== "subscription.canceled"
		)
			return undefined;
		const data = object(root.data);
		const customData = object(data.custom_data);
		const tenantId = string(customData.tenant_id);
		const selectedPlan = planId(customData.plan_id);
		const eventId = string(root.event_id);
		const providerSubscriptionId = string(data.id);
		const status =
			type === "subscription.canceled"
				? "canceled"
				: subscriptionStatus(data.status);
		if (
			!eventId ||
			!providerSubscriptionId ||
			!tenantId ||
			!selectedPlan ||
			!status
		)
			throw new TypeError(
				"Billing webhook is missing required subscription data.",
			);
		const periodEnd = string(object(data.current_billing_period).ends_at);
		return {
			eventId,
			eventType: type,
			provider: "paddle",
			providerSubscriptionId,
			tenantId,
			planId: selectedPlan,
			status,
			...(periodEnd ? { currentPeriodEndsAt: periodEnd } : {}),
		};
	}

	private verifySignature(
		rawBody: Uint8Array,
		header: string | undefined,
	): void {
		if (!header) throw new BillingSignatureError();
		let timestamp = "";
		const signatures: string[] = [];
		for (const part of header.split(";")) {
			const [key, value] = part.trim().split("=", 2);
			if (key === "ts" && value) timestamp = value;
			if (key === "h1" && value) signatures.push(value);
		}
		const timestampMs = Number(timestamp) * 1_000;
		if (
			!Number.isSafeInteger(timestampMs) ||
			Math.abs(this.now() - timestampMs) > this.toleranceMs ||
			!signatures.length
		)
			throw new BillingSignatureError();
		const expected = createHmac("sha256", this.options.webhookSecret)
			.update(`${timestamp}:`)
			.update(rawBody)
			.digest();
		const valid = signatures.some((signature) => {
			if (!/^[a-f\d]{64}$/i.test(signature)) return false;
			const actual = Buffer.from(signature, "hex");
			return (
				actual.length === expected.length && timingSafeEqual(actual, expected)
			);
		});
		if (!valid) throw new BillingSignatureError();
	}
}
