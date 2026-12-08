import { spawnSync } from "node:child_process";
import { readdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const examples = (await readdir(resolve(root, "examples")))
	.filter((name) => name.endsWith(".mjs"))
	.sort();
if (!examples.length) throw new Error("No runnable examples found");
for (const example of examples) {
	const result = spawnSync(
		process.execPath,
		[resolve(root, "examples", example)],
		{
			cwd: root,
			encoding: "utf8",
			timeout: 15_000,
		},
	);
	if (result.status !== 0)
		throw new Error(`${example} failed:\n${result.stdout}\n${result.stderr}`);
	process.stdout.write(`${example}: passed\n`);
}
