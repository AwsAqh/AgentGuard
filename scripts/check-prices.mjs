import { readFile } from "node:fs/promises";

const data = JSON.parse(
	await readFile(
		new URL("../src/pricing/prices.json", import.meta.url),
		"utf8",
	),
);
const age = Date.now() - Date.parse(`${data.updatedAt}T00:00:00Z`);
if (!Number.isFinite(age) || age < 0 || age > 30 * 24 * 60 * 60 * 1000) {
	console.error(
		`Pricing table is stale or has an invalid updatedAt date: ${data.updatedAt}`,
	);
	process.exitCode = 1;
} else console.log(`Pricing table freshness OK (${data.updatedAt})`);
