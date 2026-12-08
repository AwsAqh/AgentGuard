import { readdir, readFile } from "node:fs/promises";
import { basename } from "node:path";
import { Pool } from "pg";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("DATABASE_URL is required");
const pool = new Pool({ connectionString, max: 1 });
const client = await pool.connect();
try {
	await client.query("BEGIN");
	await client.query(
		"CREATE TABLE IF NOT EXISTS agentguard_migrations (id text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())",
	);
	const migrationsUrl = new URL("../migrations/", import.meta.url);
	const files = (await readdir(migrationsUrl))
		.filter((file) => /^\d+_[a-z0-9_-]+\.sql$/i.test(file))
		.sort();
	const applied: string[] = [];
	for (const file of files) {
		const id = basename(file, ".sql");
		const found = await client.query(
			"SELECT id FROM agentguard_migrations WHERE id = $1",
			[id],
		);
		if (found.rowCount) continue;
		const sql = await readFile(new URL(file, migrationsUrl), "utf8");
		await client.query(sql);
		await client.query("INSERT INTO agentguard_migrations (id) VALUES ($1)", [
			id,
		]);
		applied.push(id);
	}
	await client.query("COMMIT");
	process.stdout.write(
		applied.length
			? `Applied ${applied.join(", ")}\n`
			: "Database is up to date\n",
	);
} catch (error) {
	await client.query("ROLLBACK");
	throw error;
} finally {
	client.release();
	await pool.end();
}
