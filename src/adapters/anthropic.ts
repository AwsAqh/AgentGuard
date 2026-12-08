import type { SpendGuard } from "../budgets.js";
import type { GuardContext } from "../context.js";
import { proxySdk } from "./shared.js";

const ANTHROPIC_PATHS = new Set(["messages.create"]);

/** Wraps the Anthropic messages.create method without importing the Anthropic SDK. */
export function wrapAnthropic<T extends object>(
	client: T,
	guard: SpendGuard,
	context?: GuardContext,
): T {
	return proxySdk(client, guard, context, ANTHROPIC_PATHS, "anthropic");
}
