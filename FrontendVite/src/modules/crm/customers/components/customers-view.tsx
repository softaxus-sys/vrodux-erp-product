import * as React from "react";
import { getTenantCurrency } from "@/hooks/use-currency";
import { useTranslation } from "react-i18next";
import { motion } from "framer-motion";
import {
  Search, Plus, Building2, LayoutGrid,
  List, Filter, Star, TrendingUp, Users, DollarSign, Award
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { CustomerDrawer } from "./customer-drawer";
import { AddCustomerForm } from "./add-customer-form";
import { cn, formatCurrency, formatDate, getInitials, fitTextClass } from "@/lib/utils";
import { crmApi, type CustomerDto as Customer, type CustomerStatus, type CustomerTier } from "@/lib/crm/crm.api";
import { useDeepLink } from "@/hooks/use-deep-link";
import { toast } from "sonner";
import { useCustomers, useCustomersSummary } from "@/hooks/crm/use-crm";
import { useCurrency } from "@/hooks/use-currency";
import { Pager } from "@/components/ui/pager";
import { useBulkFileCustomersToTeam } from "@/hooks/crm/use-crm";
import { TeamFilingBar, useRowSelection } from "@/modules/crm/shared/components/team-filing-bar";
import { toCsv, downloadFile } from "@/lib/csv";
import { exportPdf } from "@/lib/pdf";
import { ExportMenu } from "@/components/ui/export-menu";
import { Can } from "@/components/auth/can";

type ViewMode = "list" | "grid";

const PAGE_SIZE = 24;

const TIER_CONFIG: Record<CustomerTier, { color: string; bg: string; icon: string }> = {
  platinum: { color: "text-violet-600", bg: "bg-violet-100 dark:bg-violet-900/30", icon: "💎" },
  gold:     { color: "text-amber-600",  bg: "bg-amber-100 dark:bg-amber-900/30",  icon: "🥇" },
  silver:   { color: "text-slate-600",  bg: "bg-slate-100 dark:bg-slate-700/50",  icon: "🥈" },
  standard: { color: "text-muted-foreground", bg: "bg-muted",                     icon: "⭐" },
};

const STATUS_CONFIG: Record<CustomerStatus, { color: string; bg: string; dot: string }> = {
  active:   { color: "text-success",         bg: "bg-success/10",      dot: "bg-success" },
  inactive: { color: "text-muted-foreground", bg: "bg-muted",          dot: "bg-muted-foreground" },
  at_risk:  { color: "text-warning",         bg: "bg-warning/10",      dot: "bg-warning" },
  churned:  { color: "text-destructive",     bg: "bg-destructive/10",  dot: "bg-destructive" },
};

function StatusBadge({ status }: { status: CustomerStatus }) {
  const { t } = useTranslation("crm");
  const c = STATUS_CONFIG[status];
  return (
    <span className={cn("inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold", c.color, c.bg)}>
      <span className={cn("h-1.5 w-1.5 rounded-full", c.dot)} />{t(`customerStatus.${status}`)}
    </span>
  );
}

function TierBadge({ tier }: { tier: CustomerTier }) {
  const { t } = useTranslation("crm");
  const c = TIER_CONFIG[tier];
  return (
    <span className={cn("inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold", c.color, c.bg)}>
      {c.icon} {t(`tier.${tier}`)}
    </span>
  );
}

function NpsStars({ score }: { score?: number }) {
  if (!score) return <span className="text-xs text-muted-foreground">—</span>;
  return (
    <div className="flex items-center gap-1">
      <Star className={cn("h-3.5 w-3.5 fill-current", score >= 8 ? "text-success" : score >= 6 ? "text-warning" : "text-destructive")} />
      <span className="text-xs font-medium">{score}/10</span>
    </div>
  );
}

/* ── Grid card ── */
function CustomerCard({ customer, index, onClick }: { customer: Customer; index: number; onClick: () => void }) {
  const { t } = useTranslation("crm");
  const currency = useCurrency();
  return (
    <motion.div initial={{ opacity: 0, scale: 0.97 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: index * 0.04 }}>
      <Card className="card-hover cursor-pointer h-full" onClick={onClick}>
        <CardContent className="p-5 flex flex-col h-full">
          {/* Top */}
          <div className="flex items-start justify-between gap-2 mb-4">
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-xl bg-primary/10 border border-primary/20 flex items-center justify-center shrink-0">
                <Building2 className="h-5 w-5 text-primary" />
              </div>
              <div className="min-w-0">
                <p className="font-semibold text-sm leading-tight truncate">{customer.name}</p>
                <p className="text-xs text-muted-foreground">{customer.industry}</p>
              </div>
            </div>
            <TierBadge tier={customer.tier} />
          </div>

          {/* Stats row */}
          <div className="grid grid-cols-2 gap-2 mb-4">
            <div className="bg-muted/40 rounded-lg p-2.5 text-center">
              <p className="text-[10px] text-muted-foreground">{t("customers.revenue")}</p>
              <p className="text-xs font-bold">{customer.totalRevenue > 0 ? formatCurrency(customer.totalRevenue, currency) : "—"}</p>
            </div>
            <div className="bg-muted/40 rounded-lg p-2.5 text-center">
              <p className="text-[10px] text-muted-foreground">{t("customers.openDeals")}</p>
              <p className="text-xs font-bold">{customer.openDeals}</p>
            </div>
          </div>

          {/* Footer */}
          <div className="flex items-center justify-between pt-3 border-t border-border/50 mt-auto">
            <StatusBadge status={customer.status} />
            <div className="flex items-center gap-2">
              <NpsStars score={customer.npsScore} />
              <Avatar className="h-5 w-5">
                <AvatarFallback className="text-[8px] font-bold bg-primary/10 text-primary">{getInitials(customer.accountManager)}</AvatarFallback>
              </Avatar>
            </div>
          </div>
        </CardContent>
      </Card>
    </motion.div>
  );
}

export function CustomersView() {
  const { t } = useTranslation("crm");
  const currency = useCurrency();
  const [search, setSearch] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState("all");
  const [tierFilter, setTierFilter] = React.useState("all");
  const [page, setPage] = React.useState(1);

  // Typing now hits the server, so the request waits until they stop.
  const [debouncedSearch, setDebouncedSearch] = React.useState("");
  React.useEffect(() => {
    const id = setTimeout(() => setDebouncedSearch(search.trim()), 350);
    return () => clearTimeout(id);
  }, [search]);

  // Every filter now narrows in SQL. Filtering in the browser cannot survive paging: it would
  // filter within one page and under-report.
  React.useEffect(() => { setPage(1); }, [debouncedSearch, statusFilter, tierFilter]);

  const { data: paged, isLoading, isFetching } = useCustomers({
    search: debouncedSearch || undefined,
    status: statusFilter,
    tier:   tierFilter,
    page,
    pageSize: PAGE_SIZE,
  });
  const customers  = paged?.items ?? [];
  const totalCount = paged?.totalCount ?? 0;
  const totalPages = paged?.totalPages ?? 1;

  // Exports carry the page on screen, not the whole account base — the subtitle says which.
  const exportCsv = () => {
    const csv = toCsv(customers.map(c => ({
      "Name":           c.name,
      "Industry":       c.industry,
      "Email":          c.email,
      "Phone":          c.phone,
      "Country":        c.country,
      "City":           c.city,
      "Status":         c.status,
      "Tier":           c.tier,
      "Total Revenue":  c.totalRevenue,
      "Open Deals":     c.openDeals,
      "Account Manager":c.accountManager,
      "Since":          c.since,
    })), ["Name","Industry","Email","Phone","Country","City","Status","Tier","Total Revenue","Open Deals","Account Manager","Since"]);
    downloadFile(`customers_${new Date().toISOString().split("T")[0]}.csv`, csv);
  };

  const exportPdfReport = () => exportPdf({
    title: "Customer Directory",
    subtitle: `${customers.length} of ${totalCount} customers (page ${page})`,
    columns: ["Name","Industry","Email","Phone","Country","Status","Tier",`Revenue (${getTenantCurrency()})`,"Account Manager"],
    rows: customers.map(c => [c.name, c.industry, c.email, c.phone, c.country, c.status, c.tier, c.totalRevenue, c.accountManager]),
    landscape: true,
  });
  const { data: customersSummary }          = useCustomersSummary();
  const [viewMode, setViewMode] = React.useState<ViewMode>("list");
  const [selectedCustomer, setSelectedCustomer] = React.useState<Customer | null>(null);
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  // An alert link (/crm/customers?customer={id}) opens that account.
  useDeepLink("customer", (id) => {
    crmApi.getCustomer(id)
      .then((c) => { setSelectedCustomer(c); setDrawerOpen(true); })
      .catch(() => toast.error("That account is no longer available to you."));
  });
  const [showAddForm, setShowAddForm] = React.useState(false);
  const [editingCustomer, setEditingCustomer] = React.useState<Customer | null>(null);
  const openEditCustomer = (c: Customer) => { setDrawerOpen(false); setEditingCustomer(c); setShowAddForm(true); };
  const closeCustomerForm = () => { setShowAddForm(false); setEditingCustomer(null); };

  // Accounts need filing too — the Account Revenue report and every account-scoped document read
  // through the same guard, so an unfiled account is invisible to a team lead.
  // Selection covers the page on screen; ticking rows the user cannot see makes the count meaningless.
  const selection = useRowSelection(customers.map(c => c.id));
  const bulkFile = useBulkFileCustomersToTeam();
  const fileSelected = (teamId: string | null) =>
    bulkFile.mutateAsync({ customerIds: [...selection.picked], teamId });
  const openDrawer = (c: Customer) => { setSelectedCustomer(c); setDrawerOpen(true); };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">{t("customers.title")}</h1>
          <p className="text-sm text-muted-foreground mt-0.5">{t("customers.subtitle")}</p>
        </div>
        <div className="flex items-center gap-2">
          <ExportMenu onCsv={exportCsv} onPdf={exportPdfReport} />
          <Can permission="crm.customers.create">
            <Button size="sm" className="h-9 gap-1.5 text-sm" onClick={() => { setEditingCustomer(null); setShowAddForm(true); }}><Plus className="h-4 w-4" />{t("customers.addCustomer")}</Button>
          </Can>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-4">
        {[
          { label: t("customers.stat.totalAccounts"), value: customersSummary?.total ?? customers.length,                                          sub: t("customers.stat.allCustomers"),    icon: Users,      color: "text-primary bg-primary/10" },
          { label: t("customers.stat.active"),         value: customersSummary?.active ?? customers.filter(c=>c.status==="active").length,         sub: t("customers.stat.healthyAccounts"), icon: Building2,  color: "text-success bg-success/10" },
          { label: t("customers.stat.totalRevenue"),   value: formatCurrency(customersSummary?.totalRevenue ?? customers.reduce((s,c)=>s+c.totalRevenue,0), currency), sub: t("customers.stat.lifetimeValue"), icon: DollarSign, color: "text-info bg-info/10" },
          { label: t("customers.stat.openDeals"),      value: customersSummary?.openDeals ?? customers.reduce((s,c)=>s+c.openDeals,0),            sub: t("customers.stat.inPipeline"),      icon: TrendingUp, color: "text-warning bg-warning/10" },
          { label: t("customers.stat.platinum"),       value: customersSummary?.platinum ?? customers.filter(c=>c.tier==="platinum").length,       sub: t("customers.stat.topTier"),         icon: Award,      color: "text-violet-600 bg-violet-100 dark:bg-violet-900/20" },
          { label: t("customers.stat.avgNps"),         value: `${customersSummary?.avgNps ?? 0}/10`,                                               sub: t("customers.stat.satisfaction"),    icon: Star,       color: "text-amber-600 bg-amber-100 dark:bg-amber-900/20" },
        ].map((s, i) => (
          <motion.div key={s.label} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }}>
            <Card className="card-hover">
              <CardContent className="p-4 flex items-center gap-3">
                <div className={`h-9 w-9 rounded-lg flex items-center justify-center shrink-0 ${s.color}`}><s.icon className="h-4 w-4" /></div>
                <div className="min-w-0">
                  <p className="text-xs text-muted-foreground truncate">{s.label}</p>
                  <p className={cn("font-bold leading-tight truncate", fitTextClass(s.value, "lg"))} title={String(s.value)}>{s.value}</p>
                  <p className="text-[11px] text-muted-foreground/70 truncate">{s.sub}</p>
                </div>
              </CardContent>
            </Card>
          </motion.div>
        ))}
      </div>

      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-center justify-between">
        <div className="flex items-center gap-2 flex-wrap flex-1">
          <div className="relative w-full sm:w-64">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
            <Input placeholder={t("customers.searchPlaceholder")} value={search} onChange={e => setSearch(e.target.value)} className="pl-8 h-9 text-sm" />
          </div>
          {/* Status pills */}
          <div className="flex items-center gap-1 flex-wrap">
            {["all","active","at_risk","inactive","churned"].map(s => (
              <button key={s} onClick={() => setStatusFilter(s)}
                className={cn("px-3 py-1 rounded-full text-xs font-medium transition-colors",
                  statusFilter === s ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:bg-muted/80")}>
                {s === "all" ? t("customers.all") : t(`customerStatus.${s}`)}
              </button>
            ))}
          </div>
          {/* Tier filter */}
          <select value={tierFilter} onChange={e => setTierFilter(e.target.value)}
            className="h-9 rounded-md border border-input bg-background px-3 text-sm focus:outline-none focus:ring-1 focus:ring-ring">
            <option value="all">{t("customers.allTiers")}</option>
            {(["platinum","gold","silver","standard"] as CustomerTier[]).map(tk => (
              <option key={tk} value={tk}>{t(`tier.${tk}`)}</option>
            ))}
          </select>
        </div>

        {/* View toggle */}
        <div className="flex items-center bg-muted rounded-lg p-0.5 shrink-0">
          <button onClick={() => setViewMode("list")}
            className={cn("flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors",
              viewMode === "list" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground")}>
            <List className="h-3.5 w-3.5" />{t("customers.list")}
          </button>
          <button onClick={() => setViewMode("grid")}
            className={cn("flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors",
              viewMode === "grid" ? "bg-background text-foreground shadow-sm" : "text-muted-foreground")}>
            <LayoutGrid className="h-3.5 w-3.5" />{t("customers.grid")}
          </button>
        </div>
      </div>

      {/* Grid view */}
      {viewMode === "grid" && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {customers.map((c, i) => (
              <CustomerCard key={c.id} customer={c} index={Math.min(i, 12)} onClick={() => openDrawer(c)} />
            ))}
            {totalCount === 0 && (
              <div className="col-span-full text-center py-20 text-muted-foreground text-sm">{t("customers.noCustomers")}</div>
            )}
          </div>
          {totalCount > 0 && <Pager page={page} totalPages={totalPages} totalCount={totalCount} pageSize={PAGE_SIZE} busy={isFetching} onPage={setPage} />}
        </>
      )}

      {/* List view */}
      {viewMode === "list" && (
        <Card>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="border-y border-border bg-muted/30">
                  <tr>
                    {[
                      ["company", t("customers.table.company")], ["industry", t("customers.table.industry")],
                      ["accountManager", t("customers.table.accountManager")], ["revenue", t("customers.table.revenue")],
                      ["openDeals", t("customers.table.openDeals")], ["tier", t("customers.table.tier")],
                      ["lastActivity", t("customers.table.lastActivity")], ["nps", t("customers.table.nps")],
                      ["status", t("customers.table.status")],
                    ].map(([k, h]) => (
                      <th key={k} className="px-4 py-3 text-left text-xs font-semibold text-muted-foreground uppercase tracking-wide whitespace-nowrap">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {totalCount === 0 ? (
                    <tr><td colSpan={10} className="text-center py-16 text-muted-foreground text-sm">{t("customers.noCustomers")}</td></tr>
                  ) : customers.map((c, i) => (
                    <motion.tr key={c.id} initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: Math.min(i, 12) * 0.03 }} className="erp-table-row cursor-pointer" onClick={() => openDrawer(c)}>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <div className="h-8 w-8 rounded-lg bg-primary/10 border border-primary/20 flex items-center justify-center shrink-0">
                            <Building2 className="h-4 w-4 text-primary" />
                          </div>
                          <div>
                            <p className="font-semibold text-sm leading-tight">{c.name}</p>
                            <p className="text-[11px] text-muted-foreground">{c.city}, {c.country}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-sm text-muted-foreground whitespace-nowrap">{c.industry}</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <Avatar className="h-6 w-6">
                            <AvatarFallback className="text-[9px] font-bold bg-primary/10 text-primary">{getInitials(c.accountManager)}</AvatarFallback>
                          </Avatar>
                          <span className="text-sm text-muted-foreground whitespace-nowrap">{c.accountManager}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3 font-semibold text-sm whitespace-nowrap">
                        {c.totalRevenue > 0 ? formatCurrency(c.totalRevenue, currency) : <span className="text-muted-foreground font-normal">—</span>}
                      </td>
                      <td className="px-4 py-3 text-sm text-center">{c.openDeals}</td>
                      <td className="px-4 py-3"><TierBadge tier={c.tier} /></td>
                      <td className="px-4 py-3 text-sm text-muted-foreground whitespace-nowrap">
                        {c.lastActivity ? formatDate(c.lastActivity, "medium") : "—"}
                      </td>
                      <td className="px-4 py-3"><NpsStars score={c.npsScore} /></td>
                      <td className="px-4 py-3"><StatusBadge status={c.status} /></td>
                    </motion.tr>
                  ))}
                </tbody>
              </table>
            </div>
            {totalCount > 0 && (
              <div className="border-t border-border">
                <Pager page={page} totalPages={totalPages} totalCount={totalCount} pageSize={PAGE_SIZE} busy={isFetching} onPage={setPage} />
              </div>
            )}
          </CardContent>
        </Card>
      )}

      <CustomerDrawer customer={selectedCustomer} open={drawerOpen} onClose={() => setDrawerOpen(false)} onEdit={openEditCustomer} />
      <AddCustomerForm open={showAddForm} onClose={closeCustomerForm} editing={editingCustomer} />
    </div>
  );
}

