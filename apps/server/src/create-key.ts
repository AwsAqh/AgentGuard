import { createDatabase } from "./db.js";
import { issueApiKey } from "./keys.js";
import { DrizzleEventRepository } from "./repository.js";

const tenantId = process.env.TENANT_ID;
if (!tenantId) throw new Error("TENANT_ID is required");
const label = process.env.KEY_LABEL ?? "default";
const { pool, db } = createDatabase();
try {
	const key = await issueApiKey(
		new DrizzleEventRepository(db),
		tenantId,
		label,
	);
	process.stdout.write(`${key}\n`);
} finally {
	await pool.end();
}
