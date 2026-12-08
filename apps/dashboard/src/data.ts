export type EventKind = "warn" | "block" | "loop" | "settle" | "error";

export interface DashboardEvent {
	id: string;
	eventId: string;
	type: EventKind;
	occurredAt: string;
	receivedAt: string;
	agentId?: string;
	runId?: string;
	customerId?: string;
	model?: string;
	costMicroUsd: number;
	inputTokens?: number;
	outputTokens?: number;
}

export interface Budget {
	id: string;
	name: string;
	scope: "global" | "customer" | "agent" | "run";
	limitUsd: number;
	usedUsd: number;
	warnAt: number;
	window: "perRun" | "day" | "month";
	action: "block" | "warn";
}

export interface AlertRule {
	id: string;
	name: string;
	channel: "Slack" | "Email" | "Webhook";
	destination: string;
	thresholdUsd: number;
	enabled: boolean;
}

export const sampleEvents: DashboardEvent[] = [
	{
		id: "108",
		eventId: "demo-call-108",
		type: "settle",
		occurredAt: isoMinutesAgo(8),
		receivedAt: isoMinutesAgo(8),
		agentId: "support-agent",
		runId: "run-8F2A",
		model: "gpt-4.1-mini",
		costMicroUsd: 18400,
		inputTokens: 4200,
		outputTokens: 890,
	},
	{
		id: "107",
		eventId: "demo-loop-107",
		type: "error",
		occurredAt: isoMinutesAgo(21),
		receivedAt: isoMinutesAgo(21),
		agentId: "research-agent",
		runId: "run-7B19",
		model: "claude-sonnet-4",
		costMicroUsd: 72000,
		inputTokens: 9200,
		outputTokens: 2400,
	},
	{
		id: "106",
		eventId: "demo-block-106",
		type: "block",
		occurredAt: isoMinutesAgo(35),
		receivedAt: isoMinutesAgo(35),
		agentId: "research-agent",
		runId: "run-7B19",
		model: "claude-sonnet-4",
		costMicroUsd: 125000,
		inputTokens: 12000,
		outputTokens: 4000,
	},
	{
		id: "105",
		eventId: "demo-call-105",
		type: "settle",
		occurredAt: isoMinutesAgo(49),
		receivedAt: isoMinutesAgo(49),
		agentId: "support-agent",
		runId: "run-6C44",
		model: "gpt-4.1-mini",
		costMicroUsd: 22600,
		inputTokens: 5100,
		outputTokens: 1040,
	},
	{
		id: "104",
		eventId: "demo-warn-104",
		type: "warn",
		occurredAt: isoMinutesAgo(75),
		receivedAt: isoMinutesAgo(75),
		agentId: "billing-agent",
		runId: "run-5A31",
		model: "gpt-4.1",
		costMicroUsd: 86500,
		inputTokens: 8000,
		outputTokens: 1200,
	},
	{
		id: "103",
		eventId: "demo-call-103",
		type: "settle",
		occurredAt: isoMinutesAgo(105),
		receivedAt: isoMinutesAgo(105),
		agentId: "research-agent",
		runId: "run-4D12",
		model: "claude-sonnet-4",
		costMicroUsd: 114000,
		inputTokens: 15000,
		outputTokens: 3100,
	},
	{
		id: "102",
		eventId: "demo-block-102",
		type: "block",
		occurredAt: isoMinutesAgo(155),
		receivedAt: isoMinutesAgo(155),
		agentId: "support-agent",
		runId: "run-3E88",
		model: "gpt-4.1-mini",
		costMicroUsd: 54000,
		inputTokens: 6000,
		outputTokens: 1800,
	},
	{
		id: "101",
		eventId: "demo-call-101",
		type: "settle",
		occurredAt: isoMinutesAgo(260),
		receivedAt: isoMinutesAgo(260),
		agentId: "billing-agent",
		runId: "run-2A05",
		model: "gpt-4.1",
		costMicroUsd: 97500,
		inputTokens: 8700,
		outputTokens: 1600,
	},
	{
		id: "100",
		eventId: "demo-call-100",
		type: "settle",
		occurredAt: isoMinutesAgo(360),
		receivedAt: isoMinutesAgo(360),
		agentId: "support-agent",
		runId: "run-1F20",
		model: "gpt-4.1-mini",
		costMicroUsd: 31800,
		inputTokens: 6200,
		outputTokens: 1400,
	},
];

export const sampleBudgets: Budget[] = [
	{
		id: "demo-budget-global",
		name: "Workspace spend",
		scope: "global",
		limitUsd: 100,
		usedUsd: 68.42,
		warnAt: 0.8,
		window: "month",
		action: "block",
	},
	{
		id: "demo-budget-support",
		name: "Support agent",
		scope: "agent",
		limitUsd: 25,
		usedUsd: 17.85,
		warnAt: 0.8,
		window: "month",
		action: "block",
	},
	{
		id: "demo-budget-run",
		name: "Research run",
		scope: "run",
		limitUsd: 2,
		usedUsd: 1.72,
		warnAt: 0.75,
		window: "perRun",
		action: "block",
	},
];

export function usd(microUsd: number): number {
	return microUsd / 1_000_000;
}

export function money(value: number, digits = 2): string {
	return new Intl.NumberFormat("en-US", {
		style: "currency",
		currency: "USD",
		minimumFractionDigits: digits,
		maximumFractionDigits: digits,
	}).format(value);
}

export function isoMinutesAgo(minutes: number): string {
	return new Date(Date.now() - minutes * 60_000).toISOString();
}
