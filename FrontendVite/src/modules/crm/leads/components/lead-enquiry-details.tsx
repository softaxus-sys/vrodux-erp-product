import { useTranslation } from "react-i18next";
import {
  Mail, Phone, Globe, Building2, Calendar, DollarSign, PhoneCall,
  FileText, MessageSquare, TrendingUp, Star, Clock,
} from "lucide-react";
import { cn, formatDate } from "@/lib/utils";
import { URGENCY_META, type LeadDto as Lead } from "@/lib/crm/crm.api";

/** Keys the property panel renders itself — excluded from Form Responses so nothing shows twice. */
const PORTAL_KEYS = ["listing_url", "listing_reference", "listing_id", "agent_name", "agent_email", "agent_phone"];

/** Form Responses minus what the property panel already shows; null when nothing is left. */
function portalExtras(fields?: Record<string, string> | null) {
  if (!fields) return null;
  const rest = Object.fromEntries(
    Object.entries(fields).filter(([k]) => !PORTAL_KEYS.includes(k.trim().toLowerCase())));
  return Object.keys(rest).length > 0 ? rest : null;
}

/**
 * The property enquired about and the portal agent who holds it.
 *
 * The agent matters beyond display: it is the value the intake pipeline matches against a login in
 * this workspace (by email, then by phone) to assign the lead. Showing it is what makes a failed
 * match diagnosable — "we have this agent, but no user here has that address".
 */
