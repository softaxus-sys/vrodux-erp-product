// CRM answers with plain JSON, not the Identity { success, data } envelope, so this uses rawApiClient.
// apiClient would reject every successful reply as "HTTP 200".
import { rawApiClient } from "@/lib/api-client";
import { getApiBaseUrl } from "@/lib/desktop";

const BASE = `${getApiBaseUrl()}/api/admin/crm/tenants`;

/**
 * Platform operators exporting one workspace's CRM leads. Super admin only — the server refuses anyone else.
 */

export interface LeadExportFilter {
  status?: string;
  /** yyyy-MM-dd, inclusive (UTC). */
  from?: string;
  to?: string;
  includeDeleted?: boolean;
}

export interface LeadExportCount {
  total: number;
  /** The most one export will contain. */
  exportLimit: number;
  byStatus: { status: string; count: number }[];
  oldest: string | null;
  newest: string | null;
}

export interface LeadExportRow {
  leadId: string; createdAt: string; firstName: string; lastName: string; company: string; title: string; industry: string;
  email: string; phone: string; whatsApp: string | null; country: string; city: string;
  source: string; platform: string | null; campaign: string | null; formName: string | null; adName: string | null;
  adSetName: string | null; isOrganic: boolean | null;
  status: string; priority: string; score: number; estimatedValue: number; currency: string;
  budget: string | null; interestedIn: string | null; purchaseTimeframe: string | null; message: string | null; notes: string | null;
  assignedTo: string; team: string | null; convertedAt: string | null; lastContactDate: string | null; nextFollowUp: string | null;
  tags: string; formResponses: string; isDeleted: boolean;
}

export interface LeadExport {
  tenantId: string; exportedAt: string; total: number; limit: number;
  /** More leads matched than one export holds; the newest are included. */
  truncated: boolean;
  rows: LeadExportRow[];
}

function qs(f: LeadExportFilter): string {
  const p = new URLSearchParams();
  if (f.status && f.status !== "all") p.set("status", f.status);
  if (f.from) p.set("from", f.from);
  if (f.to) p.set("to", f.to);
  if (f.includeDeleted) p.set("includeDeleted", "true");
  const s = p.toString();
  return s ? `?${s}` : "";
}

export type ExportDataset = "leads" | "deals" | "accounts";

/** What a super admin may pick in the export popup. Same shape for every dataset. */
export interface ExportOptions {
  /** Any of these statuses (leads), stages (opportunities) or account statuses. Empty = all. */
  statuses: string[];
  /** yyyy-MM-dd, inclusive (UTC). */
  from?: string;
  to?: string;
  /** Which date the range applies to: created everywhere, "converted" for leads, "closed" for opportunities. */
  dateBasis: "created" | "converted" | "closed";
  includeDeleted: boolean;
}

export interface DealExportRow {
  dealId: string; createdAt: string; title: string; company: string; accountId: string | null;
  value: number; closedValue: number | null; currency: string; stage: string; probability: number; forecastCategory: string;
  lossReason: string | null; expectedCloseDate: string; closedAt: string | null; priority: string;
  assignedTo: string; team: string | null; source: string; industry: string; description: string;
  nextAction: string | null; nextActionDate: string | null; tags: string; isDeleted: boolean;
}

export interface AccountExportRow {
  accountId: string; createdAt: string; name: string; tradeName: string | null; industry: string; website: string | null;
  country: string; city: string; address: string; phone: string; email: string; status: string; tier: string;
  accountManager: string; team: string | null; since: string; totalRevenue: number; openDeals: number; currency: string;
  employees: string | null; contractRenewal: string | null; paymentTerms: string | null; description: string; tags: string; isDeleted: boolean;
}

export interface DatasetExport<T> {
  tenantId: string; exportedAt: string; total: number; limit: number; truncated: boolean; rows: T[];
}

function optsQs(o: ExportOptions): string {
  const p = new URLSearchParams();
  if (o.statuses.length) p.set("statuses", o.statuses.join(","));
  if (o.from) p.set("from", o.from);
  if (o.to) p.set("to", o.to);
  if (o.dateBasis !== "created") p.set("dateBasis", o.dateBasis);
  if (o.includeDeleted) p.set("includeDeleted", "true");
  const s = p.toString();
  return s ? `?${s}` : "";
}

const path = (tenantId: string, d: ExportDataset, what: "count" | "export") =>
  `${BASE}/${tenantId}/${d}/${what}`;

export const crmExportApi = {
  count: (tenantId: string, f: LeadExportFilter): Promise<LeadExportCount> =>
    rawApiClient.get<LeadExportCount>(`${BASE}/${tenantId}/leads/count${qs(f)}`),
  export: (tenantId: string, f: LeadExportFilter): Promise<LeadExport> =>
    rawApiClient.get<LeadExport>(`${BASE}/${tenantId}/leads/export${qs(f)}`),

  /** The popup's calls: any dataset, any of several statuses, a date range on the chosen date. */
  countOf: (tenantId: string, d: ExportDataset, o: ExportOptions): Promise<LeadExportCount> =>
    rawApiClient.get<LeadExportCount>(`${path(tenantId, d, "count")}${optsQs(o)}`),
  exportOf: <T,>(tenantId: string, d: ExportDataset, o: ExportOptions): Promise<DatasetExport<T>> =>
    rawApiClient.get<DatasetExport<T>>(`${path(tenantId, d, "export")}${optsQs(o)}`),
};
