import express, {
	type NextFunction,
	type Request,
	type Response,
} from "express";
import { z } from "zod";
import {
	type BillingProvider,
	type BillingRepository,
	BillingSignatureError,
	type PlanId,
	type SubscriptionEvent,
} from "./billing/provider.js";
import {
	EventBatchSchema,
	type EventCursor,
	type EventRepository,
} from "./events.js";
import { hashApiKey } from "./keys.js";

export interface BillingOptions {
	provider: BillingProvider;
	repository: BillingRepository;
	plans: Partial<Record<PlanId, { name: string; priceId: string }>>;
}

export interface ServerOptions {
	repository: EventRepository;
	rateLimit?: { maxRequests: number; windowMs: number };
	billing?: BillingOptions;
}

interface AuthenticatedRequest extends Request {
	guardTenantId?: string;
	rawBody?: Buffer;
}

const QuerySchema = z.object({
	limit: z.coerce.number().int().min(1).max(100).default(50),
	cursor: z.string().max(512).optional(),
});
const CursorSchema = z
	.object({
		id: z
			.string()
			.regex(/^\d{1,19}$/)
			.refine((value) => BigInt(value) <= 9_223_372_036_854_775_807n),
	})
	.strict();

function encodeCursor(cursor: EventCursor): string {
	return Buffer.from(JSON.stringify(cursor)).toString("base64url");
}

function decodeCursor(raw: string | undefined): EventCursor | undefined {
	if (!raw) return undefined;
	try {
		const parsed = CursorSchema.safeParse(
			JSON.parse(Buffer.from(raw, "base64url").toString("utf8")),
		);
		return parsed.success ? parsed.data : undefined;
	} catch {
		return undefined;
	}
}

