import {
	bigint,
	index,
	integer,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
	uuid,
	varchar,
} from "drizzle-orm/pg-core";

export const apiKeys = pgTable(
	"api_keys",
	{
		id: uuid("id").defaultRandom().primaryKey(),
		tenantId: uuid("tenant_id").notNull(),
		keyHash: varchar("key_hash", { length: 64 }).notNull(),
		label: varchar("label", { length: 100 }).notNull().default("default"),
		createdAt: timestamp("created_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		revokedAt: timestamp("revoked_at", { withTimezone: true }),
	},
	(table) => [uniqueIndex("api_keys_hash_unique").on(table.keyHash)],
);

export const events = pgTable(
	"events",
	{
		id: bigint("id", { mode: "bigint" })
			.generatedAlwaysAsIdentity()
			.primaryKey(),
		tenantId: uuid("tenant_id").notNull(),
		eventId: varchar("event_id", { length: 128 }).notNull(),
		type: varchar("type", { length: 16 }).notNull(),
		occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
		receivedAt: timestamp("received_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
		agentId: varchar("agent_id", { length: 128 }),
		runId: varchar("run_id", { length: 128 }),
		customerId: varchar("customer_id", { length: 128 }),
		model: varchar("model", { length: 128 }),
		costMicroUsd: bigint("cost_micro_usd", { mode: "number" }).notNull(),
		inputTokens: integer("input_tokens"),
		outputTokens: integer("output_tokens"),
	},
	(table) => [
		uniqueIndex("events_tenant_event_id_unique").on(
			table.tenantId,
			table.eventId,
		),
		index("events_tenant_time_id_idx").on(table.tenantId, table.id),
		index("events_tenant_agent_time_idx").on(
			table.tenantId,
			table.agentId,
			table.occurredAt,
		),
	],
);

export const reservations = pgTable("agentguard_reservations", {
	reservationId: text("reservation_id").primaryKey(),
	amountMicroUsd: bigint("amount_micro_usd", { mode: "number" }).notNull(),
	createdAt: bigint("created_at", { mode: "number" }).notNull(),
	expiresAt: bigint("expires_at", { mode: "number" }).notNull(),
});

export const reservationScopes = pgTable(
	"agentguard_reservation_scopes",
	{
		reservationId: text("reservation_id")
			.notNull()
			.references(() => reservations.reservationId, { onDelete: "cascade" }),
		scopeKey: text("scope_key").notNull(),
		scope: text("scope").notNull(),
		limitMicroUsd: bigint("limit_micro_usd", { mode: "number" }).notNull(),
		onExceed: text("on_exceed").notNull(),
		warnAt: integer("warn_at_ppm").notNull(),
		windowType: text("window_type").notNull(),
		windowDurationMs: bigint("window_duration_ms", { mode: "number" }),
		checkAt: bigint("check_at", { mode: "number" }).notNull(),
		resetsAt: bigint("resets_at", { mode: "number" }),
	},
	(table) => [index("agentguard_reservation_scope_key_idx").on(table.scopeKey)],
);

export const spendEntries = pgTable(
	"agentguard_spend_entries",
	{
		id: bigint("id", { mode: "bigint" })
			.generatedAlwaysAsIdentity()
			.primaryKey(),
		reservationId: text("reservation_id").notNull(),
		scopeKey: text("scope_key").notNull(),
		amountMicroUsd: bigint("amount_micro_usd", { mode: "number" }).notNull(),
		occurredAt: bigint("occurred_at", { mode: "number" }).notNull(),
	},
	(table) => [
		index("agentguard_spend_scope_time_idx").on(
			table.scopeKey,
			table.occurredAt,
		),
	],
);

export const rateLimits = pgTable("api_rate_limits", {
	keyHash: varchar("key_hash", { length: 64 }).primaryKey(),
	windowStartedAt: bigint("window_started_at", { mode: "number" }).notNull(),
	requestCount: integer("request_count").notNull(),
});

export const billingSubscriptions = pgTable(
	"billing_subscriptions",
	{
		provider: varchar("provider", { length: 32 }).notNull(),
		providerSubscriptionId: varchar("provider_subscription_id", {
			length: 128,
		})
			.notNull()
			.primaryKey(),
		tenantId: uuid("tenant_id").notNull(),
		planId: varchar("plan_id", { length: 16 }).notNull(),
		status: varchar("status", { length: 16 }).notNull(),
		currentPeriodEndsAt: timestamp("current_period_ends_at", {
			withTimezone: true,
		}),
		updatedAt: timestamp("updated_at", { withTimezone: true })
			.notNull()
			.defaultNow(),
	},
	(table) => [
		index("billing_subscriptions_tenant_updated_idx").on(
			table.tenantId,
			table.updatedAt,
		),
	],
);

export const billingWebhookEvents = pgTable("billing_webhook_events", {
	id: varchar("id", { length: 128 }).primaryKey(),
	eventType: varchar("event_type", { length: 64 }).notNull(),
	receivedAt: timestamp("received_at", { withTimezone: true })
		.notNull()
		.defaultNow(),
});
