import { StoreUnavailableError } from "../errors.js";
import type { MicroUsd } from "../money.js";
import type {
	BudgetCheck,
	BudgetStore,
	ReserveRequest,
	ReserveResult,
	SpendSnapshot,
} from "./types.js";

export interface PgQueryResult<Row> {
	rows: Row[];
	rowCount: number | null;
}
export interface PgQueryable {
	query<Row = Record<string, unknown>>(
		text: string,
		values?: unknown[],
	): Promise<PgQueryResult<Row>>;
}
export interface PgClientLike extends PgQueryable {
	release(): void;
}
export interface PgPoolLike extends PgQueryable {
	connect(): Promise<PgClientLike>;
}

const MIN_TIME = -8_640_000_000_000_000;
const LEDGER_MAX_AGE_MS = 31 * 24 * 60 * 60 * 1000;

/** Transactional shared store. SQL values are bound parameters; scope locks are sorted. */
export class PostgresStore implements BudgetStore {
	constructor(private readonly pool: PgPoolLike) {}

	reserve(request: ReserveRequest): Promise<ReserveResult> {
		return this.run(async () =>
			this.transaction(async (client) => {
				for (const key of [
					...new Set(request.checks.map((check) => check.key)),
				].sort())
					await client.query(
						"SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
						[key],
					);
				const violations: ReserveResult["violations"] = [];
				const warnings: ReserveResult["warnings"] = [];
				for (const check of request.checks) {
					const cutoff =
						check.window.type === "rolling"
							? check.at - check.window.durationMs
							: MIN_TIME;
					const spentResult = await client.query<{ total: string }>(
						"SELECT COALESCE(SUM(amount_micro_usd), 0)::text AS total FROM agentguard_spend_entries WHERE scope_key = $1 AND occurred_at >= $2",
						[check.key, cutoff],
					);
					const reservedResult = await client.query<{ total: string }>(
						"SELECT COALESCE(SUM(r.amount_micro_usd), 0)::text AS total FROM agentguard_reservations r JOIN agentguard_reservation_scopes s USING (reservation_id) WHERE s.scope_key = $1 AND r.expires_at > $2 AND r.created_at >= $3",
						[check.key, check.at, cutoff],
					);
					const spent = this.toSafeAmount(spentResult.rows[0]?.total ?? "0");
					const reserved = this.toSafeAmount(
						reservedResult.rows[0]?.total ?? "0",
					);
					const item = {
						scope: check.scope,
						limitMicroUsd: check.limitMicroUsd,
						spentMicroUsd: spent as MicroUsd,
						reservedMicroUsd: reserved as MicroUsd,
						requestedMicroUsd: request.amountMicroUsd,
						resetsAt: check.resetsAt,
					};
					const total = spent + reserved + request.amountMicroUsd;
					if (total > check.limitMicroUsd) {
						if (check.onExceed === "block") violations.push(item);
						else warnings.push(item);
					} else if (total / check.limitMicroUsd >= check.warnAt)
						warnings.push(item);
				}
				if (violations.length)
					return {
						allowed: false,
						reservationId: request.id,
						violations,
						warnings,
					};
				await client.query(
					"INSERT INTO agentguard_reservations (reservation_id, amount_micro_usd, created_at, expires_at) VALUES ($1,$2,$3,$4)",
					[
						request.id,
						request.amountMicroUsd,
						request.now,
						request.now + request.ttlMs,
					],
				);
				for (const check of request.checks)
					await this.insertScope(client, request.id, check);
				return {
					allowed: true,
					reservationId: request.id,
					violations,
					warnings,
				};
			}),
		);
	}