export function createApp(options: ServerOptions) {
	const app = express();
	const maxRequests = options.rateLimit?.maxRequests ?? 600;
	const windowMs = options.rateLimit?.windowMs ?? 60_000;
	if (
		!Number.isSafeInteger(maxRequests) ||
		maxRequests < 1 ||
		maxRequests >= 2_147_483_647 ||
		!Number.isSafeInteger(windowMs) ||
		windowMs < 1
	)
		throw new TypeError("Rate limit settings must be positive integers");
	app.disable("x-powered-by");
	app.use(
		express.json({
			limit: "256kb",
			strict: true,
			verify: (req, _res, buffer) => {
				(req as AuthenticatedRequest).rawBody = Buffer.from(buffer);
			},
		}),
	);
	app.get("/healthz", (_req, res) => res.json({ ok: true }));

	app.post(
		"/webhooks/paddle",
		async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
			if (!options.billing)
				return res.status(503).json({ error: "billing_unavailable" });
			if (!req.rawBody)
				return res.status(400).json({ error: "invalid_webhook_body" });
			let event: SubscriptionEvent | undefined;
			try {
				event = options.billing.provider.parseWebhook(
					req.rawBody,
					req.header("paddle-signature"),
				);
			} catch (error) {
				return res
					.status(error instanceof BillingSignatureError ? 401 : 400)
					.json({ error: "invalid_billing_webhook" });
			}
			if (!event)
				return res.status(200).json({ received: true, ignored: true });
			try {
				const applied =
					await options.billing.repository.applySubscriptionEvent(event);
				return res.status(200).json({ received: true, duplicate: !applied });
			} catch (error) {
				return next(error);
			}
		},
	);

	app.use(
		"/v1",
		async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
			try {
				const authorization = req.header("authorization");
				const match = authorization?.match(
					/^Bearer (ag_live_[A-Za-z0-9_-]{40,})$/,
				);
				const apiKey = match?.[1];
				if (!apiKey) return res.status(401).json({ error: "unauthorized" });
				const keyHash = hashApiKey(apiKey);
				const tenantId = await options.repository.authenticateKey(keyHash);
				if (!tenantId) return res.status(401).json({ error: "unauthorized" });
				req.guardTenantId = tenantId;
				const allowed = await options.repository.consumeRateLimit(
					keyHash,
					Date.now(),
					maxRequests,
					windowMs,
				);
				if (!allowed) return res.status(429).json({ error: "rate_limited" });
				next();
			} catch (error) {
				next(error);
			}
		},
	);

	app.get("/v1/billing/plans", (_req: AuthenticatedRequest, res: Response) => {
		if (!options.billing)
			return res.status(503).json({ error: "billing_unavailable" });
		const plans = Object.entries(options.billing.plans).flatMap(([id, plan]) =>
			plan ? [{ id, name: plan.name }] : [],
		);
		return res.json({ plans });
	});

	app.get(
		"/v1/billing/subscription",
		async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
			if (!options.billing)
				return res.status(503).json({ error: "billing_unavailable" });
			try {
				const subscription = await options.billing.repository.getSubscription(
					req.guardTenantId as string,
				);
				if (!subscription) return res.json({ subscription: null });
				return res.json({
					subscription: {
						planId: subscription.planId,
						status: subscription.status,
						currentPeriodEndsAt: subscription.currentPeriodEndsAt ?? null,
					},
				});
			} catch (error) {
				return next(error);
			}
		},
	);

	app.post(
		"/v1/billing/checkout",
		async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
			if (!options.billing)
				return res.status(503).json({ error: "billing_unavailable" });
			const parsed = z
				.object({ planId: z.enum(["pro", "team"]) })
				.strict()
				.safeParse(req.body);
			if (!parsed.success)
				return res.status(400).json({ error: "invalid_checkout_request" });
			const plan = options.billing.plans[parsed.data.planId];
			if (!plan) return res.status(404).json({ error: "plan_unavailable" });
			try {
				const session = await options.billing.provider.createCheckoutSession({
					tenantId: req.guardTenantId as string,
					planId: parsed.data.planId,
					priceId: plan.priceId,
				});
				return res.status(201).json({ checkoutUrl: session.checkoutUrl });
			} catch (error) {
				return next(error);
			}
		},
	);

	app.post(
		"/v1/events",
		async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
			try {
				const parsed = EventBatchSchema.safeParse(req.body);
				if (!parsed.success)
					return res.status(400).json({
						error: "invalid_events",
						details: parsed.error.issues.map(({ path, code }) => ({
							path,
							code,
						})),
					});
				const accepted = await options.repository.insertEvents(
					req.guardTenantId as string,
					parsed.data,
				);
				return res
					.status(202)
					.json({ accepted, duplicates: parsed.data.length - accepted });
			} catch (error) {
				return next(error);
			}
		},
	);

	app.get(
		"/v1/events",
		async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
			try {
				const parsed = QuerySchema.safeParse(req.query);
				if (!parsed.success)
					return res.status(400).json({ error: "invalid_pagination" });
				const cursor = decodeCursor(parsed.data.cursor);
				if (parsed.data.cursor && !cursor)
					return res.status(400).json({ error: "invalid_cursor" });
				const rows = await options.repository.listEvents(
					req.guardTenantId as string,
					parsed.data.limit + 1,
					cursor,
				);
				const hasMore = rows.length > parsed.data.limit;
				const page = hasMore ? rows.slice(0, parsed.data.limit) : rows;
				const last = page.at(-1);
				return res.json({
					events: page,
					nextCursor: hasMore && last ? encodeCursor({ id: last.id }) : null,
				});
			} catch (error) {
				return next(error);
			}
		},
	);

	app.use((_req, res) => res.status(404).json({ error: "not_found" }));
	app.use(
		(error: unknown, _req: Request, res: Response, _next: NextFunction) => {
			if (res.headersSent) return;
			const status =
				typeof error === "object" &&
				error !== null &&
				"status" in error &&
				error.status === 400
					? 400
					: 500;
			res
				.status(status)
				.json({ error: status === 400 ? "invalid_json" : "internal_error" });
		},
	);
	return app;
}
