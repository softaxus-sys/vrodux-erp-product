import * as React from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  TrendingUp, TrendingDown, Minus, AlertTriangle, Flame, Phone, CalendarClock, Users, Target,
  DollarSign, Briefcase, Loader2, ArrowRight, CheckCircle2, Clock,
} from "lucide-react";
import { cn, formatCurrency } from "@/lib/utils";
import { useCrmOverview } from "@/hooks/crm/use-crm";
import { useCurrency } from "@/hooks/use-currency";
import { sourceLabel, type CrmOverviewDto, type CrmOverviewLead } from "@/lib/crm/crm.api";

// ── Date ranges ──────────────────────────────────────────────────────────────
// Computed from today, never hard-coded: a fixed range goes stale the day after it is written.

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

type PresetKey = "today" | "7d" | "30d" | "month" | "lastMonth" | "90d" | "year";
function presetRange(key: PresetKey): { from: string; to: string } {
  const now = new Date();
  switch (key) {
    case "today":     return { from: iso(now), to: iso(now) };
    case "7d":        return { from: iso(addDays(now, -6)), to: iso(now) };
    case "30d":       return { from: iso(addDays(now, -29)), to: iso(now) };
    case "90d":       return { from: iso(addDays(now, -89)), to: iso(now) };
    case "month":     return { from: iso(new Date(now.getFullYear(), now.getMonth(), 1)), to: iso(now) };
    case "lastMonth": return { from: iso(new Date(now.getFullYear(), now.getMonth() - 1, 1)), to: iso(new Date(now.getFullYear(), now.getMonth(), 0)) };
    case "year":      return { from: iso(new Date(now.getFullYear(), 0, 1)), to: iso(now) };
  }
}
const PRESET_KEYS: PresetKey[] = ["today", "7d", "30d", "month", "lastMonth", "90d", "year"];

const shortDate = (d: string) =>
  new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });

/** Every label goes through here so a missing translation falls back to English, never to a raw key. */
function useTT() {
  const { t } = useTranslation("crm");
  return (k: string, en: string, o?: Record<string, unknown>) => t(`dashboard.v2.${k}`, { defaultValue: en, ...o });
}

// ── Small pieces ─────────────────────────────────────────────────────────────

/** % change vs the previous period. Direction is shown by arrow AND sign, never colour alone. */
function Delta({ now, prev }: { now: number; prev: number }) {
  const tt = useTT();
  if (prev === 0 && now === 0) return <span className="text-[11px] text-muted-foreground">{tt("noChange", "No change")}</span>;
  if (prev === 0) return <span className="text-[11px] font-medium text-muted-foreground">{tt("newThisPeriod", "New this period")}</span>;
  const pct = Math.round(((now - prev) / prev) * 100);
  if (pct === 0) return <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground"><Minus className="h-3 w-3" />{tt("noChange", "No change")}</span>;
  const up = pct > 0;
  const Icon = up ? TrendingUp : TrendingDown;
  return (
    <span className={cn("inline-flex items-center gap-1 text-[11px] font-semibold", up ? "text-success" : "text-destructive")}>
      <Icon className="h-3 w-3" />{up ? "+" : ""}{pct}%
      <span className="font-normal text-muted-foreground">{tt("vsPrev", "vs previous")}</span>
    </span>
  );
}

function Tile({ icon: Icon, label, value, foot, tone = "primary", to }: {
  icon: React.ElementType; label: string; value: React.ReactNode; foot?: React.ReactNode;
  tone?: "primary" | "success" | "warning" | "danger" | "muted"; to?: string;
}) {
  const toneCls = {
    primary: "bg-primary/10 text-primary", success: "bg-success/10 text-success",
    warning: "bg-warning/10 text-warning", danger: "bg-destructive/10 text-destructive", muted: "bg-muted text-muted-foreground",
  }[tone];
  const body = (
    <div className="bg-card border border-border rounded-xl p-4 h-full min-w-0 transition-colors hover:border-primary/30">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <span className={cn("h-7 w-7 rounded-lg flex items-center justify-center shrink-0", toneCls)}><Icon className="h-4 w-4" /></span>
        <span className="truncate">{label}</span>
      </div>
      <p className="text-2xl font-bold leading-tight mt-2 truncate tabular-nums" title={typeof value === "string" ? value : undefined}>{value}</p>
      <div className="mt-1 min-h-[16px]">{foot}</div>
    </div>
  );
  return to ? <Link to={to} className="block min-w-0">{body}</Link> : body;
}

