import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const readme = await readFile(resolve(root, "README.md"), "utf8");
const examples = [...readme.matchAll(/```js\s*\r?\n([\s\S]*?)```/g)];
if (!examples.length)
	throw new Error("README has no runnable JavaScript examples to verify");
for (const [index, match] of examples.entries()) {
	const result = spawnSync(
		process.execPath,
		["--input-type=module", "--eval", match[1]],
		{
			cwd: root,
			encoding: "utf8",
			timeout: 15_000,
		},
	);
	if (result.status !== 0) {
		throw new Error(
			`README JavaScript example ${index + 1} failed:\n${result.stdout}\n${result.stderr}`,
		);
	}
	process.stdout.write(`README JavaScript example ${index + 1}: passed\n`);
}
