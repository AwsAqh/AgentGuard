import {
	QueryClient,
	QueryClientProvider,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import {
	Activity,
	AlertTriangle,
	ArrowDownRight,
	ArrowUpRight,
	BadgeDollarSign,
	Bolt,
	Check,
	ChevronDown,
	CircleHelp,
	Copy,
	ExternalLink,
	Gauge,
	KeyRound,
	LayoutDashboard,
	LoaderCircle,
	LogOut,
	Menu,
	Moon,
	MoreHorizontal,
	Plus,
	RefreshCw,
	Search,
	Settings2,
	ShieldCheck,
	Sun,
	Trash2,
	X,
} from "lucide-react";
import {
	type FormEvent,
	type ReactNode,
	useEffect,
	useMemo,
	useState,
} from "react";
import { createRoot } from "react-dom/client";
import {
	BrowserRouter,
	NavLink,
	Route,
	Routes,
	useLocation,
} from "react-router-dom";
import {
	Area,
	AreaChart,
	CartesianGrid,
	ResponsiveContainer,
	Tooltip,
	XAxis,
	YAxis,
} from "recharts";
import {
	type AlertRule,
	type Budget,
	type DashboardEvent,
	type EventKind,
	money,
	sampleBudgets,
	sampleEvents,
	usd,
} from "./data";
import "./styles.css";

type WorkspaceMode = "demo" | "api";
type TimeRange = "today" | "7d" | "30d";
const queryClient = new QueryClient({
	defaultOptions: { queries: { retry: 1, staleTime: 15_000 } },
});
const apiDefault =
	import.meta.env.VITE_AGENTGUARD_API_URL ?? "http://localhost:8080";

async function loadEvents(
	mode: WorkspaceMode,
	apiUrl: string,
	apiKey: string,
): Promise<DashboardEvent[]> {
	if (mode === "demo") return sampleEvents;
	const response = await fetch(
		`${apiUrl.replace(/\/$/, "")}/v1/events?limit=100`,
		{
			headers: { authorization: `Bearer ${apiKey}` },
		},
	);
	if (!response.ok)
		throw new Error(
			response.status === 401
				? "The API key was rejected. Check the key and try again."
				: `The server returned ${response.status}.`,
		);
	const body = (await response.json()) as { events?: DashboardEvent[] };
	return body.events ?? [];
}

function readLocal<T>(key: string, fallback: T): T {
	try {
		const value = localStorage.getItem(key);
		return value ? (JSON.parse(value) as T) : fallback;
	} catch {
		return fallback;
	}
}

function AppRoot() {
	const [workspace, setWorkspace] = useState<WorkspaceMode | null>(
		() => sessionStorage.getItem("ag.workspace") as WorkspaceMode | null,
	);
	const [apiKey, setApiKey] = useState(
		() => sessionStorage.getItem("ag.apiKey") ?? "",
	);
	const [apiUrl, setApiUrl] = useState(
		() => sessionStorage.getItem("ag.apiUrl") ?? apiDefault,
	);
	const [theme, setTheme] = useState(
		() => localStorage.getItem("ag.theme") ?? "dark",
	);
	useEffect(() => {
		document.documentElement.dataset.theme = theme;
		localStorage.setItem("ag.theme", theme);
	}, [theme]);

	const signInDemo = () => {
		sessionStorage.setItem("ag.workspace", "demo");
		sessionStorage.removeItem("ag.apiKey");
		setApiKey("");
		setWorkspace("demo");
	};
	const signInApi = (key: string, url: string) => {
		sessionStorage.setItem("ag.workspace", "api");
		sessionStorage.setItem("ag.apiKey", key);
		sessionStorage.setItem("ag.apiUrl", url);
		setApiKey(key);
		setApiUrl(url);
		setWorkspace("api");
	};
	const signOut = () => {
		sessionStorage.removeItem("ag.workspace");
		sessionStorage.removeItem("ag.apiKey");
		setApiKey("");
		setWorkspace(null);
		queryClient.clear();
	};

	return workspace ? (
		<WorkspaceDashboard
			workspace={workspace}
			apiKey={apiKey}
			apiUrl={apiUrl}
			setApiUrl={setApiUrl}
			signInApi={signInApi}
			signOut={signOut}
			theme={theme}
			toggleTheme={() => setTheme(theme === "dark" ? "light" : "dark")}
		/>
	) : (
		<SignIn onDemo={signInDemo} onConnect={signInApi} />
	);
}

interface SignInProps {
	onDemo: () => void;
	onConnect: (key: string, url: string) => void;
}

function SignIn({ onDemo, onConnect }: SignInProps) {
	const [apiKey, setApiKey] = useState("");
	const [apiUrl, setApiUrl] = useState(apiDefault);
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);
	const connect = async (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		setBusy(true);
		setError("");
		try {
			const response = await fetch(
				`${apiUrl.replace(/\/$/, "")}/v1/events?limit=1`,
				{
					headers: { authorization: `Bearer ${apiKey}` },
				},
			);
			if (!response.ok)
				throw new Error(
					response.status === 401
						? "That key was not accepted."
						: `Could not connect (${response.status}).`,
				);
			onConnect(apiKey, apiUrl);
		} catch (cause) {
			setError(
				cause instanceof Error
					? cause.message
					: "Could not connect to the AgentGuard API.",
			);
		} finally {
			setBusy(false);
		}
	};
	return (
		<main className="signin-page">
			<div className="signin-glow" aria-hidden="true" />
			<section className="signin-card" aria-labelledby="signin-title">
				<div className="brand-lockup large">
					<div className="brand-mark">
						<ShieldCheck size={21} />
					</div>
					<span>
						agent<span className="brand-accent">guard</span>
					</span>
				</div>
				<p className="eyebrow">SPEND CONTROL FOR AI AGENTS</p>
				<h1 id="signin-title">
					Keep every run
					<br />
					inside its budget.
				</h1>
				<p className="signin-copy">
					Connect a workspace key to view your event stream, or explore the
					dashboard with sample data.
				</p>
				<form className="signin-form" onSubmit={connect}>
					<label htmlFor="api-url">API endpoint</label>
					<input
						id="api-url"
						type="url"
						value={apiUrl}
						onChange={(e) => setApiUrl(e.target.value)}
						required
					/>
					<label htmlFor="api-key">Workspace API key</label>
					<input
						id="api-key"
						type="password"
						autoComplete="off"
						placeholder="ag_live_…"
						value={apiKey}
						onChange={(e) => setApiKey(e.target.value)}
						required
					/>
					{error && (
						<p className="form-error" role="alert">
							{error}
						</p>
					)}
					<button
						type="submit"
						className="button primary full"
						disabled={busy || !apiKey}
					>
						{busy ? (
							<LoaderCircle className="spin" size={16} />
						) : (
							<ShieldCheck size={16} />
						)}
						Connect workspace
					</button>
				</form>
				<div className="signin-divider">
					<span>or</span>
				</div>
				<button
					type="button"
					className="button secondary full"
					onClick={onDemo}
				>
					Open demo workspace <ArrowUpRight size={15} />
				</button>
				<p className="privacy-note">
					<KeyRound size={13} /> Your key stays in this browser session.
				</p>
			</section>
			<div className="signin-footer">
				<span>AgentGuard</span>
				<span>Local-first budget enforcement</span>
				<a href="https://github.com" target="_blank" rel="noreferrer">
					Documentation <ExternalLink size={12} />
				</a>
			</div>
		</main>
	);
}

