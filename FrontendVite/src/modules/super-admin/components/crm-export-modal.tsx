import * as React from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertTriangle, ChevronDown, FileDown, FileSpreadsheet, FileText, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn, slugify } from "@/lib/utils";
import { downloadFile, toCsv } from "@/lib/csv";
import { exportPdf } from "@/lib/pdf";
import { crmExportApi, type DatasetExport, type ExportOptions } from "@/lib/admin/crm-export.api";
import { DATASETS, type DatasetDef } from "./crm-export-columns";

/** A PDF of thousands of rows is thousands of pages in a print dialog; past this, point people at Excel. */
const PDF_ROW_LIMIT = 2000;

const iso = (d: Date) => d.toISOString().slice(0, 10);
const stamp = () => iso(new Date());

/**
 * Exported text comes from outside — web forms, ad platforms, anyone who can post to a webhook. A cell that
 * begins with = + - @ is run as a formula when the file is opened in Excel, so such a cell is prefixed with an
 * apostrophe. Phone numbers are the one legitimate "+…" value, so a number-shaped cell is left alone.
 */
function safeCell(v: string | null | undefined): string {
  const s = v ?? "";
  if (/^[=+\-@\t\r]/.test(s) && !/^\+?[\d\s\-().]+$/.test(s)) return `'${s}`;
  return s;
}

/** Quick date ranges. Computed when picked, never hard-coded. */
const RANGES: { id: string; label: string; make: () => [string, string] }[] = [
  { id: "7", label: "Last 7 days", make: () => { const t = new Date(); const f = new Date(); f.setDate(t.getDate() - 6); return [iso(f), iso(t)]; } },
  { id: "30", label: "Last 30 days", make: () => { const t = new Date(); const f = new Date(); f.setDate(t.getDate() - 29); return [iso(f), iso(t)]; } },
  { id: "90", label: "Last 90 days", make: () => { const t = new Date(); const f = new Date(); f.setDate(t.getDate() - 89); return [iso(f), iso(t)]; } },
  { id: "month", label: "This month", make: () => { const t = new Date(); return [iso(new Date(t.getFullYear(), t.getMonth(), 1)), iso(t)]; } },
  { id: "year", label: "This year", make: () => { const t = new Date(); return [iso(new Date(t.getFullYear(), 0, 1)), iso(t)]; } },
];

