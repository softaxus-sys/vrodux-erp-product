import type { AccountExportRow, DealExportRow, ExportDataset, LeadExportRow } from "@/lib/admin/crm-export.api";

export interface ExportColumn<T> {
  key: string;
  header: string;
  get: (r: T) => string | number;
  /** Part of the printable PDF summary. */
  pdf?: boolean;
  /** Ticked when the popup opens. */
  defaultOn?: boolean;
}

/** The server sends UTC without a trailing Z. Show it as an explicit UTC date-time, never as local time. */
const utc = (v: string | null | undefined) => (v ? v.replace("T", " ").slice(0, 16) : "");
const yn = (b: boolean | null | undefined) => (b == null ? "" : b ? "Yes" : "No");

const on = <T,>(c: ExportColumn<T>): ExportColumn<T> => ({ defaultOn: true, ...c });

export const LEAD_COLUMNS: ExportColumn<LeadExportRow>[] = [
  { key: "createdAt", header: "Created (UTC)", get: r => utc(r.createdAt), pdf: true },
  { key: "firstName", header: "First name", get: r => r.firstName, pdf: true },
  { key: "lastName", header: "Last name", get: r => r.lastName, pdf: true },
  { key: "company", header: "Company", get: r => r.company, pdf: true },
  { key: "title", header: "Job title", get: r => r.title },
  { key: "email", header: "Email", get: r => r.email, pdf: true },
  { key: "phone", header: "Phone", get: r => r.phone, pdf: true },
  { key: "whatsApp", header: "WhatsApp", get: r => r.whatsApp ?? "" },
  { key: "country", header: "Country", get: r => r.country },
  { key: "city", header: "City", get: r => r.city },
  { key: "source", header: "Source", get: r => r.source, pdf: true },
  { key: "platform", header: "Platform", get: r => r.platform ?? "" },
  { key: "campaign", header: "Campaign", get: r => r.campaign ?? "" },
  { key: "formName", header: "Form", get: r => r.formName ?? "" },
  { key: "adName", header: "Ad", get: r => r.adName ?? "" },
  { key: "adSetName", header: "Ad set", get: r => r.adSetName ?? "" },
  { key: "organic", header: "Organic", get: r => yn(r.isOrganic) },
  { key: "status", header: "Status", get: r => r.status, pdf: true },
  { key: "priority", header: "Priority", get: r => r.priority },
  { key: "score", header: "Score", get: r => r.score, pdf: true },
  { key: "estimatedValue", header: "Estimated value", get: r => r.estimatedValue, pdf: true },
  { key: "currency", header: "Currency", get: r => r.currency },
  { key: "budget", header: "Budget", get: r => r.budget ?? "" },
  { key: "interestedIn", header: "Interested in", get: r => r.interestedIn ?? "" },
  { key: "timeframe", header: "Planning to buy", get: r => r.purchaseTimeframe ?? "" },
  { key: "message", header: "Message", get: r => r.message ?? "" },
  { key: "notes", header: "Notes", get: r => r.notes ?? "" },
  { key: "assignedTo", header: "Assigned to", get: r => r.assignedTo, pdf: true },
  { key: "team", header: "Team", get: r => r.team ?? "" },
  { key: "convertedAt", header: "Converted (UTC)", get: r => utc(r.convertedAt) },
  { key: "lastContact", header: "Last contact", get: r => r.lastContactDate ?? "" },
  { key: "nextFollowUp", header: "Next follow-up", get: r => r.nextFollowUp ?? "" },
  { key: "tags", header: "Tags", get: r => r.tags },
  { key: "formResponses", header: "Form responses", get: r => r.formResponses },
  { key: "deleted", header: "Deleted", get: r => (r.isDeleted ? "Yes" : "") },
  { key: "id", header: "Lead ID", get: r => r.leadId },
].map(c => on(c as ExportColumn<LeadExportRow>));

