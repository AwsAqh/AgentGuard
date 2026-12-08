import { createHash, randomUUID } from "node:crypto";
import { StoreUnavailableError } from "../errors.js";
import type { MicroUsd } from "../money.js";
import type {
	BudgetStore,
	ReserveRequest,
	ReserveResult,
	SpendSnapshot,
} from "./types.js";

/** Minimal ioredis/node-redis compatible surface; eval uses the ioredis argument convention. */
export interface RedisClientLike {
	eval(
		script: string,
		numberOfKeys: number,
		...args: Array<string | number>
	): Promise<unknown>;
	hgetall(key: string): Promise<Record<string, string>>;
	smembers(key: string): Promise<string[]>;
}
export interface RedisStoreOptions {
	client: RedisClientLike;
	prefix?: string;
}

const reserveLua = `
local req = cjson.decode(ARGV[1]); local scopeCount = #KEYS - 2
local old = redis.call('HGET', KEYS[1], req.id)
if old then return cjson.encode({error='duplicate'}) end
local violations, warnings = {}, {}
for i=1,#req.checks do
 local c=req.checks[i]; local key=KEYS[i+2]; local spent,reserved=0,0
 local values=redis.call('HGETALL',key)
 local cutoff=-math.huge; if c.window.type=='rolling' then cutoff=c.at-c.window.durationMs end
 for j=1,#values,2 do
  local e=cjson.decode(values[j+1])
  if e.status=='settled' and e.at>=cutoff then spent=spent+e.amount end
  if e.status=='reserved' and e.expiresAt>c.at and e.createdAt>=cutoff then reserved=reserved+e.amount end
 end
 local item={scope=c.scope,limitMicroUsd=c.limitMicroUsd,spentMicroUsd=spent,reservedMicroUsd=reserved,requestedMicroUsd=req.amountMicroUsd,resetsAt=c.resetsAt}
 local total=spent+reserved+req.amountMicroUsd
 if total>c.limitMicroUsd then if c.onExceed=='block' then table.insert(violations,item) else table.insert(warnings,item) end
 elseif total/c.limitMicroUsd>=c.warnAt then table.insert(warnings,item) end
end
if #violations>0 then return cjson.encode({allowed=false,reservationId=req.id,violations=violations,warnings=warnings}) end
local scopes={}; for i=1,#req.checks do
 local key=KEYS[i+2]; scopes[i]=key
 redis.call('HSET',key,'r:'..req.id,cjson.encode({status='reserved',amount=req.amountMicroUsd,createdAt=req.now,expiresAt=req.now+req.ttlMs}))
 redis.call('SADD',KEYS[2],key)
end
redis.call('HSET',KEYS[1],req.id,cjson.encode({amount=req.amountMicroUsd,createdAt=req.now,expiresAt=req.now+req.ttlMs,scopes=scopes}))
return cjson.encode({allowed=true,reservationId=req.id,violations=violations,warnings=warnings})`;

const settleLua = `
local raw=redis.call('HGET',KEYS[1],ARGV[1]); if not raw then return cjson.encode({error='missing'}) end
local r=cjson.decode(raw); local amount=tonumber(ARGV[2]); local now=tonumber(ARGV[3]); local nonce=ARGV[4]
for _,key in ipairs(r.scopes) do redis.call('HDEL',key,'r:'..ARGV[1]); redis.call('HSET',key,'s:'..ARGV[1]..':'..nonce,cjson.encode({status='settled',amount=amount,at=now})) end
redis.call('HDEL',KEYS[1],ARGV[1]); return 'ok'`;
const releaseLua = `
local raw=redis.call('HGET',KEYS[1],ARGV[1]); if not raw then return 'ok' end
local r=cjson.decode(raw); for _,key in ipairs(r.scopes) do redis.call('HDEL',key,'r:'..ARGV[1]) end
redis.call('HDEL',KEYS[1],ARGV[1]); return 'ok'`;
const sweepLua = `
local now=tonumber(ARGV[1]); local maxAge=tonumber(ARGV[2]); local count=0
local reservations=redis.call('HGETALL',KEYS[1])
for i=1,#reservations,2 do local r=cjson.decode(reservations[i+1]); if r.expiresAt<=now then
 for _,key in ipairs(r.scopes) do redis.call('HDEL',key,'r:'..reservations[i]) end
 redis.call('HDEL',KEYS[1],reservations[i]); count=count+1
end end
for i=3,#KEYS do local values=redis.call('HGETALL',KEYS[i]); for j=1,#values,2 do local e=cjson.decode(values[j+1]); if e.status=='settled' and now-e.at>=maxAge then redis.call('HDEL',KEYS[i],values[j]) end end end
return count`;

