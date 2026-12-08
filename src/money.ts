export type MicroUsd = number & { readonly __microUsd: unique symbol };

export const MICRO_USD_PER_USD = 1_000_000;

export function usdToMicroUsd(usd: number): MicroUsd {
	if (!Number.isFinite(usd) || usd < 0) {
		throw new RangeError("USD amount must be a finite, non-negative number");
	}
	const value = Math.round(usd * MICRO_USD_PER_USD);
	if (!Number.isSafeInteger(value))
		throw new RangeError("USD amount exceeds safe integer precision");
	return value as MicroUsd;
}

export function microUsdToUsd(microUsd: number): number {
	if (!Number.isSafeInteger(microUsd) || microUsd < 0) {
		throw new RangeError(
			"Micro-USD amount must be a non-negative safe integer",
		);
	}
	return microUsd / MICRO_USD_PER_USD;
}

export function addMicroUsd(a: number, b: number): MicroUsd {
	const result = a + b;
	if (
		!Number.isSafeInteger(a) ||
		!Number.isSafeInteger(b) ||
		!Number.isSafeInteger(result) ||
		a < 0 ||
		b < 0
	)
		throw new RangeError("Invalid micro-USD addition");
	return result as MicroUsd;
}
