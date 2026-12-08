import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema.js";

export function createDatabase(connectionString = process.env.DATABASE_URL) {
	if (!connectionString) throw new Error("DATABASE_URL is required");
	const pool = new Pool({
		connectionString,
		max: 10,
		connectionTimeoutMillis: 5_000,
		idleTimeoutMillis: 30_000,
	});
	return { pool, db: drizzle(pool, { schema }) };
}