interface WorkspaceProps {
	workspace: WorkspaceMode;
	apiKey: string;
	apiUrl: string;
	setApiUrl: (value: string) => void;
	signInApi: (key: string, url: string) => void;
	signOut: () => void;
	theme: string;
	toggleTheme: () => void;
}

function WorkspaceDashboard(props: WorkspaceProps) {
	const localKey = `ag.${props.workspace}.budgets`;
	const alertsKey = `ag.${props.workspace}.alerts`;
	const [budgets, setBudgets] = useState<Budget[]>(() =>
		readLocal(localKey, props.workspace === "demo" ? sampleBudgets : []),
	);
	const [alerts, setAlerts] = useState<AlertRule[]>(() =>
		readLocal(alertsKey, []),
	);
	const [range, setRange] = useState<TimeRange>("7d");
	const [mobileNav, setMobileNav] = useState(false);
	const [toast, setToast] = useState("");
	const queryClient = useQueryClient();
	const queryKey = ["events", props.workspace, props.apiUrl, props.apiKey];
	const eventsQuery = useQuery({
		queryKey,
		queryFn: () => loadEvents(props.workspace, props.apiUrl, props.apiKey),
		refetchInterval: props.workspace === "api" ? 30_000 : false,
	});
	useEffect(
		() => localStorage.setItem(localKey, JSON.stringify(budgets)),
		[budgets, localKey],
	);
	useEffect(
		() => localStorage.setItem(alertsKey, JSON.stringify(alerts)),
		[alerts, alertsKey],
	);
	useEffect(() => {
		if (!toast) return;
		const timer = window.setTimeout(() => setToast(""), 3_500);
		return () => window.clearTimeout(timer);
	}, [toast]);

	const simulateBlock = () => {
		if (props.workspace !== "demo") return;
		const now = new Date().toISOString();
		const fixture: DashboardEvent = {
			id: `sim-${Date.now()}`,
			eventId: `demo-block-${Date.now()}`,
			type: "block",
			occurredAt: now,
			receivedAt: now,
			agentId: "support-agent",
			runId: "run-simulated",
			model: "gpt-4.1-mini",
			costMicroUsd: 36_000,
		};
		queryClient.setQueryData<DashboardEvent[]>(queryKey, (current) => [
			fixture,
			...(current ?? []),
		]);
		setToast("Blocked call added to the demo event stream.");
	};
	const location = useLocation();
	const activePage =
		location.pathname === "/runs"
			? "Runs"
			: location.pathname === "/budgets"
				? "Budgets"
				: location.pathname === "/alerts"
					? "Alerts"
					: location.pathname === "/settings"
						? "API keys & settings"
						: "Overview";

	const shared: PageProps = {
		workspace: props.workspace,
		events: eventsQuery.data ?? [],
		loading: eventsQuery.isLoading,
		error: eventsQuery.error instanceof Error ? eventsQuery.error.message : "",
		retry: () => void eventsQuery.refetch(),
		budgets,
		setBudgets,
		alerts,
		setAlerts,
		apiKey: props.apiKey,
		apiUrl: props.apiUrl,
		setApiUrl: props.setApiUrl,
		signInApi: props.signInApi,
		signOut: props.signOut,
		simulateBlock,
		setToast,
	};

	return (
		<div className="app-shell">
			<aside
				className={`sidebar ${mobileNav ? "open" : ""}`}
				aria-label="Main navigation"
			>
				<div className="sidebar-top">
					<Brand />
					<button
						type="button"
						className="icon-button close-nav"
						aria-label="Close navigation"
						onClick={() => setMobileNav(false)}
					>
						<X size={17} />
					</button>
				</div>
				<div className="workspace-switcher">
					<div className="workspace-avatar">
						{props.workspace === "demo" ? "D" : "W"}
					</div>
					<div>
						<strong>
							{props.workspace === "demo"
								? "Demo workspace"
								: "Connected workspace"}
						</strong>
						<small>
							{props.workspace === "demo"
								? "Sample data"
								: new URL(props.apiUrl).host}
						</small>
					</div>
					<ChevronDown size={14} className="muted-icon" />
				</div>
				<nav className="nav-list">
					<p className="nav-label">WORKSPACE</p>
					<NavItem
						to="/"
						icon={<LayoutDashboard size={17} />}
						label="Overview"
					/>
					<NavItem to="/runs" icon={<Activity size={17} />} label="Runs" />
					<NavItem to="/budgets" icon={<Gauge size={17} />} label="Budgets" />
					<NavItem
						to="/alerts"
						icon={<AlertTriangle size={17} />}
						label="Alerts"
						badge={alerts.filter((item) => item.enabled).length || undefined}
					/>
					<p className="nav-label nav-label-spaced">MANAGE</p>
					<NavItem
						to="/settings"
						icon={<Settings2 size={17} />}
						label="API keys & settings"
					/>
				</nav>
				<div className="sidebar-bottom">
					<div className="plan-card">
						<div className="plan-icon">
							<Bolt size={15} />
						</div>
						<div>
							<strong>Local enforcement</strong>
							<span>Cloud history connected</span>
						</div>
						<span className="plan-dot" />
					</div>
					<a
						className="sidebar-help"
						href="https://github.com"
						target="_blank"
						rel="noreferrer"
					>
						<CircleHelp size={16} /> Help & documentation{" "}
						<ExternalLink size={12} />
					</a>
					<button
						type="button"
						className="profile-button"
						onClick={props.signOut}
					>
						<div className="profile-avatar">AG</div>
						<span>
							<strong>
								{props.workspace === "demo" ? "Demo account" : "Workspace key"}
							</strong>
							<small>
								{props.workspace === "demo" ? "Viewer" : "Connected"}
							</small>
						</span>
						<LogOut size={15} />
					</button>
				</div>
			</aside>
			{mobileNav && (
				<button
					type="button"
					className="nav-scrim"
					aria-label="Close navigation"
					onClick={() => setMobileNav(false)}
				/>
			)}
			<div className="main-column">
				<header className="topbar">
					<button
						type="button"
						className="icon-button mobile-menu"
						aria-label="Open navigation"
						onClick={() => setMobileNav(true)}
					>
						<Menu size={18} />
					</button>
					<div className="breadcrumbs">
						<span>Workspace</span>
						<span className="crumb-slash">/</span>
						<strong>{activePage}</strong>
					</div>
					<div className="topbar-actions">
						{props.workspace === "demo" ? (
							<span className="demo-pill">
								<span /> DEMO DATA
							</span>
						) : (
							<span className="connected-pill">
								<span /> LIVE
							</span>
						)}
						<button
							type="button"
							className="icon-button"
							aria-label={
								props.theme === "dark"
									? "Switch to light theme"
									: "Switch to dark theme"
							}
							onClick={props.toggleTheme}
						>
							{props.theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
						</button>
						<button
							type="button"
							className="icon-button"
							aria-label="Refresh events"
							onClick={() => void eventsQuery.refetch()}
						>
							<RefreshCw size={15} />
						</button>
						<div className="top-avatar">AG</div>
					</div>
				</header>
				<main id="main-content" className="page-content">
					<Routes>
						<Route
							path="/"
							element={
								<OverviewPage {...shared} range={range} setRange={setRange} />
							}
						/>
						<Route path="/runs" element={<RunsPage {...shared} />} />
						<Route path="/budgets" element={<BudgetsPage {...shared} />} />
						<Route path="/alerts" element={<AlertsPage {...shared} />} />
						<Route path="/settings" element={<SettingsPage {...shared} />} />
						<Route
							path="*"
							element={
								<OverviewPage {...shared} range={range} setRange={setRange} />
							}
						/>
					</Routes>
				</main>
			</div>
			{toast && (
				<div className="toast" role="status">
					<Check size={16} />
					{toast}
				</div>
			)}
		</div>
	);
}

function Brand() {
	return (
		<div className="brand-lockup">
			<div className="brand-mark">
				<ShieldCheck size={18} />
			</div>
			<span>
				agent<span className="brand-accent">guard</span>
			</span>
		</div>
	);
}

function NavItem({
	to,
	icon,
	label,
	badge,
}: {
	to: string;
	icon: ReactNode;
	label: string;
	badge?: number;
}) {
	return (
		<NavLink
			to={to}
			end={to === "/"}
			className={({ isActive }) => `nav-item ${isActive ? "active" : ""}`}
		>
			<span className="nav-icon">{icon}</span>
			<span>{label}</span>
			{badge ? <span className="nav-badge">{badge}</span> : null}
		</NavLink>
	);
}

interface PageProps {
	workspace: WorkspaceMode;
	events: DashboardEvent[];
	loading: boolean;
	error: string;
	retry: () => void;
	budgets: Budget[];
	setBudgets: (value: Budget[] | ((current: Budget[]) => Budget[])) => void;
	alerts: AlertRule[];
	setAlerts: (
		value: AlertRule[] | ((current: AlertRule[]) => AlertRule[]),
	) => void;
	apiKey: string;
	apiUrl: string;
	setApiUrl: (value: string) => void;
	signInApi: (key: string, url: string) => void;
	signOut: () => void;
	simulateBlock: () => void;
	setToast: (message: string) => void;
}

function PageHeading({
	eyebrow,
	title,
	description,
	action,
}: {
	eyebrow?: string;
	title: string;
	description: string;
	action?: ReactNode;
}) {
	return (
		<div className="page-heading">
			<div>
				{eyebrow && <p className="eyebrow">{eyebrow}</p>}
				<h1>{title}</h1>
				<p className="page-description">{description}</p>
			</div>
			{action && <div className="heading-action">{action}</div>}
		</div>
	);
}

function OverviewPage(
	props: PageProps & { range: TimeRange; setRange: (range: TimeRange) => void },
) {
	const events = props.events;
	const days = props.range === "today" ? 1 : props.range === "30d" ? 30 : 7;
	const cutoff = Date.now() - days * 86_400_000;
	const visible = events.filter(
		(event) => new Date(event.occurredAt).getTime() >= cutoff,
	);
	const spend = visible
		.filter((event) => event.type === "settle")
		.reduce((sum, event) => sum + usd(event.costMicroUsd), 0);
	const blocked = visible.filter((event) => event.type === "block").length;
	const saved = visible
		.filter((event) => event.type === "block")
		.reduce((sum, event) => sum + usd(event.costMicroUsd), 0);
	const chartData = useMemo(() => makeChartData(events), [events]);
	const agents = useMemo(() => {
		const sums = new Map<string, number>();
		for (const event of events)
			if (event.agentId && event.type === "settle")
				sums.set(
					event.agentId,
					(sums.get(event.agentId) ?? 0) + usd(event.costMicroUsd),
				);
		return [...sums.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
	}, [events]);
	return (
		<>
			<PageHeading
				eyebrow="MONITORING"
				title="Spend overview"
				description="A clear view of what your agents spend and what AgentGuard stops."
				action={
					<div className="heading-controls">
						{props.workspace === "demo" && (
							<button
								type="button"
								className="button secondary"
								onClick={props.simulateBlock}
							>
								<ShieldCheck size={15} /> Simulate blocked call
							</button>
						)}
						<fieldset className="segmented">
							<legend className="visually-hidden">Spend time range</legend>
							{(["today", "7d", "30d"] as TimeRange[]).map((value) => (
								<button
									type="button"
									key={value}
									className={props.range === value ? "selected" : ""}
									onClick={() => props.setRange(value)}
									aria-pressed={props.range === value}
								>
									{value === "today" ? "Today" : value}
								</button>
							))}
						</fieldset>
					</div>
				}
			/>
			{props.error && <ErrorBanner message={props.error} retry={props.retry} />}
			{props.workspace === "api" && !props.loading && events.length === 0 && (
				<ConnectPanel />
			)}
			<div className="metric-grid">
				<MetricCard
					title={`Spend · ${props.range === "today" ? "Today" : props.range === "30d" ? "30 days" : "7 days"}`}
					value={money(spend)}
					icon={<BadgeDollarSign size={17} />}
					tone="blue"
					detail={`${visible.filter((event) => event.type === "settle").length} settled calls`}
				/>
				<MetricCard
					title="Blocked calls"
					value={String(blocked)}
					icon={<ShieldCheck size={17} />}
					tone="red"
					detail="Stopped before provider execution"
				/>
				<MetricCard
					title="Estimated spend avoided"
					value={money(saved)}
					icon={<ArrowDownRight size={17} />}
					tone="green"
					detail="Based on blocked call estimates"
				/>
				<MetricCard
					title="Active agents"
					value={String(
						new Set(events.map((event) => event.agentId).filter(Boolean)).size,
					)}
					icon={<Activity size={17} />}
					tone="purple"
					detail="Seen in this event window"
				/>
			</div>
			<div className="dashboard-grid overview-grid">
				<section
					className="panel chart-panel"
					aria-labelledby="spend-chart-heading"
				>
					<div className="panel-heading">
						<div>
							<h2 id="spend-chart-heading">Spend over time</h2>
							<p>Settled usage · last 7 days</p>
						</div>
						<span className="panel-menu">
							<MoreHorizontal size={17} />
						</span>
					</div>
					{props.loading ? (
						<div className="skeleton chart-skeleton" role="status">
							<span className="visually-hidden">Loading spend chart</span>
						</div>
					) : events.length === 0 ? (
						<EmptyState
							title="No spend to chart yet"
							text="When your agent sends its first event, usage will appear here."
						/>
					) : (
						<div
							className="chart-wrap"
							role="img"
							aria-label="Area chart showing settled spend over the last seven days"
						>
							<ResponsiveContainer width="100%" height="100%">
								<AreaChart
									data={chartData}
									margin={{ top: 10, right: 8, left: -14, bottom: 0 }}
								>
									<defs>
										<linearGradient id="spendFill" x1="0" y1="0" x2="0" y2="1">
											<stop
												offset="0%"
												stopColor="var(--blue)"
												stopOpacity={0.3}
											/>
											<stop
												offset="95%"
												stopColor="var(--blue)"
												stopOpacity={0.01}
											/>
										</linearGradient>
									</defs>
									<CartesianGrid stroke="var(--grid)" vertical={false} />
									<XAxis
										dataKey="day"
										axisLine={false}
										tickLine={false}
										tick={{ fill: "var(--muted)", fontSize: 11 }}
										dy={10}
									/>
									<YAxis
										axisLine={false}
										tickLine={false}
										tick={{ fill: "var(--muted)", fontSize: 11 }}
										tickFormatter={(value: number) => `$${value}`}
									/>
									<Tooltip
										formatter={(value) => [money(Number(value)), "Spend"]}
										contentStyle={{
											background: "var(--surface-raised)",
											border: "1px solid var(--border)",
											borderRadius: 8,
											color: "var(--text)",
										}}
									/>
									<Area
										type="monotone"
										dataKey="spend"
										stroke="var(--blue)"
										strokeWidth={2}
										fill="url(#spendFill)"
										activeDot={{ r: 4, fill: "var(--blue)" }}
									/>
								</AreaChart>
							</ResponsiveContainer>
						</div>
					)}
				</section>
				<section
					className="panel agents-panel"
					aria-labelledby="agents-heading"
				>
					<div className="panel-heading">
						<div>
							<h2 id="agents-heading">Top agents</h2>
							<p>By settled spend</p>
						</div>
						<NavLink className="text-link" to="/runs">
							View runs <ArrowUpRight size={13} />
						</NavLink>
					</div>
					{props.loading ? (
						<div className="skeleton list-skeleton" role="status">
							<span className="visually-hidden">Loading agents</span>
						</div>
					) : agents.length ? (
						<div className="agent-list">
							{agents.map(([name, amount], index) => (
								<div className="agent-row" key={name}>
									<div className={`agent-avatar agent-${index}`}>
										{name.slice(0, 1).toUpperCase()}
									</div>
									<div className="agent-info">
										<strong>{prettyName(name)}</strong>
										<span>
											{events.filter((event) => event.agentId === name).length}{" "}
											events
										</span>
									</div>
									<div className="agent-spend">
										{money(amount)}
										<div className="mini-track">
											<span
												style={{
													width: `${Math.min(100, (amount / (agents[0]?.[1] ?? 1)) * 100)}%`,
												}}
											/>
										</div>
									</div>
								</div>
							))}
						</div>
					) : (
						<EmptyState
							title="No agents yet"
							text="Agent names will appear after the first usage event."
						/>
					)}
				</section>
			</div>
			<section className="panel recent-panel">
				<div className="panel-heading">
					<div>
						<h2>Recent events</h2>
						<p>Latest activity from your workspace</p>
					</div>
					<NavLink className="text-link" to="/runs">
						All runs <ArrowUpRight size={13} />
					</NavLink>
				</div>
				<EventTable
					events={events.slice(0, 5)}
					loading={props.loading}
					emptyText="Waiting for your first event"
				/>
			</section>
		</>
	);
}

function MetricCard({
	title,
	value,
	detail,
	icon,
	tone,
}: {
	title: string;
	value: string;
	detail: string;
	icon: ReactNode;
	tone: string;
}) {
	return (
		<article className="metric-card">
			<div className="metric-top">
				<span>{title}</span>
				<div className={`metric-icon ${tone}`}>{icon}</div>
			</div>
			<strong className="metric-value">{value}</strong>
			<span className="metric-detail">{detail}</span>
		</article>
	);
}

function makeChartData(events: DashboardEvent[]) {
	const output = Array.from({ length: 7 }, (_, index) => {
		const date = new Date();
		date.setHours(0, 0, 0, 0);
		date.setDate(date.getDate() - (6 - index));
		return {
			key: date.toISOString().slice(0, 10),
			day: date.toLocaleDateString("en-US", { weekday: "short" }),
			spend: 0,
		};
	});
	for (const event of events) {
		if (event.type !== "settle") continue;
		const key = new Date(event.occurredAt).toISOString().slice(0, 10);
		const day = output.find((item) => item.key === key);
		if (day) day.spend += usd(event.costMicroUsd);
	}
	return output;
}

function ConnectPanel() {
	const snippet = `const API_KEY = process.env.AGENTGUARD_API_KEY;\nconst event = { eventId: crypto.randomUUID(), type: "settle", occurredAt: new Date().toISOString(), costMicroUsd: 1200, agentId: "support-agent" };\nawait fetch("http://localhost:8080/v1/events", {\n  method: "POST", headers: { authorization: \`Bearer \${API_KEY}\`, "content-type": "application/json" }, body: JSON.stringify([event]),\n});`;
	const [copied, setCopied] = useState(false);
	const copy = async () => {
		await navigator.clipboard.writeText(snippet);
		setCopied(true);
		window.setTimeout(() => setCopied(false), 1600);
	};
	return (
		<section className="connect-panel">
			<div className="connect-icon">
				<Activity size={18} />
			</div>
			<div className="connect-copy">
				<span className="eyebrow">FIRST EVENT</span>
				<h2>Connect your agent</h2>
				<p>Send a usage event to start building your spend history.</p>
				<pre>
					<code>{snippet}</code>
				</pre>
				<button
					type="button"
					className="button secondary small"
					onClick={() => void copy()}
				>
					{copied ? <Check size={14} /> : <Copy size={14} />}
					{copied ? "Copied" : "Copy snippet"}
				</button>
			</div>
			<div className="waiting-state">
				<span className="pulse-dot" />
				<span>Waiting for first event…</span>
			</div>
		</section>
	);
}

function RunsPage(props: PageProps) {
	const [selected, setSelected] = useState<string | null>(null);
	const grouped = useMemo(() => {
		const groups = new Map<string, DashboardEvent[]>();
		for (const item of props.events) {
			const key = item.runId ?? `event-${item.id}`;
			groups.set(key, [...(groups.get(key) ?? []), item]);
		}
		return [...groups.entries()]
			.map(([id, items]) => {
				const ordered = [...items].sort((a, b) =>
					a.occurredAt.localeCompare(b.occurredAt),
				);
				const startTime = ordered[0]?.occurredAt;
				const endTime = ordered.at(-1)?.occurredAt;
				const status = items.some((item) => item.type === "loop")
					? "loop-killed"
					: items.some((item) => item.type === "block")
						? "blocked"
						: items.some((item) => item.type === "error")
							? "failed"
							: items.some((item) => item.type === "warn")
								? "running"
								: "completed";
				return {
					id,
					items: ordered,
					status,
					cost: items
						.filter((item) => item.type === "settle")
						.reduce((sum, item) => sum + usd(item.costMicroUsd), 0),
					calls: items.filter(
						(item) => item.type === "settle" || item.type === "block",
					).length,
					duration:
						startTime && endTime
							? new Date(endTime).getTime() - new Date(startTime).getTime()
							: 0,
				};
			})
			.sort((a, b) =>
				(b.items.at(-1)?.occurredAt ?? "").localeCompare(
					a.items.at(-1)?.occurredAt ?? "",
				),
			);
	}, [props.events]);
	const active = grouped.find((run) => run.id === selected);
	return (
		<>
			<PageHeading
				eyebrow="ACTIVITY"
				title="Runs"
				description="Inspect each agent run and follow its spend event by event."
				action={
					<button
						type="button"
						className="button secondary"
						onClick={props.retry}
					>
						<RefreshCw size={14} /> Refresh data
					</button>
				}
			/>
			{props.error && <ErrorBanner message={props.error} retry={props.retry} />}
			<section className="panel runs-panel">
				<div className="panel-heading">
					<div>
						<h2>Recent runs</h2>
						<p>{grouped.length} runs in the current event window</p>
					</div>
					<button type="button" className="filter-button">
						<Search size={14} /> Filter <ChevronDown size={13} />
					</button>
				</div>
				{props.loading ? (
					<div className="skeleton table-skeleton" role="status">
						<span className="visually-hidden">Loading runs</span>
					</div>
				) : grouped.length === 0 ? (
					<EmptyState
						title="No runs recorded"
						text="Run activity will show up here once your agent reports events."
					/>
				) : (
					<div className="table-scroll">
						<table>
							<thead>
								<tr>
									<th>RUN</th>
									<th>STATUS</th>
									<th>COST</th>
									<th>CALLS</th>
									<th>LAST EVENT</th>
									<th>
										<span className="sr-only">Open run</span>
									</th>
								</tr>
							</thead>
							<tbody>
								{grouped.map((run) => (
									<tr
										key={run.id}
										className={selected === run.id ? "row-selected" : ""}
									>
										<td>
											<button
												type="button"
												className="run-link"
												onClick={() => setSelected(run.id)}
											>
												<span className="run-glyph">
													<Activity size={15} />
												</span>
												<span>
													<strong>{run.id}</strong>
													<small>
														{prettyName(
															run.items[0]?.agentId ?? "unknown-agent",
														)}
													</small>
												</span>
											</button>
										</td>
										<td>
											<StatusChip status={run.status} />
										</td>
										<td className="numeric">{money(run.cost)}</td>
										<td>{run.calls}</td>
										<td className="muted-cell">
											{relativeTime(run.items.at(-1)?.occurredAt)}
										</td>
										<td>
											<button
												type="button"
												className="icon-button row-open"
												aria-label={`View run ${run.id}`}
												onClick={() => setSelected(run.id)}
											>
												<ArrowUpRight size={15} />
											</button>
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				)}
			</section>
			{active && (
				<section
					className="panel timeline-panel"
					aria-labelledby="timeline-heading"
				>
					<div className="panel-heading">
						<div>
							<p className="eyebrow">RUN DETAIL</p>
							<h2 id="timeline-heading">{active.id}</h2>
							<p>
								{prettyName(active.items[0]?.agentId ?? "unknown-agent")} ·{" "}
								{active.items.length} events · {formatDuration(active.duration)}
							</p>
						</div>
						<button
							type="button"
							className="icon-button"
							aria-label="Close run details"
							onClick={() => setSelected(null)}
						>
							<X size={17} />
						</button>
					</div>
					<ol className="timeline">
						{active.items.map((event) => (
							<li key={event.id}>
								<span className={`timeline-dot ${event.type}`} />
								<div>
									<div className="timeline-title">
										<strong>
											{event.type === "error" && event.eventId.includes("loop")
												? "Loop detector stopped run"
												: eventTitle(event.type)}
										</strong>
										<time>
											{new Date(event.occurredAt).toLocaleTimeString([], {
												hour: "2-digit",
												minute: "2-digit",
											})}
										</time>
									</div>
									<p>
										{event.model ?? "Model not specified"}
										{event.inputTokens != null
											? ` · ${event.inputTokens.toLocaleString()} input tokens`
											: ""}
									</p>
								</div>
								<span className="numeric">
									{money(usd(event.costMicroUsd), 4)}
								</span>
							</li>
						))}
					</ol>
				</section>
			)}
		</>
	);
}

function BudgetsPage(props: PageProps) {
	const [open, setOpen] = useState(false);
	const [name, setName] = useState("");
	const [scope, setScope] = useState<Budget["scope"]>("agent");
	const [limit, setLimit] = useState("10");
	const [warnAt, setWarnAt] = useState("80");
	const [periodWindow, setWindow] = useState<Budget["window"]>("month");
	const [action, setAction] = useState<Budget["action"]>("block");
	const submit = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		props.setBudgets((current) => [
			...current,
			{
				id: crypto.randomUUID(),
				name: name.trim(),
				scope,
				limitUsd: Number(limit),
				usedUsd: 0,
				warnAt: Number(warnAt) / 100,
				window: periodWindow,
				action,
			},
		]);
		setName("");
		setLimit("10");
		setOpen(false);
		props.setToast("Budget saved in this browser.");
	};
	const remove = (id: string) => {
		if (globalThis.confirm("Remove this dashboard budget?"))
			props.setBudgets((items) => items.filter((budget) => budget.id !== id));
	};
	return (
		<>
			<PageHeading
				eyebrow="GUARDRAILS"
				title="Budgets"
				description="Set spend thresholds and see how close each scope is to its limit."
				action={
					<button
						type="button"
						className="button primary"
						onClick={() => setOpen(!open)}
					>
						<Plus size={16} /> New budget
					</button>
				}
			/>
			<div className="notice-banner">
				<span className="notice-icon">
					<CircleHelp size={15} />
				</span>
				<p>
					Dashboard budgets are local drafts in this stage. Enforcement remains
					in your AgentGuard SDK configuration.
				</p>
				<NavLink to="/settings">
					See SDK setup <ArrowUpRight size={13} />
				</NavLink>
			</div>
			{open && (
				<section className="panel form-panel">
					<div className="panel-heading">
						<div>
							<h2>Create budget</h2>
							<p>Define a local tracking threshold.</p>
						</div>
						<button
							type="button"
							className="icon-button"
							aria-label="Close create budget form"
							onClick={() => setOpen(false)}
						>
							<X size={16} />
						</button>
					</div>
					<form onSubmit={submit} className="budget-form">
						<label>
							Budget name
							<input
								required
								maxLength={60}
								value={name}
								onChange={(e) => setName(e.target.value)}
								placeholder="e.g. Support agent"
							/>
						</label>
						<label>
							Scope
							<select
								value={scope}
								onChange={(e) => setScope(e.target.value as Budget["scope"])}
							>
								<option value="global">Workspace</option>
								<option value="customer">Customer</option>
								<option value="agent">Agent</option>
								<option value="run">Run</option>
							</select>
						</label>
						<label>
							Limit (USD)
							<input
								required
								type="number"
								min="0.01"
								step="0.01"
								value={limit}
								onChange={(e) => setLimit(e.target.value)}
							/>
						</label>
						<label>
							Window
							<select
								value={periodWindow}
								onChange={(e) => setWindow(e.target.value as Budget["window"])}
							>
								<option value="perRun">Per run</option>
								<option value="day">Daily</option>
								<option value="month">Monthly</option>
							</select>
						</label>
						<label>
							Warn at (%)
							<input
								required
								type="number"
								min="1"
								max="100"
								value={warnAt}
								onChange={(e) => setWarnAt(e.target.value)}
							/>
						</label>
						<label>
							When exceeded
							<select
								value={action}
								onChange={(e) => setAction(e.target.value as Budget["action"])}
							>
								<option value="block">Block request</option>
								<option value="warn">Warn only</option>
							</select>
						</label>
						<div className="form-actions">
							<button
								type="button"
								className="button secondary"
								onClick={() => setOpen(false)}
							>
								Cancel
							</button>
							<button type="submit" className="button primary">
								<Check size={15} /> Save budget
							</button>
						</div>
					</form>
				</section>
			)}
			<section className="budget-list" aria-label="Budget list">
				{props.budgets.length === 0 ? (
					<section className="panel">
						<EmptyState
							title="No budgets yet"
							text="Create a budget draft to track a workspace, agent, customer, or run."
							action={
								<button
									type="button"
									className="button primary small"
									onClick={() => setOpen(true)}
								>
									<Plus size={14} /> Create budget
								</button>
							}
						/>
					</section>
				) : (
					props.budgets.map((budget) => (
						<BudgetCard
							key={budget.id}
							budget={budget}
							onDelete={() => remove(budget.id)}
						/>
					))
				)}
			</section>
		</>
	);
}

function BudgetCard({
	budget,
	onDelete,
}: {
	budget: Budget;
	onDelete: () => void;
}) {
	const ratio = budget.usedUsd / budget.limitUsd;
	const tone =
		ratio >= 1 ? "danger" : ratio >= budget.warnAt ? "warning" : "normal";
	return (
		<article className="panel budget-card">
			<div className="budget-card-top">
				<div className="budget-leading">
					<div className="budget-symbol">
						<Gauge size={17} />
					</div>
					<div>
						<h2>{budget.name}</h2>
						<p>
							{prettyName(budget.scope)} scope <span>·</span>{" "}
							{budget.window === "perRun"
								? "Per run"
								: budget.window === "day"
									? "Daily"
									: "Monthly"}
						</p>
					</div>
				</div>
				<div className="budget-card-actions">
					<StatusChip
						status={budget.action === "block" ? "enforced" : "warn"}
					/>
					<button
						type="button"
						className="icon-button danger-hover"
						aria-label={`Delete ${budget.name}`}
						onClick={onDelete}
					>
						<Trash2 size={15} />
					</button>
				</div>
			</div>
			<div className="budget-amount-line">
				<strong>{money(budget.usedUsd)}</strong>
				<span>of {money(budget.limitUsd)}</span>
				<span className="budget-percent">{Math.round(ratio * 100)}%</span>
			</div>
			<div
				className={`progress-track ${tone}`}
				role="progressbar"
				aria-label={`${budget.name} usage`}
				aria-valuemin={0}
				aria-valuemax={100}
				aria-valuenow={Math.min(100, Math.round(ratio * 100))}
			>
				<span style={{ width: `${Math.min(100, ratio * 100)}%` }} />
			</div>
			<div className="budget-foot">
				<span>Warning at {Math.round(budget.warnAt * 100)}%</span>
				<span>
					{budget.scope === "global"
						? "All workspace agents"
						: `${prettyName(budget.scope)} limit`}
				</span>
			</div>
		</article>
	);
}

function AlertsPage(props: PageProps) {
	const [open, setOpen] = useState(false);
	const [name, setName] = useState("");
	const [channel, setChannel] = useState<AlertRule["channel"]>("Slack");
	const [destination, setDestination] = useState("");
	const [threshold, setThreshold] = useState("10");
	const [preview, setPreview] = useState("");
	const submit = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		props.setAlerts((items) => [
			...items,
			{
				id: crypto.randomUUID(),
				name: name.trim(),
				channel,
				destination: destination.trim(),
				thresholdUsd: Number(threshold),
				enabled: true,
			},
		]);
		setName("");
		setDestination("");
		setOpen(false);
		props.setToast("Alert rule saved in this browser.");
	};
	return (
		<>
			<PageHeading
				eyebrow="NOTIFICATIONS"
				title="Alerts"
				description="Keep local alert drafts here; configure active SDK event filters from Settings."
				action={
					<button
						type="button"
						className="button primary"
						onClick={() => setOpen(!open)}
					>
						<Plus size={16} /> New alert rule
					</button>
				}
			/>
			<div className="notice-banner">
				<span className="notice-icon">
					<CircleHelp size={15} />
				</span>
				<p>
					These rules are local drafts. Configure a debounced SDK notifier in
					Settings to send Slack, email, or webhook alerts from your agent.
				</p>
				<NavLink to="/settings" className="text-link">
					SDK setup <ArrowUpRight size={13} />
				</NavLink>
			</div>
			{preview && (
				<div className="inline-success" role="status">
					<Check size={15} />
					{preview}
					<button
						type="button"
						aria-label="Dismiss preview"
						onClick={() => setPreview("")}
					>
						<X size={14} />
					</button>
				</div>
			)}
			{open && (
				<section className="panel form-panel">
					<div className="panel-heading">
						<div>
							<h2>New alert rule</h2>
							<p>Set a delivery target and spend threshold.</p>
						</div>
						<button
							type="button"
							className="icon-button"
							aria-label="Close alert form"
							onClick={() => setOpen(false)}
						>
							<X size={16} />
						</button>
					</div>
					<form onSubmit={submit} className="budget-form">
						<label>
							Rule name
							<input
								required
								maxLength={60}
								value={name}
								onChange={(e) => setName(e.target.value)}
								placeholder="e.g. Budget nearly reached"
							/>
						</label>
						<label>
							Channel
							<select
								value={channel}
								onChange={(e) =>
									setChannel(e.target.value as AlertRule["channel"])
								}
							>
								<option>Slack</option>
								<option>Email</option>
								<option>Webhook</option>
							</select>
						</label>
						<label className="span-two">
							Destination
							<input
								required
								maxLength={200}
								value={destination}
								onChange={(e) => setDestination(e.target.value)}
								placeholder={
									channel === "Email"
										? "team@example.com"
										: channel === "Slack"
											? "#alerts"
											: "https://…"
								}
							/>
						</label>
						<label>
							Notify when spend reaches
							<input
								required
								type="number"
								min="0.01"
								step="0.01"
								value={threshold}
								onChange={(e) => setThreshold(e.target.value)}
							/>
						</label>
						<div className="form-actions">
							<button
								type="button"
								className="button secondary"
								onClick={() => setOpen(false)}
							>
								Cancel
							</button>
							<button type="submit" className="button primary">
								<Check size={15} /> Save rule
							</button>
						</div>
					</form>
				</section>
			)}
			<section className="panel alert-list-panel">
				<div className="panel-heading">
					<div>
						<h2>Alert rules</h2>
						<p>
							{props.alerts.filter((item) => item.enabled).length} local drafts
						</p>
					</div>
				</div>
				{props.alerts.length === 0 ? (
					<EmptyState
						title="No alert rules yet"
						text="Create a rule draft to choose a channel and threshold."
						action={
							<button
								type="button"
								className="button secondary small"
								onClick={() => setOpen(true)}
							>
								<Plus size={14} /> Add first rule
							</button>
						}
					/>
				) : (
					<div className="table-scroll">
						<table>
							<thead>
								<tr>
									<th>RULE</th>
									<th>CHANNEL</th>
									<th>THRESHOLD</th>
									<th>STATUS</th>
									<th>ACTIONS</th>
								</tr>
							</thead>
							<tbody>
								{props.alerts.map((rule) => (
									<tr key={rule.id}>
										<td>
											<strong>{rule.name}</strong>
											<small className="table-subline">
												{rule.destination}
											</small>
										</td>
										<td>
											<span className="channel-label">
												<AlertTriangle size={14} />
												{rule.channel}
											</span>
										</td>
										<td>{money(rule.thresholdUsd)}</td>
										<td>
											<StatusChip status={rule.enabled ? "draft" : "paused"} />
										</td>
										<td>
											<div className="row-actions">
												<button
													type="button"
													className="button secondary tiny"
													onClick={() =>
														setPreview(
															`Preview ready for ${rule.channel} · ${rule.destination}. No message was sent.`,
														)
													}
												>
													Preview alert
												</button>
												<button
													type="button"
													className="icon-button danger-hover"
													aria-label={`Delete ${rule.name}`}
													onClick={() => {
														if (globalThis.confirm("Delete this alert rule?"))
															props.setAlerts((items) =>
																items.filter((item) => item.id !== rule.id),
															);
													}}
												>
													<Trash2 size={14} />
												</button>
											</div>
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
				)}
			</section>
			<section className="panel delivery-panel">
				<div className="panel-heading">
					<div>
						<h2>Delivery log</h2>
						<p>Recent notification attempts</p>
					</div>
					<span className="stage-pill">SDK SIDE</span>
				</div>
				<EmptyState
					title="No deliveries yet"
					text="This dashboard does not receive delivery logs. The SDK reports send failures through its onError callback."
				/>
			</section>
		</>
	);
}

function SettingsPage(props: PageProps) {
	const [newKey, setNewKey] = useState("");
	const [newUrl, setNewUrl] = useState(props.apiUrl);
	const [toast, setToast] = useState("");
	const snippet = `const events = new GuardEvents();\nconst reporter = createCloudReporter({ apiKey: process.env.AGENTGUARD_API_KEY });\nreporter.attach(events);\nconst alerts = createAlertNotifier(events, {\n  targets: [{ type: "slack", webhookUrl: process.env.AGENTGUARD_SLACK_WEBHOOK, events: ["block", "loop"], debounceMs: 30_000 }],\n});\nconst guard = createGuard({ budgets: [{ scope: "global", limit: 25 }], events });\nconst loops = new LoopDetector({ events, maxCalls: 100 });`;
	const copy = async (value: string) => {
		await navigator.clipboard.writeText(value);
		setToast("Copied to clipboard.");
		window.setTimeout(() => setToast(""), 2_000);
	};
	const reconnect = async (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		try {
			const result = await fetch(
				`${newUrl.replace(/\/$/, "")}/v1/events?limit=1`,
				{ headers: { authorization: `Bearer ${newKey}` } },
			);
			if (!result.ok) throw new Error("The API key could not be verified.");
			props.signInApi(newKey, newUrl);
			setToast("Workspace connection updated.");
		} catch (error) {
			setToast(error instanceof Error ? error.message : "Connection failed.");
		}
	};
	return (
		<>
			<PageHeading
				eyebrow="CONFIGURATION"
				title="API keys & settings"
				description="Manage the dashboard connection and copy a starter snippet for your agent."
			/>
			<div className="settings-grid">
				<section className="panel settings-panel">
					<div className="panel-heading">
						<div>
							<h2>Workspace connection</h2>
							<p>API keys are held in this browser session only.</p>
						</div>
						<span
							className={
								props.workspace === "api" ? "connected-pill" : "demo-pill"
							}
						>
							<span />
							{props.workspace === "api" ? "CONNECTED" : "DEMO"}
						</span>
					</div>
					<div className="key-display">
						<div className="key-symbol">
							<KeyRound size={17} />
						</div>
						<div>
							<span>Active key</span>
							<strong>
								{props.apiKey
									? `ag_live_••••••${props.apiKey.slice(-6)}`
									: "No key · demo workspace"}
							</strong>
						</div>
						<span className="key-lock">
							<ShieldCheck size={15} /> Private session
						</span>
					</div>
					<form className="connection-form" onSubmit={reconnect}>
						<label>
							API endpoint
							<input
								type="url"
								required
								value={newUrl}
								onChange={(e) => setNewUrl(e.target.value)}
							/>
						</label>
						<label>
							Replace API key
							<input
								type="password"
								autoComplete="new-password"
								placeholder="Paste a new workspace key"
								value={newKey}
								onChange={(e) => setNewKey(e.target.value)}
							/>
						</label>
						<button
							type="submit"
							className="button secondary"
							disabled={!newKey}
						>
							<RefreshCw size={14} /> Verify & connect
						</button>
					</form>
					{toast && (
						<p className="inline-note" role="status">
							{toast}
						</p>
					)}
				</section>
				<section className="panel settings-panel">
					<div className="panel-heading">
						<div>
							<h2>Create or revoke keys</h2>
							<p>Use the server CLI for key lifecycle operations.</p>
						</div>
						<span className="stage-pill">SERVER TOOLING</span>
					</div>
					<div className="instruction-card">
						<p>Issue a key once from the server package:</p>
						<code>
							$env:TENANT_ID = "&lt;tenant UUID&gt;"; npm --prefix apps/server
							run create-key
						</code>
						<button
							type="button"
							className="button secondary tiny"
							onClick={() =>
								void copy(
									'$env:TENANT_ID = "<tenant UUID>"; npm --prefix apps/server run create-key',
								)
							}
						>
							<Copy size={13} /> Copy command
						</button>
					</div>
					<div className="instruction-card revoke">
						<p>
							Revoke a key by setting <code>revoked_at</code> in{" "}
							<code>api_keys</code>. The plaintext key is never stored, so it
							cannot be recovered.
						</p>
						<span className="muted-note">
							Self-service key management arrives with hosted account auth.
						</span>
					</div>
				</section>
				<section className="panel settings-panel snippet-panel">
					<div className="panel-heading">
						<div>
							<h2>Connect your agent</h2>
							<p>
								Send sanitized usage telemetry and debounce alerts outside the
								enforcement path.
							</p>
						</div>
						<button
							type="button"
							className="button secondary tiny"
							onClick={() => void copy(snippet)}
						>
							<Copy size={13} /> Copy snippet
						</button>
					</div>
					<pre>
						<code>{`import { createAlertNotifier, createCloudReporter, createGuard, GuardEvents, LoopDetector } from "@awsaqh/agentguard-core";\n\n${snippet}`}</code>
					</pre>
					<div className="safe-note">
						<ShieldCheck size={15} />
						<span>
							Telemetry queues in memory and flushes in the background. Keep
							alert credentials in your agent's environment.
						</span>
					</div>
				</section>
				<section className="panel settings-panel preferences-panel">
					<div className="panel-heading">
						<div>
							<h2>Project preferences</h2>
							<p>Display and session defaults.</p>
						</div>
					</div>
					<div className="preference-row">
						<div>
							<strong>Color theme</strong>
							<span>Choose the dashboard appearance.</span>
						</div>
						<span className="preference-state">System theme override</span>
					</div>
					<div className="preference-row">
						<div>
							<strong>Data refresh</strong>
							<span>
								{props.workspace === "api"
									? "Events refresh every 30 seconds."
									: "Demo data is fixed for this session."}
							</span>
						</div>
						<span className="preference-state">
							{props.workspace === "api" ? "30 sec" : "Demo"}
						</span>
					</div>
				</section>
			</div>
		</>
	);
}

function EventTable({
	events,
	loading,
	emptyText,
}: {
	events: DashboardEvent[];
	loading: boolean;
	emptyText: string;
}) {
	if (loading)
		return (
			<div className="skeleton table-skeleton" role="status">
				<span className="visually-hidden">Loading events</span>
			</div>
		);
	if (events.length === 0)
		return (
			<EmptyState
				title={emptyText}
				text="Events appear after your agent connects to AgentGuard."
			/>
		);
	return (
		<div className="table-scroll">
			<table>
				<thead>
					<tr>
						<th>EVENT</th>
						<th>AGENT / RUN</th>
						<th>MODEL</th>
						<th>STATUS</th>
						<th>COST</th>
						<th>TIME</th>
					</tr>
				</thead>
				<tbody>
					{events.map((event) => (
						<tr key={`${event.id}-${event.eventId}`}>
							<td>
								<div className="event-name">
									<span className={`event-marker ${event.type}`} />
									{eventTitle(event.type)}
								</div>
							</td>
							<td>
								<strong>{prettyName(event.agentId ?? "unknown")}</strong>
								<small className="table-subline">
									{event.runId ?? "No run ID"}
								</small>
							</td>
							<td className="muted-cell">{event.model ?? "—"}</td>
							<td>
								<StatusChip
									status={
										event.type === "settle"
											? "completed"
											: event.type === "loop"
												? "loop-killed"
												: event.type === "error"
													? "failed"
													: event.type === "block"
														? "blocked"
														: "warn"
									}
								/>
							</td>
							<td className="numeric">{money(usd(event.costMicroUsd), 4)}</td>
							<td className="muted-cell">{relativeTime(event.occurredAt)}</td>
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}

function StatusChip({ status }: { status: string }) {
	const labels: Record<string, string> = {
		"loop-killed": "Loop killed",
		completed: "Completed",
		blocked: "Blocked",
		running: "Running",
		failed: "Failed",
		enforced: "Enforced",
		warn: "Warn only",
		active: "Active",
		paused: "Paused",
		draft: "Local draft",
	};
	return (
		<span className={`status-chip ${status.replaceAll(" ", "-")}`}>
			<span />
			{labels[status] ?? status}
		</span>
	);
}

function ErrorBanner({
	message,
	retry,
}: {
	message: string;
	retry: () => void;
}) {
	return (
		<div className="error-banner" role="alert">
			<AlertTriangle size={16} />
			<span>{message}</span>
			<button type="button" className="button secondary tiny" onClick={retry}>
				Try again
			</button>
		</div>
	);
}

function EmptyState({
	title,
	text,
	action,
}: {
	title: string;
	text: string;
	action?: ReactNode;
}) {
	return (
		<div className="empty-state">
			<div className="empty-icon">
				<Activity size={17} />
			</div>
			<strong>{title}</strong>
			<p>{text}</p>
			{action}
		</div>
	);
}

function prettyName(value: string): string {
	return value
		.replaceAll(/[-_]/g, " ")
		.replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function eventTitle(type: EventKind): string {
	return type === "settle"
		? "Call settled"
		: type === "loop"
			? "Loop stopped"
			: type === "block"
				? "Call blocked"
				: type === "warn"
					? "Budget warning"
					: "Run error";
}

function relativeTime(value?: string): string {
	if (!value) return "—";
	const minutes = Math.max(
		0,
		Math.floor((Date.now() - new Date(value).getTime()) / 60_000),
	);
	if (minutes < 1) return "Just now";
	if (minutes < 60) return `${minutes}m ago`;
	const hours = Math.floor(minutes / 60);
	return hours < 24 ? `${hours}h ago` : `${Math.floor(hours / 24)}d ago`;
}

function formatDuration(milliseconds: number): string {
	if (milliseconds < 1000) return `${Math.max(0, milliseconds)}ms`;
	return `${(milliseconds / 1000).toFixed(1)}s`;
}

function App() {
	return (
		<QueryClientProvider client={queryClient}>
			<BrowserRouter>
				<AppRoot />
			</BrowserRouter>
		</QueryClientProvider>
	);
}

const rootElement = document.getElementById("root");
if (!rootElement) throw new Error("Dashboard root element was not found.");
createRoot(rootElement).render(<App />);