export function CrmExportModal({ open, onOpenChange, tenantId, tenantName }: {
  open: boolean; onOpenChange: (o: boolean) => void; tenantId: string; tenantName: string;
}) {
  const [dsId, setDsId] = React.useState<DatasetDef["id"]>("leads");
  const ds = DATASETS.find(d => d.id === dsId)!;
  const [statuses, setStatuses] = React.useState<string[]>([]);
  const [from, setFrom] = React.useState("");
  const [to, setTo] = React.useState("");
  const [basis, setBasis] = React.useState<ExportOptions["dateBasis"]>("created");
  const [includeDeleted, setIncludeDeleted] = React.useState(false);
  const [showColumns, setShowColumns] = React.useState(false);
  const [cols, setCols] = React.useState<Record<string, Set<string>>>(
    () => Object.fromEntries(DATASETS.map(d => [d.id, new Set(d.columns.filter(c => c.defaultOn).map(c => c.key))])),
  );

  // A different dataset has different statuses and dates; carrying the old ones over would filter on nothing.
  const pickDataset = (id: DatasetDef["id"]) => {
    setDsId(id); setStatuses([]); setBasis("created");
  };

  const toggleStatus = (v: string) => setStatuses(s => (s.includes(v) ? s.filter(x => x !== v) : [...s, v]));
  const chosen = cols[dsId];
  const activeCols = ds.columns.filter(c => chosen.has(c.key));
  const toggleCol = (k: string) => setCols(m => {
    const n = new Set(m[dsId]); n.has(k) ? n.delete(k) : n.add(k);
    return { ...m, [dsId]: n };
  });

  const opts: ExportOptions = { statuses, from: from || undefined, to: to || undefined, dateBasis: basis, includeDeleted };

  const count = useQuery({
    queryKey: ["admin-crm-export-count", tenantId, dsId, statuses, from, to, basis, includeDeleted],
    queryFn: () => crmExportApi.countOf(tenantId, dsId, opts),
    placeholderData: (prev) => prev,
    enabled: open,
  });

  const fileBase = () => {
    const part = statuses.length === 0 ? "all" : statuses.join("-");
    return `${slugify(tenantName) || "workspace"}_crm_${ds.id}_${part}_${stamp()}`;
  };

  const run = useMutation({
    mutationFn: async (format: "xlsx" | "csv" | "pdf") => {
      if (activeCols.length === 0) throw new Error("Choose at least one column.");
      const data = await crmExportApi.exportOf<any>(tenantId, dsId, opts);
      if (data.rows.length === 0) throw new Error(`There are no ${ds.noun} matching these choices.`);
      if (format === "xlsx") await toExcel(data, ds, activeCols, fileBase());
      else if (format === "csv") toCsvFile(data, activeCols, fileBase());
      else toPdf(data, ds, activeCols, tenantName);
      return data;
    },
    onSuccess: (d) => { toast.success(`Exported ${d.rows.length.toLocaleString()} ${ds.noun}.`); },
    onError: (e: Error) => toast.error(e.message),
  });

  const c = count.data;
  const empty = !count.isLoading && (c?.total ?? 0) === 0;
  const busy = run.isPending;
  const noCols = activeCols.length === 0;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Export CRM data</DialogTitle>
          <DialogDescription>
            {tenantName} — choose what to take out. Only what you choose here is exported, and every export is logged against your account.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-5">
          <section className="space-y-2">
            <Label>What to export</Label>
            <div className="grid grid-cols-3 gap-2">
              {DATASETS.map(d => (
                <button key={d.id} type="button" onClick={() => pickDataset(d.id)}
                  className={cn("rounded-lg border px-3 py-2 text-sm font-medium transition-colors",
                    d.id === dsId ? "border-primary bg-primary/10 text-primary" : "border-border hover:bg-muted")}>
                  {d.label}
                </button>
              ))}
            </div>
          </section>

          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>{ds.statusLabel}</Label>
              <span className="text-[11px] text-muted-foreground">
                {statuses.length === 0 ? "All" : `${statuses.length} selected`}
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <Chip active={statuses.length === 0} onClick={() => setStatuses([])}>All</Chip>
              {ds.statuses.map(s => (
                <Chip key={s.value} active={statuses.includes(s.value)} onClick={() => toggleStatus(s.value)}>{s.label}</Chip>
              ))}
            </div>
            <p className="text-[11px] text-muted-foreground">
              Pick one for a single group (for example only Won), or several to combine them.
            </p>
          </section>

          <section className="space-y-2">
            <Label>Date range</Label>
            <div className="grid sm:grid-cols-3 gap-2">
              <label className="text-xs space-y-1">
                <span className="text-muted-foreground">Applies to</span>
                <select value={basis} onChange={e => setBasis(e.target.value as ExportOptions["dateBasis"])}
                  className="h-9 w-full rounded-lg border border-border bg-card px-2 text-sm">
                  {ds.dateBasis.map(b => <option key={b.value} value={b.value}>{b.label}</option>)}
                </select>
              </label>
              <label className="text-xs space-y-1">
                <span className="text-muted-foreground">From</span>
                <input type="date" value={from} max={to || undefined} onChange={e => setFrom(e.target.value)}
                  className="h-9 w-full rounded-lg border border-border bg-card px-2 text-sm" />
              </label>
              <label className="text-xs space-y-1">
                <span className="text-muted-foreground">To</span>
                <input type="date" value={to} min={from || undefined} onChange={e => setTo(e.target.value)}
                  className="h-9 w-full rounded-lg border border-border bg-card px-2 text-sm" />
              </label>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {RANGES.map(r => (
                <Chip key={r.id} onClick={() => { const [f, t] = r.make(); setFrom(f); setTo(t); }}>{r.label}</Chip>
              ))}
              {(from || to) && <Chip onClick={() => { setFrom(""); setTo(""); }}>Clear dates</Chip>}
            </div>
            {basis !== "created" && (
              <p className="text-[11px] text-muted-foreground">
                Only records that have a {basis === "converted" ? "conversion" : "won / lost"} date can match a date range on it.
              </p>
            )}
          </section>

          <label className="text-xs flex items-center gap-2">
            <input type="checkbox" checked={includeDeleted} onChange={e => setIncludeDeleted(e.target.checked)} className="h-3.5 w-3.5 accent-primary" />
            <span className="font-medium">Include deleted {ds.noun}</span>
          </label>

          <section className="rounded-xl border border-border">
            <button type="button" onClick={() => setShowColumns(v => !v)}
              className="w-full flex items-center justify-between px-4 py-2.5 text-sm font-medium">
              <span>Columns <span className="text-xs font-normal text-muted-foreground">({activeCols.length} of {ds.columns.length})</span></span>
              <ChevronDown className={cn("h-4 w-4 transition-transform", showColumns && "rotate-180")} />
            </button>
            {showColumns && (
              <div className="border-t border-border p-4 space-y-3">
                <div className="flex gap-2">
                  <Chip onClick={() => setCols(m => ({ ...m, [dsId]: new Set(ds.columns.map(c => c.key)) }))}>All</Chip>
                  <Chip onClick={() => setCols(m => ({ ...m, [dsId]: new Set(ds.columns.filter(c => c.pdf).map(c => c.key)) }))}>Summary only</Chip>
                </div>
                <div className="grid sm:grid-cols-3 gap-x-4 gap-y-1.5 max-h-48 overflow-y-auto">
                  {ds.columns.map(col => (
                    <label key={col.key} className="flex items-center gap-2 text-xs">
                      <input type="checkbox" checked={chosen.has(col.key)} onChange={() => toggleCol(col.key)} className="h-3.5 w-3.5 accent-primary" />
                      {col.header}
                    </label>
                  ))}
                </div>
              </div>
            )}
          </section>

          <section className="rounded-xl border border-border p-4">
            {count.isError ? (
              <p className="text-sm text-destructive flex items-center gap-2"><AlertTriangle className="h-4 w-4" />{(count.error as Error).message}</p>
            ) : !c ? (
              <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
            ) : (
              <>
                <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
                  <p className="text-2xl font-bold tabular-nums">{c.total.toLocaleString()} <span className="text-sm font-normal text-muted-foreground">{ds.noun} will be exported</span></p>
                  {c.oldest && c.newest && <p className="text-xs text-muted-foreground">Created {c.oldest.slice(0, 10)} → {c.newest.slice(0, 10)}</p>}
                  {count.isFetching && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
                </div>
                {c.byStatus.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {c.byStatus.map(s => (
                      <span key={s.status} className="rounded-full bg-muted px-2.5 py-0.5 text-[11px]">{s.status} <b className="tabular-nums">{s.count.toLocaleString()}</b></span>
                    ))}
                  </div>
                )}
                {c.total > c.exportLimit && (
                  <p className="mt-3 text-xs text-warning flex items-start gap-1.5">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                    One export holds at most {c.exportLimit.toLocaleString()} {ds.noun} — the newest. Narrow the dates to export the rest in parts.
                  </p>
                )}
              </>
            )}
          </section>

          <div className="flex flex-wrap gap-2">
            <Button className="gap-2" disabled={busy || empty || noCols} onClick={() => run.mutate("xlsx")}>
              {busy && run.variables === "xlsx" ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileSpreadsheet className="h-4 w-4" />}Excel (.xlsx)
            </Button>
            <Button variant="outline" className="gap-2" disabled={busy || empty || noCols} onClick={() => run.mutate("csv")}>
              {busy && run.variables === "csv" ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileDown className="h-4 w-4" />}CSV
            </Button>
            <Button variant="outline" className="gap-2" disabled={busy || empty || noCols} onClick={() => run.mutate("pdf")}>
              {busy && run.variables === "pdf" ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />}PDF
            </Button>
          </div>
          <p className="text-[11px] text-muted-foreground">
            PDF is a printable summary of the newest {PDF_ROW_LIMIT.toLocaleString()} (in the print window choose "Save as PDF"); it uses the summary columns you have ticked. Dates are in UTC.
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Label({ children }: { children: React.ReactNode }) {
  return <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">{children}</p>;
}

function Chip({ active, onClick, children }: { active?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick}
      className={cn("rounded-full border px-3 py-1 text-xs font-medium transition-colors",
        active ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-muted")}>
      {children}
    </button>
  );
}

async function toExcel(data: DatasetExport<any>, ds: DatasetDef, cols: DatasetDef["columns"], base: string) {
  const XLSX = await import("xlsx");   // lazy: it is large, and only loaded when someone exports
  // Cell values go in as typed strings/numbers, so exported text is never evaluated as a formula in an .xlsx.
  const aoa: (string | number)[][] = [cols.map(c => c.header), ...data.rows.map(r => cols.map(c => c.get(r)))];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = cols.map(c => ({ wch: Math.min(40, Math.max(c.header.length + 2, 12)) }));
  ws["!autofilter"] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: aoa.length - 1, c: cols.length - 1 } }) };
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, ds.label);
  XLSX.writeFile(wb, `${base}.xlsx`);
}

function toCsvFile(data: DatasetExport<any>, cols: DatasetDef["columns"], base: string) {
  const rows = data.rows.map(r => Object.fromEntries(cols.map(c => {
    const v = c.get(r);
    return [c.header, typeof v === "string" ? safeCell(v) : v];
  })));
  downloadFile(`${base}.csv`, toCsv(rows, cols.map(c => c.header)));
}

function toPdf(data: DatasetExport<any>, ds: DatasetDef, cols: DatasetDef["columns"], tenantName: string) {
  const summary = cols.filter(c => c.pdf);
  const use = summary.length > 0 ? summary : cols.slice(0, 8);
  const rows = data.rows.slice(0, PDF_ROW_LIMIT);
  exportPdf({
    title: `${tenantName} — CRM ${ds.noun}`,
    subtitle: rows.length < data.total
      ? `Newest ${rows.length.toLocaleString()} of ${data.total.toLocaleString()} ${ds.noun} · use Excel for the full list`
      : `${rows.length.toLocaleString()} ${ds.noun}`,
    columns: use.map(c => c.header),
    rows: rows.map(r => use.map(c => c.get(r))),
    landscape: true,
  });
}
