import * as React from "react";
import { useTranslation } from "react-i18next";
import { motion, AnimatePresence } from "framer-motion";
import {
  X, Mail, Phone, Globe, MapPin, Building2, User,
  Calendar, DollarSign, Tag, Users,
  FileText, Edit, ArrowRight,
  CheckCircle2, Stamp, 
} from "lucide-react";
import { Trash2, Loader2, Pencil, UserCog, History } from "lucide-react";
import { CopyButton } from "@/components/ui/copy-button";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { cn, formatCurrency, formatDate, getInitials } from "@/lib/utils";
import { sourceLabel, leadHeat, buildLeadSummary, isVisaLead, type LeadDto as Lead, type LeadStatus } from "@/lib/crm/crm.api";
import { useConvertLead, useSetLeadStatus, useDeleteLead, useAssignLead, useLeadAssignments, useLead } from "@/hooks/crm/use-crm";
import { useAssignableByTeam, encodeAssignee, decodeAssignee } from "@/hooks/identity/use-assignable-by-team";
import { useCurrency } from "@/hooks/use-currency";
import { useAuthStore } from "@/store/auth.store";
import { ActivityTimeline } from "@/modules/crm/activities/components/activity-timeline";
import { LeadJourney } from "./lead-journey";
import { LeadEnquiryDetails } from "./lead-enquiry-details";
import { Can } from "@/components/auth/can";
import { NewCaseWizard } from "@/modules/visa/cases/components/new-case-wizard";

import { DocumentsPanel } from "@/modules/crm/shared/components/documents-panel";
import {
  CrmQuotationsPanel, useCanViewQuotations, useCanCreateQuotations,
} from "@/modules/crm/quotations/components/crm-quotations-panel";

type Tab = "overview" | "journey" | "activity" | "documents" | "quotations";

const STATUS_OPTIONS: LeadStatus[] = ["new", "contacted", "qualified", "unqualified", "converted", "lost"];

const STATUS_CONFIG: Record<LeadStatus, { color: string; bg: string }> = {
  new:          { color: "text-slate-600",     bg: "bg-slate-100 dark:bg-slate-800/50" },
  contacted:    { color: "text-blue-600",      bg: "bg-blue-50 dark:bg-blue-900/20" },
  qualified:    { color: "text-success",       bg: "bg-success/10" },
  unqualified:  { color: "text-muted-foreground", bg: "bg-muted" },
  converted:    { color: "text-primary",       bg: "bg-primary/10" },
  lost:         { color: "text-destructive",   bg: "bg-destructive/10" },
};

const PRIORITY_CONFIG = {
  high:   { color: "text-destructive", bg: "bg-destructive/10" },
  medium: { color: "text-warning",     bg: "bg-warning/10" },
  low:    { color: "text-muted-foreground", bg: "bg-muted" },
};
// Priority is a free-text column server-side, so a value outside this map is possible. A bare
// index would read undefined and take the whole page down on .color.
const PRIORITY_FALLBACK = { color: "text-muted-foreground", bg: "bg-muted" };

function ScoreBar({ score }: { score: number }) {
  const { t } = useTranslation("crm");
  const color = score >= 70 ? "bg-success" : score >= 40 ? "bg-warning" : "bg-destructive";
  const label = score >= 70 ? t("heat.hot") : score >= 40 ? t("heat.warm") : t("heat.cold");
  const textColor = score >= 70 ? "text-success" : score >= 40 ? "text-warning" : "text-destructive";
  return (
    <div className="space-y-1.5">
      <div className="flex justify-between text-xs">
        <span className="text-muted-foreground">{t("drawer.leadScore")}</span>
        <span className={cn("font-bold", textColor)}>{t("drawer.scoreValue", { score, label })}</span>
      </div>
      <div className="h-2 bg-muted rounded-full overflow-hidden">
        <div className={cn("h-full rounded-full transition-all", color)} style={{ width: `${score}%` }} />
      </div>
    </div>
  );
}

