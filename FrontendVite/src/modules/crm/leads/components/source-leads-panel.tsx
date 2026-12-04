import * as React from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, Loader2, UserRound } from "lucide-react";
import { CopyButton } from "@/components/ui/copy-button";
import { useSourceLeads } from "@/hooks/crm/use-crm";
import { useCan } from "@/components/auth/can";
import { buildLeadSummary, sourceLabel, type LeadDto } from "@/lib/crm/crm.api";
import { cn, formatDate } from "@/lib/utils";
import { DocumentsPanel } from "@/modules/crm/shared/components/documents-panel";
import { LeadEnquiryDetails } from "./lead-enquiry-details";
import { LeadJourney } from "./lead-journey";

/**
 * The original lead(s) behind an opportunity or account. Conversion copies only a few fields onto the
 * new records, so the full enquiry is read from the lead itself. Renders nothing for a record that was
 * created directly, or for a user with no lead view permission.
 */
export function SourceLeadsPanel({ from, id }: { from: "deals" | "customers"; id: string }) {
  const { t } = useTranslation("crm");
  const viewAll      = useCan("crm.leads.view");
  const viewTeam     = useCan("crm.leads-team.view");
  const viewAssigned = useCan("crm.leads-assigned.view");
  const canView = viewAll || viewTeam || viewAssigned;
  const { data: leads = [], isLoading, isError, error, refetch } = useSourceLeads(from, canView ? id : null);

  if (!canView) return null;
  if (isLoading) {
    return <div className="flex justify-center py-4 text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /></div>;
  }
  // A failed request must not look like "this record has no lead behind it".
  if (isError) {
    return (
      <div className="rounded-xl border border-destructive/20 bg-destructive/5 p-3 text-xs">
        <p className="font-semibold">{t("sourceLead.error")}</p>
        <p className="text-muted-foreground mt-0.5">{(error as Error)?.message}</p>
        <button onClick={() => refetch()} className="mt-1 font-semibold text-primary hover:underline">{t("journey.retry")}</button>
      </div>
    );
  }
  if (leads.length === 0) return null;

  return (
    <div className="space-y-3">
      <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">{t("sourceLead.title")}</h4>
      {leads.map((lead, i) => <SourceLeadCard key={lead.id} lead={lead} defaultOpen={i === 0} />)}
    </div>
  );
}

function SourceLeadCard({ lead, defaultOpen }: { lead: LeadDto; defaultOpen: boolean }) {
  const { t } = useTranslation("crm");
  const [open, setOpen] = React.useState(defaultOpen);
  const [history, setHistory] = React.useState(false);
  const summary = buildLeadSummary(lead);

  const rows = [
    { label: t("drawer.email"), value: lead.email
        ? <span className="inline-flex items-center gap-1.5"><a href={`mailto:${lead.email}`} className="text-primary hover:underline">{lead.email}</a><CopyButton value={lead.email} label="Copy email" /></span>
        : null },
    { label: t("drawer.phone"), value: lead.phone
        ? <span className="inline-flex items-center gap-1.5" dir="ltr"><a href={`tel:${lead.phone}`} className="text-primary hover:underline">{lead.phone}</a><CopyButton value={lead.phone} label="Copy phone number" /></span>
        : null },
    { label: t("drawer.company"),    value: lead.company },
    { label: t("drawer.industry"),   value: lead.industry },
    { label: t("drawer.location"),   value: [lead.city, lead.country].filter(Boolean).join(", ") },
    { label: t("drawer.source"),     value: sourceLabel(lead.source) },
    { label: t("drawer.assignedTo"), value: lead.assignedTo },
    { label: t("drawer.created"),    value: formatDate(lead.createdDate, "medium") },
  ].filter(r => r.value);

  return (
    <div className="rounded-xl border border-border">
      <button type="button" onClick={() => setOpen(v => !v)} aria-expanded={open}
        className="w-full flex items-center gap-3 p-3 text-start">
        <UserRound className="h-4 w-4 text-primary shrink-0" />
        <span className="flex-1 min-w-0">
          <span className="block text-sm font-semibold truncate">{lead.fullName.trim() || lead.email || lead.phone}</span>
          {summary !== "—" && <span className="block text-xs text-muted-foreground truncate">{summary}</span>}
        </span>
        <ChevronDown className={cn("h-4 w-4 text-muted-foreground shrink-0 transition-transform", open && "rotate-180")} />
      </button>

      {open && (
        <div className="space-y-5 border-t border-border p-3">
          <div className="bg-muted/30 rounded-xl p-4">
            {rows.map(row => (
              <div key={row.label} className="flex justify-between gap-4 py-2 border-b border-border/40 last:border-0 min-w-0">
                <span className="text-xs text-muted-foreground shrink-0">{row.label}</span>
                <span className="text-sm font-medium text-end truncate">{row.value}</span>
              </div>
            ))}
          </div>

          <LeadEnquiryDetails lead={lead} />

          <button type="button" onClick={() => setHistory(v => !v)} aria-expanded={history}
            className="text-xs font-semibold text-primary hover:underline">
            {history ? t("sourceLead.hideHistory") : t("sourceLead.showHistory")}
          </button>
          {history && (
            <div className="space-y-5">
              <LeadJourney leadId={lead.id} />
              <DocumentsPanel relatedToType="lead" relatedToId={lead.id} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
