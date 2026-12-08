import {
	createAlertNotifier,
	createCloudReporter,
	GuardEvents,
} from "@awsaqh/agentguard-core";

const events = new GuardEvents();
const mockFetch = async () => new Response(null, { status: 202 });
const reporter = createCloudReporter({
	apiKey: "ag_live_example_key",
	endpoint: "https://api.example.test",
	fetch: mockFetch,
});
reporter.attach(events);

const alerts = createAlertNotifier(events, {
	targets: [
		{
			type: "webhook",
			url: "https://alerts.example.test/agentguard",
			events: ["block", "loop"],
			debounceMs: 30_000,
		},
	],
	fetch: mockFetch,
});

events.emit("block", {
	requested: 25_000,
	context: { agentId: "support-agent", runId: "example-run" },
	prompt: "Never sent to telemetry or alerts",
});

await reporter.flush();
await alerts.flush();
await reporter.close();
await alerts.close();
console.log("Cloud telemetry queued and debounced alert delivered.");
