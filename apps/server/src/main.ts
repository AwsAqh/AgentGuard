import { createApp } from "./app.js";
import { PaddleBillingProvider } from "./billing/provider.js";
import { DrizzleBillingRepository } from "./billing/repository.js";
import { createDatabase } from "./db.js";
import { DrizzleEventRepository } from "./repository.js";

const { pool, db } = createDatabase();
const port = Number(process.env.PORT ?? 8080);
if (!Number.isInteger(port) || port < 1 || port > 65535)
	throw new Error("PORT must be an integer from 1 to 65535");

const paddleApiKey = process.env.PADDLE_API_KEY;
const paddleWebhookSecret = process.env.PADDLE_WEBHOOK_SECRET;
const proPriceId = process.env.PADDLE_PRICE_PRO;
const teamPriceId = process.env.PADDLE_PRICE_TEAM;
const billingConfigured = [
	paddleApiKey,
	paddleWebhookSecret,
	proPriceId,
	teamPriceId,
].some(Boolean);
if (
	billingConfigured &&
	(!paddleApiKey || !paddleWebhookSecret || !proPriceId || !teamPriceId)
)
	throw new Error(
		"Billing requires PADDLE_API_KEY, PADDLE_WEBHOOK_SECRET, PADDLE_PRICE_PRO, and PADDLE_PRICE_TEAM.",
	);
const environment = process.env.PADDLE_ENVIRONMENT ?? "sandbox";
if (environment !== "sandbox" && environment !== "live")
	throw new Error("PADDLE_ENVIRONMENT must be sandbox or live");
const billing = billingConfigured
	? {
			provider: new PaddleBillingProvider({
				apiKey: paddleApiKey as string,
				webhookSecret: paddleWebhookSecret as string,
				environment,
			}),
			repository: new DrizzleBillingRepository(db),
			plans: {
				pro: { name: "Pro", priceId: proPriceId as string },
				team: { name: "Team", priceId: teamPriceId as string },
			},
		}
	: undefined;
const app = createApp({
	repository: new DrizzleEventRepository(db),
	...(billing ? { billing } : {}),
});
const server = app.listen(port, () =>
	process.stdout.write(`AgentGuard server listening on ${port}\n`),
);

async function shutdown(): Promise<void> {
	server.close(async () => {
		await pool.end();
		process.exitCode = 0;
	});
}
process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());