export const DEAL_COLUMNS: ExportColumn<DealExportRow>[] = [
  { key: "createdAt", header: "Created (UTC)", get: r => utc(r.createdAt), pdf: true },
  { key: "title", header: "Opportunity", get: r => r.title, pdf: true },
  { key: "company", header: "Company", get: r => r.company, pdf: true },
  { key: "stage", header: "Stage", get: r => r.stage, pdf: true },
  { key: "value", header: "Value", get: r => r.value, pdf: true },
  { key: "closedValue", header: "Closed value", get: r => r.closedValue ?? "" },
  { key: "currency", header: "Currency", get: r => r.currency },
  { key: "probability", header: "Probability %", get: r => r.probability },
  { key: "forecast", header: "Forecast category", get: r => r.forecastCategory },
  { key: "expectedClose", header: "Expected close", get: r => r.expectedCloseDate, pdf: true },
  { key: "closedAt", header: "Closed (UTC)", get: r => utc(r.closedAt) },
  { key: "lossReason", header: "Loss reason", get: r => r.lossReason ?? "" },
  { key: "priority", header: "Priority", get: r => r.priority },
  { key: "assignedTo", header: "Assigned to", get: r => r.assignedTo, pdf: true },
  { key: "team", header: "Team", get: r => r.team ?? "" },
  { key: "source", header: "Source", get: r => r.source },
  { key: "industry", header: "Industry", get: r => r.industry },
  { key: "description", header: "Description", get: r => r.description },
  { key: "nextAction", header: "Next action", get: r => r.nextAction ?? "" },
  { key: "nextActionDate", header: "Next action date", get: r => r.nextActionDate ?? "" },
  { key: "tags", header: "Tags", get: r => r.tags },
  { key: "deleted", header: "Deleted", get: r => (r.isDeleted ? "Yes" : "") },
  { key: "id", header: "Opportunity ID", get: r => r.dealId },
  { key: "accountId", header: "Account ID", get: r => r.accountId ?? "" },
].map(c => on(c as ExportColumn<DealExportRow>));

export const ACCOUNT_COLUMNS: ExportColumn<AccountExportRow>[] = [
  { key: "createdAt", header: "Created (UTC)", get: r => utc(r.createdAt), pdf: true },
  { key: "name", header: "Account", get: r => r.name, pdf: true },
  { key: "tradeName", header: "Trade name", get: r => r.tradeName ?? "" },
  { key: "industry", header: "Industry", get: r => r.industry },
  { key: "website", header: "Website", get: r => r.website ?? "" },
  { key: "country", header: "Country", get: r => r.country },
  { key: "city", header: "City", get: r => r.city },
  { key: "address", header: "Address", get: r => r.address },
  { key: "phone", header: "Phone", get: r => r.phone, pdf: true },
  { key: "email", header: "Email", get: r => r.email, pdf: true },
  { key: "status", header: "Status", get: r => r.status, pdf: true },
  { key: "tier", header: "Tier", get: r => r.tier },
  { key: "accountManager", header: "Account manager", get: r => r.accountManager, pdf: true },
  { key: "team", header: "Team", get: r => r.team ?? "" },
  { key: "since", header: "Customer since", get: r => r.since },
  { key: "totalRevenue", header: "Total revenue", get: r => r.totalRevenue, pdf: true },
  { key: "openDeals", header: "Open opportunities", get: r => r.openDeals },
  { key: "currency", header: "Currency", get: r => r.currency },
  { key: "employees", header: "Employees", get: r => r.employees ?? "" },
  { key: "renewal", header: "Contract renewal", get: r => r.contractRenewal ?? "" },
  { key: "paymentTerms", header: "Payment terms", get: r => r.paymentTerms ?? "" },
  { key: "description", header: "Description", get: r => r.description },
  { key: "tags", header: "Tags", get: r => r.tags },
  { key: "deleted", header: "Deleted", get: r => (r.isDeleted ? "Yes" : "") },
  { key: "id", header: "Account ID", get: r => r.accountId },
].map(c => on(c as ExportColumn<AccountExportRow>));

export interface DatasetDef {
  id: ExportDataset;
  label: string;
  noun: string;
  /** Statuses (leads / accounts) or stages (opportunities) that can be picked. */
  statuses: { value: string; label: string }[];
  statusLabel: string;
  /** The dates the range can apply to; the first is the default. */
  dateBasis: { value: "created" | "converted" | "closed"; label: string }[];
  columns: ExportColumn<any>[];
}

export const DATASETS: DatasetDef[] = [
  {
    id: "leads", label: "Leads", noun: "leads", statusLabel: "Lead status",
    statuses: ["new", "contacted", "qualified", "converted", "unqualified", "lost"].map(v => ({ value: v, label: cap(v) })),
    dateBasis: [{ value: "created", label: "Date created" }, { value: "converted", label: "Date converted" }],
    columns: LEAD_COLUMNS,
  },
  {
    id: "deals", label: "Opportunities", noun: "opportunities", statusLabel: "Stage",
    statuses: ["lead", "qualified", "proposal", "negotiation", "won", "lost"].map(v => ({ value: v, label: cap(v) })),
    dateBasis: [{ value: "created", label: "Date created" }, { value: "closed", label: "Date won / lost" }],
    columns: DEAL_COLUMNS,
  },
  {
    id: "accounts", label: "Accounts", noun: "accounts", statusLabel: "Account status",
    statuses: [["active", "Active"], ["inactive", "Inactive"], ["at_risk", "At risk"], ["churned", "Churned"]].map(([value, label]) => ({ value, label })),
    dateBasis: [{ value: "created", label: "Date created" }],
    columns: ACCOUNT_COLUMNS,
  },
];

function cap(s: string) { return s[0].toUpperCase() + s.slice(1); }
