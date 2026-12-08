import type { SpendGuard } from "./budgets.js";
import {
	createRunContext,
	currentContext,
	type GuardContext,
} from "./context.js";
import { GuardConfigError } from "./errors.js";
import type { MicroUsd } from "./money.js";
import type { TokenUsage } from "./pricing/index.js";

export interface CallEstimate {
	model: string;
	usage: TokenUsage;
}

export interface GenericWrapOptions<A extends unknown[], R> {
	estimate(args: A): CallEstimate;
	extractUsage(result: R): TokenUsage | undefined;
	extractChunkUsage?(chunk: unknown): Partial<TokenUsage> | undefined;
	extractChunkText?(chunk: unknown): string | undefined;
	addSignal?(args: A, signal: AbortSignal): A;
	context?: GuardContext;
}

export function createWrappedFunction<A extends unknown[], R>(
	guard: SpendGuard,
	fn: (...args: A) => R,
	options: GenericWrapOptions<A, R>,
): (...args: A) => Promise<R> {
	return async (...args: A): Promise<R> => {
		const estimate = options.estimate(args);
		if (!estimate?.model || !estimate.usage)
			throw new GuardConfigError(
				"wrap estimate must include model and token usage",
			);
		const amount = guard.estimate(estimate.model, estimate.usage);
		const context = createRunContext(options.context ?? currentContext() ?? {});
		const reservation = await guard.reserve(context, amount);
		if (reservation.amountMicroUsd === 0) return await fn(...args);

		const controller = new AbortController();
		const callArgs = options.addSignal
			? options.addSignal(args, controller.signal)
			: args;
		let result: R;
		try {
			result = await fn(...callArgs);
		} catch (error) {
			await guard.settle(reservation, reservation.amountMicroUsd);
			throw error;
		}

		if (isAsyncIterable(result)) {
			return wrapStream(
				result,
				guard,
				reservation,
				estimate,
				amount,
				options,
				controller,
			) as R;
		}
		let actual: MicroUsd;
		try {
			const usage = options.extractUsage(result);
			actual = usage ? guard.estimate(estimate.model, usage) : amount;
		} catch (error) {
			await guard.settle(reservation, amount);
			throw error;
		}
		await guard.settle(reservation, actual);
		return result;
	};
}

function isAsyncIterable(value: unknown): value is AsyncIterable<unknown> {
	return (
		typeof value === "object" && value !== null && Symbol.asyncIterator in value
	);
}

function wrapStream<A extends unknown[], R>(
	stream: AsyncIterable<unknown>,
	guard: SpendGuard,
	reservation: Awaited<ReturnType<SpendGuard["reserve"]>>,
	estimate: CallEstimate,
	reservedMicroUsd: MicroUsd,
	options: GenericWrapOptions<A, R>,
	controller: AbortController,
): AsyncIterable<unknown> {
	return {
		async *[Symbol.asyncIterator]() {
			let settled = false;
			let providerUsage: TokenUsage | undefined;
			let providerUsageComplete = false;
			let outputTokens = 0;
			const finish = async (amount: MicroUsd) => {
				if (settled) return;
				settled = true;
				await guard.settle(reservation, amount);
			};
			try {
				for await (const chunk of stream) {
					const nextUsage = options.extractChunkUsage?.(chunk);
					if (nextUsage) {
						providerUsage = {
							inputTokens:
								nextUsage.inputTokens ??
								providerUsage?.inputTokens ??
								estimate.usage.inputTokens,
							outputTokens:
								nextUsage.outputTokens ??
								providerUsage?.outputTokens ??
								outputTokens,
							cachedInputTokens:
								nextUsage.cachedInputTokens ?? providerUsage?.cachedInputTokens,
							reasoningTokens:
								nextUsage.reasoningTokens ?? providerUsage?.reasoningTokens,
						};
						providerUsageComplete =
							providerUsage.inputTokens !== undefined &&
							providerUsage.outputTokens !== undefined;
						outputTokens = providerUsage.outputTokens;
					} else {
						const text = options.extractChunkText?.(chunk);
						if (text) outputTokens += Math.ceil((text.length / 3) * 1.2);
					}
					const observed: TokenUsage = {
						inputTokens:
							providerUsage?.inputTokens ?? estimate.usage.inputTokens,
						outputTokens: providerUsage?.outputTokens ?? outputTokens,
						cachedInputTokens: providerUsage?.cachedInputTokens,
						reasoningTokens: providerUsage?.reasoningTokens,
					};
					const currentCost = guard.estimate(estimate.model, observed);
					if (currentCost > reservedMicroUsd) {
						controller.abort("AgentGuard stream reservation exceeded");
						await finish(currentCost);
						throw guard.streamExceeded(reservation, currentCost);
					}
					yield chunk;
				}
				await finish(
					providerUsageComplete && providerUsage
						? guard.estimate(estimate.model, providerUsage)
						: reservedMicroUsd,
				);
			} catch (error) {
				controller.abort(error);
				if (!settled)
					await finish(
						providerUsageComplete && providerUsage
							? guard.estimate(estimate.model, providerUsage)
							: reservedMicroUsd,
					);
				throw error;
			} finally {
				if (!settled) {
					controller.abort("AgentGuard stream consumer stopped early");
					await finish(
						providerUsageComplete && providerUsage
							? guard.estimate(estimate.model, providerUsage)
							: reservedMicroUsd,
					);
				}
			}
		},
	};
}