// ── Reassign panel ──────────────────────────────────────────────────────────
function ReassignPanel({
  lead, onClose,
}: { lead: Lead; onClose: () => void }) {
  const { t } = useTranslation("crm");
  const assign = useAssignLead();
  // Server decides the pool from the caller's tier: admins get everyone, a team lead only
  // their own members. So a lead can hand work onward but never outside their team.
  // Grouped by team so the assigner can see who sits where; the pool is still decided server-side.
  const { groups, options: users } = useAssignableByTeam();
  // Holds "userId::teamId" — the team half is what stops a multi-team owner's record from being
  // visible to every one of their team leads.
  const [selection, setSelection] = React.useState(
    lead.assignedToUserId ? encodeAssignee(lead.assignedToUserId, lead.teamId ?? null) : "");
  const [note, setNote] = React.useState("");

  const submit = () => {
    const { userId, teamId } = decodeAssignee(selection);
    const toName = users.find(u => u.id === userId)?.fullName ?? "";
    assign.mutate(
      { id: lead.id, toUserId: userId, toUserName: toName, note: note.trim() || null, teamId },
      { onSuccess: onClose }
    );
  };

  return (
    <>
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        className="absolute inset-0 bg-black/40 z-[60]" onClick={onClose} />
      <motion.div initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.96 }}
        className="absolute inset-x-6 top-1/4 z-[61] rounded-xl border border-border bg-background p-5 shadow-2xl space-y-3">
        <div className="flex items-center gap-2">
          <UserCog className="h-4 w-4 text-primary" />
          <p className="font-semibold text-sm">{t("drawer.reassignTitle")}</p>
        </div>
        <p className="text-xs text-muted-foreground">
          {t("drawer.reassignDescription")}
        </p>
        <div className="space-y-1.5">
          <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">{t("drawer.assignTo")}</label>
          <select value={selection} onChange={e => setSelection(e.target.value)}
            className="h-9 w-full px-2 rounded-lg border border-border bg-card text-sm focus:outline-none focus:ring-2 focus:ring-primary/30">
            <option value="">{t("drawer.unassigned")}</option>
            {groups.map(g => (
              <optgroup key={g.team} label={g.team}>
                {g.members.map(u => (
                  // Keyed AND valued by team + user: the same person legitimately appears under each
                  // of their teams, so the user id alone is neither unique nor sufficient.
                  <option key={`${g.team}-${u.id}`} value={encodeAssignee(u.id, u.teamId)}>
                    {u.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          {/* A person shown under more than one team is in more than one team — say so, rather than
              leaving the assigner to wonder whether it is a duplicate. */}
          <p className="text-[11px] text-muted-foreground">{t("drawer.multiTeamHint")}</p>
        </div>
        <div className="space-y-1.5">
          <label className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">{t("drawer.noteOptional")}</label>
          <textarea value={note} onChange={e => setNote(e.target.value)} rows={2}
            placeholder={t("drawer.notePlaceholder")}
            className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/30 resize-none" />
        </div>
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="outline" size="sm" onClick={onClose} disabled={assign.isPending}>{t("drawer.cancel")}</Button>
          <Button size="sm" className="gap-1.5" onClick={submit} disabled={assign.isPending}>
            {assign.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <UserCog className="h-3.5 w-3.5" />}{t("drawer.reassign")}
          </Button>
        </div>
      </motion.div>
    </>
  );
}

interface Props { lead: Lead | null; open: boolean; onClose: () => void; onEdit?: (lead: Lead) => void; }

export function LeadDrawer({ lead: listLead, open, onClose, onEdit }: Props) {
  const { t } = useTranslation("crm");

  // The list deliberately omits Notes, Message and Form Responses — across thousands of leads they
  // were most of the response. They are read here, so the full record is fetched on open and merged
  // over the row we already have, which keeps the drawer populated instantly rather than blank
  // while it loads.
  const full = useLead(open && listLead ? listLead.id : null);
  const lead = React.useMemo(
    () => (listLead && full.data ? { ...listLead, ...full.data } : listLead),
    [listLead, full.data]);
  const [tab, setTab] = React.useState<Tab>("overview");
  React.useEffect(() => { if (open) setTab("overview"); }, [open]);

  const currency = useCurrency();
  const convert = useConvertLead();
  const setStatus = useSetLeadStatus();
  const del = useDeleteLead();
  const assign = useAssignLead();
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [showReassign, setShowReassign] = React.useState(false);
  const [showVisa, setShowVisa] = React.useState(false);
  // Quotations come from Sales, so the tab and button only exist where the workspace has Sales and
  // the user may use it. The signal opens the template picker from the footer button.
  const canViewQuotes   = useCanViewQuotations();
  const canCreateQuotes = useCanCreateQuotations();
  const [quotePickSignal, setQuotePickSignal] = React.useState(0);
  React.useEffect(() => { if (!open) { setConfirmDelete(false); setShowReassign(false); setShowVisa(false); setQuotePickSignal(0); } }, [open]);

  // Role + ownership gating. The list is already scoped server-side, so a team-tier user can edit
  // anything they can see — team membership isn't resolvable on the client, and the backend
  // re-checks ownership on every write anyway.
  const hasRaw = useAuthStore(s => s.hasRawPermission);
  const myUserId = useAuthStore(s => s.user?.id);
  const canEditAll = hasRaw("crm.leads.edit");
  const canEditTeam = hasRaw("crm.leads-team.edit");
  const canEditAssigned = hasRaw("crm.leads-assigned.edit");
  const isMine = !!lead?.assignedToUserId && lead.assignedToUserId === myUserId;
  const canEditThis = canEditAll || canEditTeam || (canEditAssigned && isMine);

  const assignments = useLeadAssignments(open && lead ? lead.id : null);

  if (!lead) return null;
  const leadId = lead.id;
  const busy = convert.isPending || setStatus.isPending || del.isPending || assign.isPending;
  const sc = STATUS_CONFIG[lead.status];
  const pc = PRIORITY_CONFIG[lead.priority] ?? PRIORITY_FALLBACK;

  return (
    <>
    <AnimatePresence>
      {open && (
        <>
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/40 backdrop-blur-sm z-40" onClick={onClose} />

          <motion.div initial={{ x: "100%" }} animate={{ x: 0 }} exit={{ x: "100%" }}
            transition={{ type: "spring", damping: 28, stiffness: 280 }}
            className="fixed top-0 right-0 h-full w-full max-w-[560px] bg-background border-l border-border shadow-2xl z-50 flex flex-col">

            {/* Header */}
            <div className="flex items-start justify-between px-6 py-5 border-b border-border">
              <div className="flex items-center gap-4 flex-1 min-w-0 pr-4">
                <Avatar className="h-12 w-12 shrink-0">
                  <AvatarFallback className="text-base font-bold bg-primary/10 text-primary">{getInitials(lead.fullName)}</AvatarFallback>
                </Avatar>
                <div className="min-w-0">
                  <p className="font-bold text-base leading-tight">{lead.fullName}</p>
                  <p className="text-sm text-muted-foreground">{lead.title} · {lead.company}</p>
                  <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                    <span className={cn("inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold", sc.color, sc.bg)}>{t(`status.${lead.status}`)}</span>
                    <span className={cn("inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold", pc.color, pc.bg)}>{t("drawer.priorityLabel", { priority: t(`priority.${lead.priority}`) })}</span>
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {canEditThis && (
                  <Button variant="outline" size="sm" className="h-8 text-xs gap-1.5" onClick={() => setShowReassign(true)} disabled={busy}>
                    <UserCog className="h-3.5 w-3.5" />{t("drawer.reassign")}
                  </Button>
                )}
                {canEditThis && (
                  <Button variant="outline" size="sm" className="h-8 text-xs gap-1.5" onClick={() => onEdit?.(lead)}><Pencil className="h-3.5 w-3.5" />{t("drawer.edit")}</Button>
                )}
                <Button variant="ghost" size="icon" className="h-8 w-8" onClick={onClose}><X className="h-4 w-4" /></Button>
              </div>
            </div>

            {/* Tabs */}
            <div className="flex border-b border-border px-6">
              {(["overview","journey","activity","documents", ...(canViewQuotes ? ["quotations"] : [])] as Tab[]).map(tk => (
                <button key={tk} onClick={() => { setTab(tk); setQuotePickSignal(0); }}
                  className={cn("px-4 py-3 text-sm font-medium transition-colors border-b-2 -mb-px",
                    tab === tk ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground")}>
                  {t(`drawer.tab.${tk}`)}
                </button>
              ))}
            </div>

            {/* Content */}
            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              {tab === "overview" && (
                <>
                  {/* Score + heat + intent summary */}
                  <div className="bg-muted/30 rounded-xl p-4 space-y-2.5">
                    {(() => { const h = leadHeat(lead.score); return (
                      <div className="flex items-center justify-between">
                        <span className={cn("inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold", h.color, h.bg)}>
                          <span>{h.emoji}</span>{t("drawer.heatLead", { label: h.label })}
                        </span>
                      </div>
                    ); })()}
                    <ScoreBar score={lead.score} />
                    {buildLeadSummary(lead) !== "—" && (
                      <p className="text-xs text-muted-foreground leading-snug pt-0.5">{buildLeadSummary(lead)}</p>
                    )}
                  </div>

                  {/* Key metrics */}
                  <div className="grid grid-cols-2 gap-3">
                    <div className="bg-muted/30 rounded-xl p-3 text-center">
                      <DollarSign className="h-4 w-4 text-muted-foreground mx-auto mb-1" />
                      <p className="text-[10px] text-muted-foreground">{t("drawer.estValue")}</p>
                      {/* No figure is not "0.00": value is only derived from a budget the system can read with
                          confidence, so show what the lead actually wrote, or a dash. */}
                      <p className="font-bold text-sm">
                        {lead.estimatedValue > 0 ? formatCurrency(lead.estimatedValue, currency) : (lead.budget?.trim() || "—")}
                      </p>
                    </div>
                    <div className="bg-muted/30 rounded-xl p-3 text-center">
                      <Globe className="h-4 w-4 text-muted-foreground mx-auto mb-1" />
                      <p className="text-[10px] text-muted-foreground">{t("drawer.source")}</p>
                      <p className="font-bold text-sm">{sourceLabel(lead.source)}</p>
                    </div>
                  </div>

                  {/* Contact details */}
                  <div>
                    <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-3">{t("drawer.contactInformation")}</h4>
                    <div className="space-y-0 bg-muted/30 rounded-xl p-4">
                      {[
                        { icon: Mail,      label: t("drawer.email"),        value: <span className="inline-flex items-center gap-1.5"><a href={`mailto:${lead.email}`} className="text-primary hover:underline">{lead.email}</a><CopyButton value={lead.email} label="Copy email" /></span> },
                        { icon: Phone,     label: t("drawer.phone"),        value: lead.phone ? <span className="inline-flex items-center gap-1.5" dir="ltr">{lead.phone}<CopyButton value={lead.phone} label="Copy phone number" /></span> : lead.phone },
                        { icon: Building2, label: t("drawer.company"),      value: lead.company },
                        { icon: User,      label: t("drawer.industry"),     value: lead.industry },
                        { icon: MapPin,    label: t("drawer.location"),     value: `${lead.city}, ${lead.country}` },
                        { icon: User,      label: t("drawer.assignedTo"),   value: lead.assignedTo },
                        { icon: Calendar,  label: t("drawer.created"),      value: formatDate(lead.createdDate, "medium") },
                        { icon: Calendar,  label: t("drawer.lastContact"),  value: lead.lastContactDate ? formatDate(lead.lastContactDate, "medium") : "—" },
                        { icon: Calendar,  label: t("drawer.nextFollowUp"), value: lead.nextFollowUp ? formatDate(lead.nextFollowUp, "medium") : "—" },
                      ].map(row => (
                        <div key={row.label} className="flex items-start gap-3 py-2.5 border-b border-border/40 last:border-0">
                          <row.icon className="h-4 w-4 text-muted-foreground mt-0.5 shrink-0" />
                          <div className="flex-1 flex justify-between gap-4 min-w-0">
                            <span className="text-xs text-muted-foreground shrink-0">{row.label}</span>
                            <span className="text-sm font-medium text-right truncate">{row.value}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <LeadEnquiryDetails lead={lead} />

                  {/* Tags */}
                  {lead.tags.length > 0 && (
                    <div>
                      <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">{t("drawer.tags")}</h4>
                      <div className="flex flex-wrap gap-1.5">
                        {lead.tags.map(tag => (
                          <span key={tag} className="inline-flex items-center gap-1 px-2.5 py-1 bg-primary/10 text-primary text-xs rounded-full font-medium">
                            <Tag className="h-2.5 w-2.5" />{tag}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Assignment history — the lead's pipeline handoff trail */}
                  {(assignments.data?.length ?? 0) > 0 && (
                    <div>
                      <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-3 flex items-center gap-1.5">
                        <History className="h-3.5 w-3.5" />{t("drawer.assignmentHistory")}
                      </h4>
                      <div className="space-y-2">
                        {assignments.data!.map(a => (
                          <div key={a.id} className="bg-muted/30 rounded-xl p-3">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-sm font-medium truncate">
                                {a.fromUserName ? `${a.fromUserName} → ` : ""}{a.toUserName || t("drawer.unassigned")}
                              </span>
                              <span className="text-[11px] text-muted-foreground shrink-0">{formatDate(a.createdAt, "medium")}</span>
                            </div>
                            {a.assignedByName && <p className="text-xs text-muted-foreground mt-0.5">{t("drawer.by", { name: a.assignedByName })}</p>}
                            {a.note && <p className="text-xs mt-1 leading-relaxed">{a.note}</p>}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Converted badge */}
                  {lead.status === "converted" && (
                    <div className="bg-primary/5 border border-primary/20 rounded-xl p-4">
                      <div className="flex items-center gap-2 mb-1">
                        <CheckCircle2 className="h-4 w-4 text-primary" />
                        <span className="text-sm font-semibold text-primary">{t("drawer.convertedToDeal")}</span>
                      </div>
                      <p className="text-xs text-muted-foreground">{t("drawer.convertedDescription")}</p>
                      {/* The lead's own story ends at "converted" — win and loss are outcomes of the
                          opportunity it became. Show that result here so the lead is not a dead end. */}
                      {(lead.convertedDealStage === "won" || lead.convertedDealStage === "lost") && (
                        <div className="mt-2 flex items-center gap-2">
                          <span className={cn(
                            "px-2 py-0.5 rounded-full text-[11px] font-bold",
                            lead.convertedDealStage === "won"
                              ? "text-success bg-success/10"
                              : "text-destructive bg-destructive/10",
                          )}>
                            {t(`stage.${lead.convertedDealStage}`)}
                          </span>
                          {lead.convertedDealValue != null && lead.convertedDealValue > 0 && (
                            <span className="text-xs font-semibold">
                              {formatCurrency(lead.convertedDealValue, currency)}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}

              {tab === "journey" && <LeadJourney leadId={leadId} />}

              {tab === "activity" && (
                <ActivityTimeline relatedToType="lead" relatedToId={leadId} relatedToName={lead.fullName} assignedTo={lead.assignedTo} assignedToUserId={lead.assignedToUserId} />
              )}

              {tab === "documents" && (
                <DocumentsPanel relatedToType="lead" relatedToId={leadId} />
              )}

              {tab === "quotations" && canViewQuotes && (
                <CrmQuotationsPanel
                  openPickerSignal={quotePickSignal}
                  party={{
                    // A company lead is quoted in the company's name and addressed to the person.
                    customerName: lead.company?.trim() || lead.fullName,
                    contactName:  lead.fullName,
                    email:        lead.email || undefined,
                    phone:        lead.phone || lead.whatsApp || undefined,
                    address:      [
                      lead.company?.trim() ? `Attn: ${lead.fullName}` : null,
                      [lead.city, lead.country].filter(Boolean).join(", ") || null,
                    ].filter(Boolean).join("\n") || undefined,
                    leadId:       leadId,
                    // Once converted, the account and opportunity are filed alongside the lead.
                    dealId:       lead.convertedDealId,
                    ownerUserId:  lead.assignedToUserId,
                    timeline:     { type: "lead", id: leadId, name: lead.fullName },
                  }}
                />
              )}
            </div>

            {/* Footer */}
            <div className="border-t border-border px-6 py-4 flex items-center gap-2">
              {canEditThis ? (
                <select value={lead.status} disabled={busy}
                  onChange={e => setStatus.mutate({ id: leadId, status: e.target.value })}
                  className="h-9 rounded-lg border border-border bg-background px-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30">
                  {STATUS_OPTIONS.map(s => <option key={s} value={s}>{t(`status.${s}`)}</option>)}
                </select>
              ) : (
                <span className={cn("inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold", sc.color, sc.bg)}>{t(`status.${lead.status}`)}</span>
              )}
              {canEditThis && lead.status !== "converted" && lead.status !== "lost" && lead.status !== "unqualified" && (
                <Button size="sm" className="gap-1.5 h-9 bg-success hover:bg-success/90" disabled={busy}
                  onClick={() => convert.mutate({ id: leadId, body: {} }, { onSuccess: onClose })}>
                  {convert.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ArrowRight className="h-3.5 w-3.5" />}{t("drawer.convertToDeal")}
                </Button>
              )}
              {/* Quotation: pick a Sales template and a ready-to-review quotation is generated for this lead. */}
              {canCreateQuotes && (
                <Button size="sm" variant="outline" className="gap-1.5 h-9" disabled={busy}
                  onClick={() => { setTab("quotations"); setQuotePickSignal(n => n + 1); }}>
                  <FileText className="h-3.5 w-3.5" />{t("drawer.quotationButton", { defaultValue: "Quotation" })}
                </Button>
              )}
              {/* Visa Case is only meaningful for visa/immigration leads — hiding it elsewhere
                  keeps the footer uncluttered. Set the lead's industry to "Visa Services" to force it. */}
              {isVisaLead(lead) && (
                <Can permission="visa.cases.create">
                  <Button size="sm" variant="outline" className="gap-1.5 h-9" disabled={busy} onClick={() => setShowVisa(true)}>
                    <Stamp className="h-3.5 w-3.5" />{t("drawer.visaCase")}
                  </Button>
                </Can>
              )}
              <Can permission="crm.leads.delete">
                <Button variant="ghost" size="sm" className="gap-1.5 h-9 text-destructive hover:bg-destructive/5 ml-auto" disabled={busy}
                  onClick={() => setConfirmDelete(true)}>
                  <Trash2 className="h-3.5 w-3.5" />{t("drawer.delete")}
                </Button>
              </Can>
            </div>

            {/* Delete confirmation */}
            <AnimatePresence>
              {confirmDelete && (
                <>
                  <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
                    className="absolute inset-0 bg-black/40 z-[60]" onClick={() => setConfirmDelete(false)} />
                  <motion.div initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.96 }}
                    className="absolute inset-x-6 top-1/3 z-[61] rounded-xl border border-border bg-background p-5 shadow-2xl">
                    <p className="font-semibold text-sm">{t("drawer.deleteTitle")}</p>
                    <p className="text-sm text-muted-foreground mt-1">
                      {t("drawer.deleteConfirm", { name: lead.fullName })}
                    </p>
                    <div className="flex justify-end gap-2 mt-4">
                      <Button variant="outline" size="sm" onClick={() => setConfirmDelete(false)} disabled={del.isPending}>{t("drawer.cancel")}</Button>
                      <Button size="sm" className="bg-destructive hover:bg-destructive/90 gap-1.5" disabled={del.isPending}
                        onClick={() => del.mutate(leadId, { onSuccess: onClose })}>
                        {del.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}{t("drawer.delete")}
                      </Button>
                    </div>
                  </motion.div>
                </>
              )}
            </AnimatePresence>

            {/* Reassign panel */}
            <AnimatePresence>
              {showReassign && <ReassignPanel lead={lead} onClose={() => setShowReassign(false)} />}
            </AnimatePresence>
          </motion.div>
        </>
      )}
    </AnimatePresence>

    {/* Create a UAE visa case seeded from this lead */}
    <NewCaseWizard
      open={showVisa}
      onClose={() => setShowVisa(false)}
      prefill={{
        customerName: lead.company,
        assignedTo: lead.assignedTo,
        applicant: { firstName: lead.firstName, lastName: lead.lastName },
      }}
    />
    </>
  );
}

