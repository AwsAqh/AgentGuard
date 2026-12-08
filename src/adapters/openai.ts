import type { SpendGuard } from "../budgets.js";
import type { GuardContext } from "../context.js";
import { proxySdk } from "./shared.js";

const OPENAI_PATHS = new Set([
	"chat.completions.create",
	"responses.create",
	"completions.create",
	"embeddings.create",
]);

/** Wraps the supported OpenAI client create methods without importing the OpenAI SDK. */
export function wrapOpenAI<T extends object>(
	client: T,
	guard: SpendGuard,
	context?: GuardContext,
): T {
	return proxySdk(client, guard, context, OPENAI_PATHS, "openai");
}