	settle(
		id: string,
		actualMicroUsd: MicroUsd,
		now = Date.now(),
	): Promise<void> {
		return this.run(async () => {
			if (!Number.isSafeInteger(actualMicroUsd) || actualMicroUsd < 0)
				throw new RangeError("Invalid settlement amount");
			await this.transaction(async (client) => {
				const found = await client.query(
					"SELECT reservation_id FROM agentguard_reservations WHERE reservation_id = $1 FOR UPDATE",
					[id],
				);
				if (!found.rowCount)
					throw new Error(`Unknown or expired reservation ${id}`);
				await client.query(
					"INSERT INTO agentguard_spend_entries (reservation_id, scope_key, amount_micro_usd, occurred_at) SELECT reservation_id, scope_key, $2, $3 FROM agentguard_reservation_scopes WHERE reservation_id = $1",
					[id, actualMicroUsd, now],
				);
				await client.query(
					"DELETE FROM agentguard_reservations WHERE reservation_id = $1",
					[id],
				);
			});
		});
	}

	release(id: string): Promise<void> {
		return this.run(async () => {
			await this.pool.query(
				"DELETE FROM agentguard_reservations WHERE reservation_id = $1",
				[id],
			);
		});
	}

	getSpend(scopeKey: string, now = Date.now()): Promise<SpendSnapshot> {
		return this.run(async () => {
			const [spent, reserved] = await Promise.all([
				this.pool.query<{ total: string }>(
					"SELECT COALESCE(SUM(amount_micro_usd),0)::text AS total FROM agentguard_spend_entries WHERE scope_key=$1",
					[scopeKey],
				),
				this.pool.query<{ total: string }>(
					"SELECT COALESCE(SUM(r.amount_micro_usd),0)::text AS total FROM agentguard_reservations r JOIN agentguard_reservation_scopes s USING(reservation_id) WHERE s.scope_key=$1 AND r.expires_at>$2",
					[scopeKey, now],
				),
			]);
			return {
				spentMicroUsd: this.toSafeAmount(
					spent.rows[0]?.total ?? "0",
				) as MicroUsd,
				reservedMicroUsd: this.toSafeAmount(
					reserved.rows[0]?.total ?? "0",
				) as MicroUsd,
				asOf: now,
			};
		});
	}

	sweepExpired(now = Date.now()): Promise<number> {
		return this.run(async () =>
			this.transaction(async (client) => {
				const expired = await client.query(
					"DELETE FROM agentguard_reservations WHERE expires_at <= $1 RETURNING reservation_id",
					[now],
				);
				await client.query(
					"DELETE FROM agentguard_spend_entries WHERE occurred_at < $1",
					[now - LEDGER_MAX_AGE_MS],
				);
				return expired.rowCount ?? expired.rows.length;
			}),
		);
	}

	private async insertScope(
		client: PgClientLike,
		id: string,
		check: BudgetCheck,
	): Promise<void> {
		await client.query(
			"INSERT INTO agentguard_reservation_scopes (reservation_id,scope_key,scope,limit_micro_usd,on_exceed,warn_at_ppm,window_type,window_duration_ms,check_at,resets_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
			[
				id,
				check.key,
				check.scope,
				check.limitMicroUsd,
				check.onExceed,
				Math.round(check.warnAt * 1_000_000),
				check.window.type,
				check.window.type === "rolling" ? check.window.durationMs : null,
				check.at,
				check.resetsAt ?? null,
			],
		);
	}

	private async transaction<T>(
		fn: (client: PgClientLike) => Promise<T>,
	): Promise<T> {
		const client = await this.pool.connect();
		try {
			await client.query("BEGIN");
			const value = await fn(client);
			await client.query("COMMIT");
			return value;
		} catch (error) {
			await client.query("ROLLBACK").catch(() => undefined);
			throw error;
		} finally {
			client.release();
		}
	}

	private toSafeAmount(value: string): number {
		const amount = Number(value);
		if (!Number.isSafeInteger(amount) || amount < 0)
			throw new RangeError("Database spend total exceeds safe integer range");
		return amount;
	}

	private async run<T>(fn: () => Promise<T>): Promise<T> {
		try {
			return await fn();
		} catch (cause) {
			if (cause instanceof StoreUnavailableError) throw cause;
			throw new StoreUnavailableError("PostgresStore operation failed", {
				cause,
			});
		}
	}
}