export class RedisStore implements BudgetStore {
	private readonly prefix: string;
	private readonly reservationsKey: string;
	private readonly scopesKey: string;
	constructor(private readonly options: RedisStoreOptions) {
		if (!options.client) throw new TypeError("RedisStore client is required");
		this.prefix = options.prefix ?? "agentguard";
		if (!/^[a-zA-Z0-9:_-]+$/.test(this.prefix))
			throw new TypeError(
				"RedisStore prefix may contain only letters, digits, colon, underscore, and dash",
			);
		const tag = `{${this.prefix}}`;
		this.reservationsKey = `${tag}:reservations`;
		this.scopesKey = `${tag}:scopes`;
	}
	async reserve(req: ReserveRequest): Promise<ReserveResult> {
		return this.wrap(async () => {
			const keys = [
				this.reservationsKey,
				this.scopesKey,
				...req.checks.map((c) => this.scopeKey(c.key)),
			];
			const raw = await this.options.client.eval(
				reserveLua,
				keys.length,
				...keys,
				JSON.stringify(req),
			);
			const result = JSON.parse(String(raw)) as ReserveResult & {
				error?: string;
			};
			if (result.error)
				throw new Error(
					result.error === "duplicate"
						? `Reservation ${req.id} already exists`
						: result.error,
				);
			return {
				...result,
				violations: Array.isArray(result.violations) ? result.violations : [],
				warnings: Array.isArray(result.warnings) ? result.warnings : [],
			};
		});
	}
	async settle(
		id: string,
		actualMicroUsd: MicroUsd,
		now = Date.now(),
	): Promise<void> {
		await this.wrap(async () => {
			if (!Number.isSafeInteger(actualMicroUsd) || actualMicroUsd < 0)
				throw new RangeError("Invalid settlement amount");
			const raw = await this.options.client.eval(
				settleLua,
				1,
				this.reservationsKey,
				id,
				actualMicroUsd,
				now,
				randomUUID(),
			);
			if (raw !== "ok") throw new Error(`Unknown or expired reservation ${id}`);
		});
	}
	async release(id: string): Promise<void> {
		await this.wrap(async () => {
			await this.options.client.eval(releaseLua, 1, this.reservationsKey, id);
		});
	}
	async getSpend(scopeKey: string, now = Date.now()): Promise<SpendSnapshot> {
		return this.wrap(async () => {
			const rows = await this.options.client.hgetall(this.scopeKey(scopeKey));
			let spent = 0,
				reserved = 0;
			for (const raw of Object.values(rows)) {
				const entry = JSON.parse(raw) as {
					status: string;
					amount: number;
					at?: number;
					expiresAt?: number;
				};
				if (entry.status === "settled") spent += entry.amount;
				else if (entry.status === "reserved" && (entry.expiresAt ?? 0) > now)
					reserved += entry.amount;
			}
			return {
				spentMicroUsd: spent as MicroUsd,
				reservedMicroUsd: reserved as MicroUsd,
				asOf: now,
			};
		});
	}
	async sweepExpired(now = Date.now()): Promise<number> {
		return this.wrap(async () => {
			const scopes = await this.options.client.smembers(this.scopesKey);
			const raw = await this.options.client.eval(
				sweepLua,
				2 + scopes.length,
				this.reservationsKey,
				this.scopesKey,
				...scopes,
				now,
				31 * 24 * 60 * 60 * 1000,
			);
			return Number(raw);
		});
	}
	private scopeKey(key: string): string {
		return `{${this.prefix}}:scope:${createHash("sha256").update(key).digest("hex")}`;
	}
	private async wrap<T>(fn: () => Promise<T>): Promise<T> {
		try {
			return await fn();
		} catch (cause) {
			if (cause instanceof StoreUnavailableError) throw cause;
			throw new StoreUnavailableError("RedisStore operation failed", { cause });
		}
	}
}
