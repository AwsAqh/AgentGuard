import { defineConfig } from "@playwright/test";

export default defineConfig({
	testDir: "./e2e",
	fullyParallel: true,
	reporter: "list",
	use: {
		baseURL: "http://127.0.0.1:5173",
		browserName: "chromium",
		...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
			? {
					launchOptions: {
						executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
					},
				}
			: {}),
	},
	webServer: {
		command: "npm run dev",
		url: "http://127.0.0.1:5173",
		reuseExistingServer: !process.env.CI,
		timeout: 30_000,
	},
});
