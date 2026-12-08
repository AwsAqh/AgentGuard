import { and, desc, eq, isNull, lt, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type {
	EventCursor,
	EventRecord,
	EventRepository,
	IngestEvent,
} from "./events.js";
import * as schema from "./schema.js";

export class DrizzleEventRepository implements EventRepository {
	constructor(private readonly db: NodePgDatabase<typeof schema>) {}

	async authenticateKey(keyHash: string): Promise<string | undefined> {
		const [row] = await this.db
			.select({ tenantId: schema.apiKeys.tenantId })
			.from(schema.apiKeys)
			.where(
				and(
					eq(schema.apiKeys.keyHash, keyHash),
					isNull(schema.apiKeys.revokedAt),
				),
			)
			.limit(1);
		return row?.tenantId;
	}

	async issueKey(
		tenantId: string,
		keyHash: string,
		label: string,
	): Promise<void> {
		await this.db.insert(schema.apiKeys).values({ tenantId, keyHash, label });
	}

	async consumeRateLimit(
		keyHash: string,
		now: number,
		maxRequests: number,
		windowMs: number,
	): Promise<boolean> {
		const windowStartedAt = now - (now % windowMs);
		const [row] = await this.db
			.insert(schema.rateLimits)
			.values({ keyHash, windowStartedAt, requestCount: 1 })
			.onConflictDoUpdate({
				target: schema.rateLimits.keyHash,
				set: {
					windowStartedAt: sql`CASE WHEN ${schema.rateLimits.windowStartedAt} < ${windowStartedAt} THEN ${windowStartedAt} ELSE ${schema.rateLimits.windowStartedAt} END`,
					requestCount: sql`CASE WHEN ${schema.rateLimits.windowStartedAt} < ${windowStartedAt} THEN 1 ELSE LEAST(${schema.rateLimits.requestCount} + 1, ${maxRequests + 1}) END`,
				},
			})
			.returning({ requestCount: schema.rateLimits.requestCount });
		return (row?.requestCount ?? maxRequests + 1) <= maxRequests;
	}

	async insertEvents(tenantId: string, items: IngestEvent[]): Promise<number> {
		const rows = await this.db
			.insert(schema.events)
			.values(
				items.map((event) => ({
					tenantId,
					eventId: event.eventId,
					type: event.type,
					occurredAt: new Date(event.occurredAt),
					agentId: event.agentId ?? null,
					runId: event.runId ?? null,
					customerId: event.customerId ?? null,
					model: event.model ?? null,
					costMicroUsd: event.costMicroUsd,
					inputTokens: event.inputTokens ?? null,
					outputTokens: event.outputTokens ?? null,
				})),
			)
			.onConflictDoNothing({
				target: [schema.events.tenantId, schema.events.eventId],
			})
			.returning({ id: schema.events.id });
		return rows.length;
	}

	async listEvents(
		tenantId: string,
		limit: number,
		cursor?: EventCursor,
	): Promise<EventRecord[]> {
		const condition = cursor
			? and(
					eq(schema.events.tenantId, tenantId),
					lt(schema.events.id, BigInt(cursor.id)),
				)
			: eq(schema.events.tenantId, tenantId);
		const rows = await this.db
			.select()
			.from(schema.events)
			.where(condition)
			.orderBy(desc(schema.events.id))
			.limit(limit);
		return rows.map((row) => ({
			id: String(row.id),
			eventId: row.eventId,
			type: row.type as IngestEvent["type"],
			occurredAt: row.occurredAt.toISOString(),
			receivedAt: row.receivedAt.toISOString(),
			...(row.agentId ? { agentId: row.agentId } : {}),
			...(row.runId ? { runId: row.runId } : {}),
			...(row.customerId ? { customerId: row.customerId } : {}),
			...(row.model ? { model: row.model } : {}),
			costMicroUsd: row.costMicroUsd,
			...(row.inputTokens !== null ? { inputTokens: row.inputTokens } : {}),
			...(row.outputTokens !== null ? { outputTokens: row.outputTokens } : {}),
		}));
	}
}