function Card({ title, sub, action, children, className }: {
  title: string; sub?: string; action?: React.ReactNode; children: React.ReactNode; className?: string;
}) {
  return (
    <section className={cn("bg-card border border-border rounded-xl p-5 min-w-0", className)}>
      <div className="flex items-start justify-between gap-3 mb-4">
        <div className="min-w-0">
          <h3 className="text-sm font-bold">{title}</h3>
          {sub && <p className="text-xs text-muted-foreground mt-0.5">{sub}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="text-xs text-muted-foreground py-6 text-center">{text}</p>;
}

// ── Trend chart ──────────────────────────────────────────────────────────────
// One axis, two counts in the same unit: new leads as bars, conversions as a line over them.

function TrendChart({ data, unit }: { data: CrmOverviewDto["trend"]; unit: "day" | "week" }) {
  const tt = useTT();
  const [hover, setHover] = React.useState<number | null>(null);

  const max = Math.max(1, ...data.map(p => Math.max(p.newLeads, p.converted)));
  const n = data.length;
  const x = (i: number) => (n === 1 ? 50 : ((i + 0.5) / n) * 100);
  const y = (v: number) => 100 - (v / max) * 100;
  const line = data.map((p, i) => `${x(i)},${y(p.converted)}`).join(" ");
  const total = data.reduce((s, p) => s + p.newLeads, 0);
  const totalConv = data.reduce((s, p) => s + p.converted, 0);
  const hp = hover != null ? data[hover] : null;

  if (total === 0 && totalConv === 0) return <Empty text={tt("noLeadsPeriod", "No leads in this period.")} />;

  return (
    <div>
      <div className="flex items-center gap-4 text-xs text-muted-foreground mb-3">
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-primary/70" />{tt("newLeads", "New leads")} <b className="text-foreground tabular-nums">{total}</b></span>
        <span className="inline-flex items-center gap-1.5"><span className="h-0.5 w-4 bg-success rounded" />{tt("converted", "Converted")} <b className="text-foreground tabular-nums">{totalConv}</b></span>
      </div>

      <div className="relative h-48" onMouseLeave={() => setHover(null)}>
        <div className="absolute inset-0 flex flex-col justify-between pointer-events-none">
          {[0, 1, 2].map(i => <div key={i} className="border-t border-border/50" />)}
        </div>
        <span className="absolute -top-2 start-0 text-[10px] text-muted-foreground tabular-nums bg-card pe-1">{max}</span>

        <div className="absolute inset-0 flex items-end gap-[2px]">
          {data.map((p, i) => (
            <div key={p.date} className="flex-1 h-full flex items-end min-w-0" onMouseEnter={() => setHover(i)}>
              <div className={cn("w-full rounded-t-[4px] transition-colors", hover === i ? "bg-primary" : "bg-primary/70")}
                style={{ height: `${(p.newLeads / max) * 100}%`, minHeight: p.newLeads > 0 ? 2 : 0 }} />
            </div>
          ))}
        </div>

        {totalConv > 0 && (
          <svg className="absolute inset-0 w-full h-full overflow-visible pointer-events-none" viewBox="0 0 100 100" preserveAspectRatio="none">
            <polyline points={line} fill="none" stroke="hsl(var(--success))" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
          </svg>
        )}

        {hp && hover != null && (
          <div className="absolute z-10 -translate-x-1/2 bg-popover text-popover-foreground border border-border rounded-lg shadow-lg px-3 py-2 text-xs pointer-events-none whitespace-nowrap"
            style={{ left: `${Math.min(88, Math.max(12, x(hover)))}%`, top: 0 }}>
            <p className="font-semibold">{unit === "week" ? tt("weekOf", "Week of {{d}}", { d: shortDate(hp.date) }) : shortDate(hp.date)}</p>
            <p>{tt("newLeads", "New leads")}: <b className="tabular-nums">{hp.newLeads}</b></p>
            <p>{tt("converted", "Converted")}: <b className="tabular-nums">{hp.converted}</b></p>
            {hp.wonDeals > 0 && <p>{tt("dealsWon", "Deals won")}: <b className="tabular-nums">{hp.wonDeals}</b></p>}
          </div>
        )}
      </div>
      <div className="flex justify-between text-[10px] text-muted-foreground mt-1.5">
        <span>{shortDate(data[0].date)}</span>
        {n > 2 && <span>{shortDate(data[Math.floor(n / 2)].date)}</span>}
        <span>{shortDate(data[n - 1].date)}</span>
      </div>
    </div>
  );
}

// ── Main view ────────────────────────────────────────────────────────────────

type AttentionTab = "hot" | "first" | "tasks";

export function CrmDashboardView() {
  const { t } = useTranslation("crm");
  const tt = useTT();
  const CUR = useCurrency();

  const [preset, setPreset] = React.useState<PresetKey | "custom">("30d");
  const [range, setRange] = React.useState(() => presetRange("30d"));
  const [tab, setTab] = React.useState<AttentionTab>("hot");

  const { data, isLoading, error, refetch, isFetching } = useCrmOverview(range.from, range.to);

  const pick = (k: PresetKey) => { setPreset(k); setRange(presetRange(k)); };

  if (isLoading) {
    return <div className="p-12 flex justify-center text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" /></div>;
  }

  // A failed request must read as a failure, not as a dashboard that is still "loading".
  if (error || !data) {
    return (
      <div className="p-12 text-center">
        <AlertTriangle className="h-8 w-8 text-destructive/60 mx-auto mb-3" />
        <p className="text-sm font-semibold">{tt("loadFailed", "Couldn't load the CRM dashboard.")}</p>
        <p className="text-xs text-muted-foreground mt-1 max-w-md mx-auto break-words">{(error as Error)?.message}</p>
        <button onClick={() => refetch()} disabled={isFetching}
          className="mt-4 rounded-lg border border-border px-3 py-1.5 text-xs font-medium hover:bg-muted/40 disabled:opacity-50">
          {tt("retry", "Try again")}
        </button>
      </div>
    );
  }

  const k = data.kpis;
  const maxFunnel = Math.max(1, ...data.funnel.map(f => f.count));
  const maxStageVal = Math.max(1, ...data.openPipeline.map(p => p.value));
  const maxSource = Math.max(1, ...data.sources.map(s => s.leads));
  const forecastTotal = Math.max(1, data.forecast.reduce((s, f) => s + f.value, 0));
  const shade = (i: number) => (i === 0 ? "bg-primary" : i === 1 ? "bg-primary/60" : "bg-primary/30");

  return (
    <div className="space-y-5">
      {/* Header + range */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <TrendingUp className="h-6 w-6 text-primary" />
          <div>
            <h1 className="text-2xl font-bold">{t("dashboard.title")}</h1>
            <p className="text-xs text-muted-foreground mt-0.5">
              {shortDate(data.period.from)} – {shortDate(data.period.to)} · {tt("daysCompared", "{{n}} days, compared with the {{n}} before", { n: data.period.days })}
              {isFetching && <Loader2 className="inline h-3 w-3 animate-spin ms-2" />}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {PRESET_KEYS.map(key => (
            <button key={key} onClick={() => pick(key)}
              className={cn("px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors",
                preset === key ? "bg-primary text-primary-foreground border-primary" : "border-border text-muted-foreground hover:text-foreground hover:bg-muted/40")}>
              {tt(`preset.${key}`, key)}
            </button>
          ))}
          <input type="date" value={range.from} max={range.to} aria-label={tt("from", "From")}
            onChange={e => { if (e.target.value) { setPreset("custom"); setRange(r => ({ ...r, from: e.target.value })); } }}
            className="h-8 rounded-lg border border-border bg-card px-2 text-xs" />
          <span className="text-xs text-muted-foreground">–</span>
          <input type="date" value={range.to} min={range.from} aria-label={tt("to", "To")}
            onChange={e => { if (e.target.value) { setPreset("custom"); setRange(r => ({ ...r, to: e.target.value })); } }}
            className="h-8 rounded-lg border border-border bg-card px-2 text-xs" />
        </div>
      </div>

      {/* Alert strip: the things that cost money if ignored */}
      {(k.overdueTasks > 0 || k.needFirstContact > 0) && (
        <div className="flex flex-wrap gap-2">
          {k.needFirstContact > 0 && (
            <button onClick={() => setTab("first")} className="inline-flex items-center gap-2 rounded-xl bg-warning/10 text-warning px-4 py-2 text-sm font-medium hover:bg-warning/15">
              <Phone className="h-4 w-4" />{tt("alertFirst", "{{n}} new leads waiting over a day for a first contact", { n: k.needFirstContact })}
            </button>
          )}
          {k.overdueTasks > 0 && (
            <button onClick={() => setTab("tasks")} className="inline-flex items-center gap-2 rounded-xl bg-destructive/10 text-destructive px-4 py-2 text-sm font-medium hover:bg-destructive/15">
              <AlertTriangle className="h-4 w-4" />{t("dashboard.overdueTasks", { count: k.overdueTasks })}
            </button>
          )}
        </div>
      )}

      {/* KPI tiles */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        <Tile icon={Users} label={tt("kpi.newLeads", "New leads")} value={k.newLeads} to="/crm/leads"
          foot={<Delta now={k.newLeads} prev={k.prevNewLeads} />} />
        <Tile icon={CheckCircle2} label={tt("kpi.converted", "Converted")} value={k.converted} tone="success"
          foot={<span className="text-[11px] text-muted-foreground">{tt("kpi.convRate", "{{p}}% of new leads", { p: k.conversionRate })}</span>} />
        <Tile icon={DollarSign} label={tt("kpi.wonRevenue", "Won revenue")} value={formatCurrency(k.wonValue, CUR)} tone="success" to="/crm/pipeline"
          foot={<Delta now={k.wonValue} prev={k.prevWonValue} />} />
        <Tile icon={Target} label={tt("kpi.winRate", "Win rate")} value={`${k.winRate}%`} tone="warning"
          foot={<span className="text-[11px] text-muted-foreground">{tt("kpi.wonLost", "{{w}} won · {{l}} lost", { w: k.wonDeals, l: k.lostDeals })}</span>} />
        <Tile icon={Briefcase} label={tt("kpi.openPipeline", "Open pipeline")} value={formatCurrency(k.openPipelineValue, CUR)} to="/crm/pipeline"
          foot={<span className="text-[11px] text-muted-foreground">{tt("kpi.weighted", "{{v}} weighted · {{n}} deals", { v: formatCurrency(k.weightedForecast, CUR), n: k.openDeals })}</span>} />
        <Tile icon={Flame} label={tt("kpi.hot", "Hot leads")} value={k.hotLeads} tone={k.hotLeads > 0 ? "danger" : "muted"} to="/crm/leads"
          foot={<span className="text-[11px] text-muted-foreground">{tt("kpi.ofOpen", "of {{n}} open leads", { n: k.openLeads })}</span>} />
      </div>

      {/* Trend + funnel */}
      <div className="grid lg:grid-cols-3 gap-5">
        <Card className="lg:col-span-2" title={tt("trendTitle", "Lead flow")}
          sub={data.period.bucketUnit === "week" ? tt("perWeek", "Per week") : tt("perDay", "Per day")}>
          <TrendChart data={data.trend} unit={data.period.bucketUnit} />
        </Card>

        <Card title={tt("funnelTitle", "Where this period's leads are now")} sub={tt("funnelSub", "Leads created in the period, by current status")}>
          <div className="space-y-3">
            {data.funnel.map(f => (
              <div key={f.stage}>
                <div className="flex justify-between text-xs mb-1">
                  <span className="font-medium">{t(`status.${f.stage}`, { defaultValue: f.stage })}</span>
                  <span className="tabular-nums text-muted-foreground">{f.count}</span>
                </div>
                <div className="h-2 bg-muted rounded-full overflow-hidden">
                  <div className="h-full rounded-full bg-primary" style={{ width: `${(f.count / maxFunnel) * 100}%` }} />
                </div>
              </div>
            ))}
          </div>
        </Card>
      </div>

      {/* Sources + pipeline */}
      <div className="grid lg:grid-cols-2 gap-5">
        <Card title={tt("sourcesTitle", "Lead sources")} sub={tt("sourcesSub", "Volume and how many converted")}>
          {data.sources.length === 0 ? <Empty text={tt("noLeadsPeriod", "No leads in this period.")} /> : (
            <div className="space-y-3">
              {data.sources.map(s => (
                <div key={s.source}>
                  <div className="flex justify-between gap-3 text-xs mb-1">
                    <span className="font-medium truncate">{sourceLabel(s.source as never)}</span>
                    <span className="tabular-nums text-muted-foreground shrink-0">
                      {s.leads} · {s.leads > 0 ? Math.round((s.converted / s.leads) * 100) : 0}% {tt("converted", "converted").toLowerCase()}
                    </span>
                  </div>
                  <div className="h-2 bg-muted rounded-full overflow-hidden relative">
                    <div className="h-full rounded-full bg-primary/40" style={{ width: `${(s.leads / maxSource) * 100}%` }} />
                    <div className="absolute inset-y-0 start-0 rounded-full bg-success" style={{ width: `${(s.converted / maxSource) * 100}%` }} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card title={tt("pipelineTitle", "Open pipeline")} sub={tt("pipelineSub", "Right now, by stage and by how sure we are")}
          action={<Link to="/crm/pipeline" className="text-xs font-semibold text-primary hover:underline inline-flex items-center gap-1">{tt("open", "Open")}<ArrowRight className="h-3 w-3 rtl:rotate-180" /></Link>}>
          <div className="space-y-3">
            {data.openPipeline.map(p => (
              <div key={p.stage}>
                <div className="flex justify-between text-xs mb-1">
                  <span className="font-medium">{t(`stage.${p.stage}`)} <span className="text-muted-foreground">({p.count})</span></span>
                  <span className="tabular-nums text-muted-foreground">{formatCurrency(p.value, CUR)}</span>
                </div>
                <div className="h-2 bg-muted rounded-full overflow-hidden">
                  <div className="h-full rounded-full bg-primary" style={{ width: `${(p.value / maxStageVal) * 100}%` }} />
                </div>
              </div>
            ))}
          </div>
          <div className="mt-4 pt-3 border-t border-border">
            <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide mb-2">{tt("forecastTitle", "Forecast")}</p>
            <div className="flex h-2.5 rounded-full overflow-hidden gap-[2px]">
              {data.forecast.map((f, i) => f.value > 0 && (
                <div key={f.category} className={cn("h-full", shade(i))}
                  title={`${t(`forecast.${f.category}`, { defaultValue: f.category })}: ${formatCurrency(f.value, CUR)}`}
                  style={{ width: `${(f.value / forecastTotal) * 100}%` }} />
              ))}
            </div>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {data.forecast.map((f, i) => (
                <div key={f.category} className="min-w-0">
                  <p className="text-[11px] text-muted-foreground flex items-center gap-1.5">
                    <span className={cn("h-2 w-2 rounded-sm shrink-0", shade(i))} />
                    <span className="truncate">{t(`forecast.${f.category}`, { defaultValue: f.category })}</span>
                  </p>
                  <p className="text-xs font-semibold truncate tabular-nums">{formatCurrency(f.value, CUR)}</p>
                </div>
              ))}
            </div>
          </div>
        </Card>
      </div>

      {/* Team + attention */}
      <div className="grid lg:grid-cols-5 gap-5">
        <Card className="lg:col-span-3" title={tt("teamTitle", "Team")} sub={tt("teamSub", "Sorted by revenue won in the period")}>
          {data.reps.length === 0 ? <Empty text={tt("noTeam", "Nothing to show for this period.")} /> : (
            <div className="overflow-x-auto -mx-1">
              <table className="w-full text-xs min-w-[520px]">
                <thead>
                  <tr className="text-muted-foreground text-[11px] uppercase tracking-wide">
                    <th className="text-start font-semibold px-1 pb-2">{tt("team.person", "Person")}</th>
                    <th className="text-end font-semibold px-1 pb-2">{tt("newLeads", "New leads")}</th>
                    <th className="text-end font-semibold px-1 pb-2">{tt("converted", "Converted")}</th>
                    <th className="text-end font-semibold px-1 pb-2">{tt("dealsWon", "Deals won")}</th>
                    <th className="text-end font-semibold px-1 pb-2">{tt("kpi.wonRevenue", "Won revenue")}</th>
                    <th className="text-end font-semibold px-1 pb-2">{tt("team.open", "Open")}</th>
                    <th className="text-end font-semibold px-1 pb-2">{tt("team.overdue", "Overdue")}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.reps.map(r => (
                    <tr key={r.userId ?? r.name} className="border-t border-border/50">
                      <td className="px-1 py-2 font-medium truncate max-w-[160px]">{r.name || tt("unassigned", "Unassigned")}</td>
                      <td className="px-1 py-2 text-end tabular-nums">{r.newLeads}</td>
                      <td className="px-1 py-2 text-end tabular-nums">{r.converted}</td>
                      <td className="px-1 py-2 text-end tabular-nums">{r.wonDeals}</td>
                      <td className="px-1 py-2 text-end tabular-nums font-semibold">{formatCurrency(r.wonValue, CUR)}</td>
                      <td className="px-1 py-2 text-end tabular-nums text-muted-foreground">{formatCurrency(r.openPipeline, CUR)}</td>
                      <td className={cn("px-1 py-2 text-end tabular-nums", r.overdueTasks > 0 && "text-destructive font-semibold")}>{r.overdueTasks}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card className="lg:col-span-2" title={tt("attentionTitle", "Needs attention")}>
          <div className="flex gap-1 mb-3 bg-muted rounded-lg p-0.5">
            {([
              ["hot", tt("tab.hot", "Hot"), data.hotLeads.length],
              ["first", tt("tab.first", "First contact"), data.needFirstContact.length],
              ["tasks", tt("tab.tasks", "Tasks"), data.tasks.length],
            ] as [AttentionTab, string, number][]).map(([key, label, n]) => (
              <button key={key} onClick={() => setTab(key)}
                className={cn("flex-1 px-2 py-1.5 rounded-md text-xs font-medium transition-colors",
                  tab === key ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
                {label}{n > 0 && <span className="ms-1 tabular-nums opacity-70">{n}</span>}
              </button>
            ))}
          </div>

          {tab === "hot" && (data.hotLeads.length === 0
            ? <Empty text={tt("noHot", "No hot leads right now.")} />
            : <LeadList leads={data.hotLeads} showScore />)}
          {tab === "first" && (data.needFirstContact.length === 0
            ? <Empty text={tt("noFirst", "Every new lead has been contacted.")} />
            : <LeadList leads={data.needFirstContact} showAge />)}
          {tab === "tasks" && (data.tasks.length === 0
            ? <Empty text={tt("noTasks", "No overdue or due-today tasks.")} />
            : (
              <ul className="space-y-1.5">
                {data.tasks.map(tk => (
                  <li key={tk.id} className="flex items-start gap-2.5 rounded-lg border border-border/60 px-3 py-2">
                    <CalendarClock className={cn("h-4 w-4 mt-0.5 shrink-0", tk.overdue ? "text-destructive" : "text-muted-foreground")} />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium truncate">{tk.subject}</p>
                      <p className="text-[11px] text-muted-foreground truncate">
                        {[tk.relatedToName, tk.assignedTo].filter(Boolean).join(" · ")}
                      </p>
                    </div>
                    <span className={cn("text-[11px] font-semibold shrink-0 inline-flex items-center gap-1", tk.overdue ? "text-destructive" : "text-muted-foreground")}>
                      {tk.overdue && <Clock className="h-3 w-3" />}
                      {tk.dueDate ? shortDate(tk.dueDate) : ""}{tk.dueTime ? ` ${tk.dueTime}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            ))}
          <Link to={tab === "tasks" ? "/crm/activities" : "/crm/leads"}
            className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline">
            {tab === "tasks" ? tt("allTasks", "All tasks") : tt("allLeads", "All leads")}<ArrowRight className="h-3 w-3 rtl:rotate-180" />
          </Link>
        </Card>
      </div>
    </div>
  );
}

function LeadList({ leads, showScore, showAge }: { leads: CrmOverviewLead[]; showScore?: boolean; showAge?: boolean }) {
  const tt = useTT();
  return (
    <ul className="space-y-1.5">
      {leads.map(l => {
        // The server sends UTC without a trailing Z, which JavaScript would read as local time.
        const created = new Date(l.createdAt + (/[zZ]|[+-]\d\d:?\d\d$/.test(l.createdAt) ? "" : "Z"));
        const days = Math.max(0, Math.floor((Date.now() - created.getTime()) / 86_400_000));
        return (
          <li key={l.id}>
            <Link to="/crm/leads" className="flex items-center gap-2.5 rounded-lg border border-border/60 px-3 py-2 hover:border-primary/30 hover:bg-muted/30 transition-colors">
              {showScore && (
                <span className="h-7 min-w-7 px-1.5 rounded-md bg-destructive/10 text-destructive text-[11px] font-bold flex items-center justify-center tabular-nums">{l.score}</span>
              )}
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium truncate">{l.name || l.company}</p>
                <p className="text-[11px] text-muted-foreground truncate">
                  {[sourceLabel(l.source as never), l.purchaseTimeframe, l.assignedTo || tt("unassigned", "Unassigned")].filter(Boolean).join(" · ")}
                </p>
              </div>
              {showAge && <span className="text-[11px] font-semibold text-warning shrink-0">{tt("daysOld", "{{n}}d", { n: days })}</span>}
              {l.phone && (
                <a href={`tel:${l.phone}`} onClick={e => e.stopPropagation()} aria-label={l.phone}
                  className="h-7 w-7 rounded-lg flex items-center justify-center text-muted-foreground hover:bg-primary/10 hover:text-primary shrink-0">
                  <Phone className="h-3.5 w-3.5" />
                </a>
              )}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
