import { describe, expect, it } from "vitest";
import { LoopDetector } from "../src/loops/detector.js";

describe("loop detector", () => {
	it("detects repeated hashed requests without retaining prompt text", () => {
		const detector = new LoopDetector({ repeatThreshold: 3 }, 100);
		detector.beforeCall({
			model: "m",
			messages: [{ content: "secret" }],
			now: 100,
		});
		detector.beforeCall({
			model: "m",
			messages: [{ content: "secret" }],
			now: 101,
		});
		expect(() =>
			detector.beforeCall({
				model: "m",
				messages: [{ content: "secret" }],
				now: 102,
			}),
		).toThrow(/Repeated/);
	});
	it("detects cost velocity and tool error spirals", () => {
		const detector = new LoopDetector({
			maxCostMicroUsdPerWindow: 5,
			costWindowMs: 100,
			toolErrorThreshold: 2,
		});
		detector.recordCost(4, 10);
		expect(() => detector.recordCost(2, 11)).toThrow(/velocity/);
		detector.recordToolResult("search", false);
		expect(() => detector.recordToolResult("search", false)).toThrow(
			/failed repeatedly/,
		);
	});
});
