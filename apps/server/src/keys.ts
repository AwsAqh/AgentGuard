import { createHash, randomBytes } from "node:crypto";
import type { EventRepository } from "./events.js";

export function hashApiKey(apiKey: string): string {
	return createHash("sha256").update(apiKey, "utf8").digest("hex");
}

/** Stores only a SHA-256 hash and returns the plaintext key once to the caller. */
export async function issueApiKey(
	repository: Pick<EventRepository, "issueKey">,
	tenantId: string,
	label = "default",
): Promise<string> {
	const apiKey = `ag_live_${randomBytes(32).toString("base64url")}`;
	await repository.issueKey(tenantId, hashApiKey(apiKey), label);
	return apiKey;
}
