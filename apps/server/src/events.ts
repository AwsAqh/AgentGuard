import { z } from "zod";

export const EventSchema = z
	.object({
		eventId: z.string().min(1).max(128),
		type: z.enum(["warn", "block", "loop", "settle", "error"]),
		occurredAt: z.iso.datetime({ offset: true }),
		agentId: z.string().max(128).optional(),
		runId: z.string().max(128).optional(),
		customerId: z.string().max(128).optional(),
		model: z.string().max(128).optional(),
		costMicroUsd: z.number().int().nonnegative().safe(),
		inputTokens: z.number().int().nonnegative().safe().optional(),
		outputTokens: z.number().int().nonnegative().safe().optional(),
	})
	.strict();

export const EventBatchSchema = z.array(EventSchema).min(1).max(100);
export type IngestEvent = z.infer<typeof EventSchema>;
export type EventRecord = IngestEvent & { id: string; receivedAt: string };

export interface EventCursor {
	id: string;
}

export interface EventRepository {
	authenticateKey(keyHash: string): Promise<string | undefined>;
	issueKey(tenantId: string, keyHash: string, label: string): Promise<void>;
	consumeRateLimit(
		keyHash: string,
		now: number,
		maxRequests: number,
		windowMs: number,
	): Promise<boolean>;
	insertEvents(tenantId: string, items: IngestEvent[]): Promise<number>;
	listEvents(
		tenantId: string,
		limit: number,
		cursor?: EventCursor,
	): Promise<EventRecord[]>;
}
