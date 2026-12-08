import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

async function checkAccessibility(page: Page) {
	const result = await new AxeBuilder({ page }).analyze();
	const issues = result.violations.flatMap((violation) =>
		violation.nodes.map((node) => ({
			id: violation.id,
			target: node.target,
			detail: node.any[0]?.data,
		})),
	);
	expect(issues, JSON.stringify(issues)).toEqual([]);
}

test("demo sign-in, usage chart, budget draft, blocked event, and screen accessibility", async ({
	page,
}) => {
	await page.goto("/");
	await checkAccessibility(page);
	await page.getByRole("button", { name: "Open demo workspace" }).click();
	await expect(
		page.getByRole("heading", { name: "Spend overview" }),
	).toBeVisible();
	await expect(
		page.getByRole("img", { name: /area chart showing settled spend/i }),
	).toBeVisible();
	await checkAccessibility(page);

	await page.getByRole("link", { name: "Budgets" }).click();
	await page.getByRole("button", { name: "New budget" }).click();
	await checkAccessibility(page);
	await page.getByLabel("Budget name").fill("E2E agent budget");
	await page.getByLabel("Limit (USD)").fill("12");
	await page.getByRole("button", { name: "Save budget" }).click();
	await expect(
		page.getByRole("heading", { name: "E2E agent budget" }),
	).toBeVisible();
	await checkAccessibility(page);

	await page.getByRole("link", { name: "Overview" }).click();
	await page.getByRole("button", { name: "Simulate blocked call" }).click();
	await expect(page.getByRole("status")).toContainText("Blocked call added");
	await expect(
		page.getByRole("row").filter({ hasText: "Call blocked" }).first(),
	).toBeVisible();
	await checkAccessibility(page);

	for (const label of ["Runs", "Alerts", "API keys & settings"]) {
		await page.getByRole("link", { name: label, exact: true }).click();
		await expect(
			page.getByRole("heading", {
				name: label,
				exact: true,
			}),
		).toBeVisible();
		await checkAccessibility(page);
		if (label === "Alerts") {
			await page.getByRole("button", { name: "New alert rule" }).click();
			await checkAccessibility(page);
		}
	}
});

test("connects to an empty workspace and shows first-event guidance", async ({
	page,
}) => {
	await page.route("http://api.test/**", async (route) => {
		await route.fulfill({
			status: 200,
			contentType: "application/json",
			body: JSON.stringify({ events: [], nextCursor: null }),
		});
	});
	await page.goto("/");
	await page.getByLabel("API endpoint").fill("http://api.test");
	await page.getByLabel("Workspace API key").fill(`ag_live_${"x".repeat(43)}`);
	await page.getByRole("button", { name: "Connect workspace" }).click();
	await expect(
		page.getByRole("heading", { name: "Connect your agent" }),
	).toBeVisible();
	await expect(page.getByText("Waiting for first event…")).toBeVisible();
	await checkAccessibility(page);
});

test("mobile navigation remains operable", async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto("/");
	await page.getByRole("button", { name: "Open demo workspace" }).click();
	await page.getByRole("button", { name: "Open navigation" }).click();
	await page.getByRole("link", { name: "Budgets" }).click();
	await expect(page.getByRole("heading", { name: "Budgets" })).toBeVisible();
	await checkAccessibility(page);
});
