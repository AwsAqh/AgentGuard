import { desc, eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "../schema.js";
import type {
	BillingRepository,
	BillingSubscription,
	SubscriptionEvent,
} from "./provider.js";

export class DrizzleBillingRepository implements BillingRepository {
	constructor(private readonly db: NodePgDatabase<typeof schema>) {}

	async applySubscriptionEvent(event: SubscriptionEvent): Promise<boolean> {
		return this.db.transaction(async (tx) => {
			const claimed = await tx
				.insert(schema.billingWebhookEvents)
				.values({ id: event.eventId, eventType: event.eventType })
				.onConflictDoNothing({ target: schema.billingWebhookEvents.id })
				.returning({ id: schema.billingWebhookEvents.id });
			if (!claimed.length) return false;
			await tx
				.insert(schema.billingSubscriptions)
				.values({
					provider: event.provider,
					providerSubscriptionId: event.providerSubscriptionId,
					tenantId: event.tenantId,
					planId: event.planId,
					status: event.status,
					currentPeriodEndsAt: event.currentPeriodEndsAt
						? new Date(event.currentPeriodEndsAt)
						: null,
				})
				.onConflictDoUpdate({
					target: schema.billingSubscriptions.providerSubscriptionId,
					set: {
						provider: event.provider,
						tenantId: event.tenantId,
						planId: event.planId,
						status: event.status,
						currentPeriodEndsAt: event.currentPeriodEndsAt
							? new Date(event.currentPeriodEndsAt)
							: null,
						updatedAt: new Date(),
					},
				});
			return true;
		});
	}

	async getSubscription(
		tenantId: string,
	): Promise<BillingSubscription | undefined> {
		const [row] = await this.db
			.select()
			.from(schema.billingSubscriptions)
			.where(eq(schema.billingSubscriptions.tenantId, tenantId))
			.orderBy(desc(schema.billingSubscriptions.updatedAt))
			.limit(1);
		if (!row) return undefined;
		return {
			provider: row.provider,
			providerSubscriptionId: row.providerSubscriptionId,
			tenantId: row.tenantId,
			planId: row.planId as BillingSubscription["planId"],
			status: row.status as BillingSubscription["status"],
			...(row.currentPeriodEndsAt
				? { currentPeriodEndsAt: row.currentPeriodEndsAt.toISOString() }
				: {}),
			updatedAt: row.updatedAt.toISOString(),
		};
	}
}
