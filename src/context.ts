import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";

export interface GuardContext {
	runId?: string;
	agentId?: string;
	customerId?: string;
	tags?: Record<string, string>;
}

const contextStorage = new AsyncLocalStorage<GuardContext>();

export function currentContext(): GuardContext | undefined {
	return contextStorage.getStore();
}

export function createRunContext(
	context: GuardContext = {},
): GuardContext & { runId: string } {
	const parent = currentContext();
	return {
		...parent,
		...context,
		runId: context.runId ?? parent?.runId ?? randomUUID(),
		tags: { ...parent?.tags, ...context.tags },
	};
}

export function runWithContext<T>(context: GuardContext, fn: () => T): T {
	return contextStorage.run(context, fn);
}