function PortalListingPanel({ lead }: { lead: Lead }) {
  const { t } = useTranslation("crm");
  const f = lead.customFields ?? {};
  const get = (k: string) => {
    const hit = Object.entries(f).find(([key]) => key.trim().toLowerCase() === k);
    return hit?.[1]?.trim() || undefined;
  };

  const url = get("listing_url");
  const reference = get("listing_reference");
  const listingId = get("listing_id");
  const agent = get("agent_name");
  const agentEmail = get("agent_email");
  const agentPhone = get("agent_phone");
  if (!url && !reference && !listingId && !agent && !agentEmail && !agentPhone) return null;

  return (
    <div>
      <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-3">
        {t("drawer.propertyAndAgent", { defaultValue: "Property & Listing Agent" })}
      </h4>
      <div className="space-y-0 bg-muted/30 rounded-xl p-4">
        {url && (
          <div className="flex items-start gap-3 py-2.5 border-b border-border/40">
            <Building2 className="h-4 w-4 text-muted-foreground mt-0.5 shrink-0" />
            <div className="flex-1 flex justify-between gap-4 min-w-0">
              <span className="text-xs text-muted-foreground shrink-0">{t("drawer.listing", { defaultValue: "Listing" })}</span>
              {/* noreferrer as well as noopener: the target is a third-party portal page. */}
              <a href={url} target="_blank" rel="noopener noreferrer"
                className="text-sm font-medium text-primary hover:underline truncate">
                {t("drawer.openListing", { defaultValue: "Open on portal" })}
              </a>
            </div>
          </div>
        )}
        {[
          { label: t("drawer.reference", { defaultValue: "Reference" }), value: reference },
          { label: t("drawer.listingId", { defaultValue: "Listing ID" }), value: listingId },
          { label: t("drawer.listingAgent", { defaultValue: "Listing agent" }), value: agent },
        ].filter(r => r.value).map(row => (
          <div key={row.label} className="flex items-start gap-3 py-2.5 border-b border-border/40">
            <FileText className="h-4 w-4 text-muted-foreground mt-0.5 shrink-0" />
            <div className="flex-1 flex justify-between gap-4 min-w-0">
              <span className="text-xs text-muted-foreground shrink-0">{row.label}</span>
              <span className="text-sm font-medium text-right truncate">{row.value}</span>
            </div>
          </div>
        ))}
        {agentEmail && (
          <div className="flex items-start gap-3 py-2.5 border-b border-border/40">
            <Mail className="h-4 w-4 text-muted-foreground mt-0.5 shrink-0" />
            <div className="flex-1 flex justify-between gap-4 min-w-0">
              <span className="text-xs text-muted-foreground shrink-0">{t("drawer.agentEmail", { defaultValue: "Agent email" })}</span>
              <a href={`mailto:${agentEmail}`} className="text-sm font-medium text-primary hover:underline truncate">{agentEmail}</a>
            </div>
          </div>
        )}
        {agentPhone && (
          <div className="flex items-start gap-3 py-2.5 border-b border-border/40 last:border-0">
            <Phone className="h-4 w-4 text-muted-foreground mt-0.5 shrink-0" />
            <div className="flex-1 flex justify-between gap-4 min-w-0">
              <span className="text-xs text-muted-foreground shrink-0">{t("drawer.agentPhone", { defaultValue: "Agent phone" })}</span>
              <a href={`tel:${agentPhone}`} dir="ltr" className="text-sm font-medium text-primary hover:underline truncate">{agentPhone}</a>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * What the lead actually asked for and where they came from: requirements, marketing attribution,
 * the portal listing, form responses and notes. Shared by the lead drawer and by the opportunity and
 * account drawers, so a converted lead reads the same wherever it is opened from. Each section
 * renders only when it has data.
 */
export function LeadEnquiryDetails({ lead }: { lead: Lead }) {
  const { t } = useTranslation("crm");
  return (
    <>
      {/* Requirements — captured from the lead-gen form */}
      {(lead.whatsApp || lead.contactLink || lead.interestedIn || lead.budget || lead.message || lead.purchaseTimeframe) && (
        <div>
          <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-3">{t("drawer.requirements")}</h4>
          {/* The portal only measures an agent's response time when they reply through its own link. */}
          {lead.contactLink && (
            <a href={lead.contactLink} target="_blank" rel="noreferrer"
              className="mb-3 flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-3 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700">
              <MessageSquare className="h-4 w-4" />
              {t("drawer.replyViaPortal", {
                defaultValue: "Reply on WhatsApp via {{portal}} (tracked)",
                portal: lead.platform ? lead.platform.charAt(0).toUpperCase() + lead.platform.slice(1) : "portal",
              })}
            </a>
          )}
          <div className="space-y-0 bg-muted/30 rounded-xl p-4">
            {lead.purchaseTimeframe && (
              <div className="flex items-start gap-3 py-2.5 border-b border-border/40">
                <Clock className="h-4 w-4 text-muted-foreground mt-0.5 shrink-0" />
                <div className="flex-1 flex justify-between items-center gap-4 min-w-0">
                  <span className="text-xs text-muted-foreground shrink-0">{t("drawer.planningToBuy")}</span>
                  <span className="flex items-center gap-2 min-w-0">
                    <span className="text-sm font-medium text-right truncate">{lead.purchaseTimeframe}</span>
                    {lead.purchaseUrgency && lead.purchaseUrgency !== "unknown" && URGENCY_META[lead.purchaseUrgency] && (
                      <span className={cn("shrink-0 px-2 py-0.5 rounded-full text-[10px] font-semibold",
                        URGENCY_META[lead.purchaseUrgency].color, URGENCY_META[lead.purchaseUrgency].bg)}>
                        {URGENCY_META[lead.purchaseUrgency].label}
                      </span>
                    )}
                  </span>
                </div>
              </div>
            )}
            {[
              { icon: PhoneCall,       label: t("drawer.whatsapp"),     value: lead.whatsApp
                  ? <a href={lead.contactLink ?? `https://wa.me/${(lead.whatsApp || "").replace(/[^\d]/g, "")}`} target="_blank" rel="noreferrer" className="text-primary hover:underline">{lead.whatsApp}</a>
                  : null },
              { icon: Star,            label: t("drawer.interestedIn"), value: lead.interestedIn },
              { icon: DollarSign,      label: t("drawer.budget"),       value: lead.budget },
            ].filter(r => r.value).map(row => (
              <div key={row.label} className="flex items-start gap-3 py-2.5 border-b border-border/40 last:border-0">
                <row.icon className="h-4 w-4 text-muted-foreground mt-0.5 shrink-0" />
                <div className="flex-1 flex justify-between gap-4 min-w-0">
                  <span className="text-xs text-muted-foreground shrink-0">{row.label}</span>
                  <span className="text-sm font-medium text-right truncate">{row.value}</span>
                </div>
              </div>
            ))}
            {lead.message && (
              <div className="flex items-start gap-3 py-2.5">
                <MessageSquare className="h-4 w-4 text-muted-foreground mt-0.5 shrink-0" />
                <div className="min-w-0">
                  <span className="text-xs text-muted-foreground">{t("drawer.message")}</span>
                  <p className="text-sm mt-0.5 leading-relaxed whitespace-pre-wrap">{lead.message}</p>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Marketing / attribution — where the lead came from */}
      {(lead.platform || lead.campaign || lead.formName || lead.adName || lead.adSetName || lead.isOrganic != null || lead.platformCreatedTime) && (
        <div>
          <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-3">{t("drawer.marketingAttribution")}</h4>
          <div className="space-y-0 bg-muted/30 rounded-xl p-4">
            {[
              { icon: Globe,      label: t("drawer.platform"),    value: lead.platform ? <span className="capitalize">{lead.platform}</span> : null },
              { icon: TrendingUp, label: t("drawer.campaign"),    value: lead.campaign },
              { icon: FileText,   label: t("drawer.form"),        value: lead.formName },
              { icon: FileText,   label: t("drawer.ad"),          value: lead.adName },
              { icon: FileText,   label: t("drawer.adSet"),       value: lead.adSetName },
              { icon: TrendingUp, label: t("drawer.trafficType"), value: lead.isOrganic == null ? null : (lead.isOrganic ? t("drawer.organic") : t("drawer.paid")) },
              { icon: Calendar,   label: t("drawer.submitted"),   value: lead.platformCreatedTime ? formatDate(lead.platformCreatedTime, "medium") : null },
            ].filter(r => r.value).map(row => (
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
      )}

      {/* Property & listing agent — portal enquiries (Bayut / dubizzle / Property Finder).
          Pulled out of the Form Responses catch-all because a rep opening a portal lead
          needs the property and whose listing it is first, not buried in a key/value dump. */}
      <PortalListingPanel lead={lead} />

      {/* Form responses — survey Q&A / custom questions (catch-all) */}
      {portalExtras(lead.customFields) && (
        <div>
          <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-3">{t("drawer.formResponses")}</h4>
          <div className="space-y-0 bg-muted/30 rounded-xl p-4">
            {Object.entries(portalExtras(lead.customFields)!).map(([q, a]) => (
              <div key={q} className="py-2.5 border-b border-border/40 last:border-0">
                <p className="text-xs text-muted-foreground capitalize">{q.replace(/[_-]/g, " ")}</p>
                <p className="text-sm font-medium mt-0.5 leading-relaxed whitespace-pre-wrap">{a}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Notes */}
      {lead.notes && (
        <div>
          <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">{t("drawer.notes")}</h4>
          <p className="text-sm text-muted-foreground bg-muted/30 rounded-xl p-3 leading-relaxed">{lead.notes}</p>
        </div>
      )}
    </>
  );
}
