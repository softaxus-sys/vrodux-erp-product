import type { useNavigationContainerRef } from "@react-navigation/native";
import type { AppTabParamList } from "@/navigation/types";

/**
 * Where tapping an alert should go. The server attaches a web-style link to each alert
 * ("/crm/leads?lead=<id>", "/hr/leaves", ...) because it was written for the web app; this turns that
 * link into a screen the phone actually has. One place, used by both the bell list and a tapped push,
 * so the two cannot disagree.
 *
 * Returns null when the phone has no matching screen (SEO, online store, settings pages, ...). The list
 * then just shows the alert in full instead of pretending a tap did something.
 */
export interface NotificationTarget {
  /** Short action shown on the row, e.g. "Open lead". */
  label: string;
  /** The bottom-tab route. */
  tab: keyof AppTabParamList;
  screen?: string;
  params?: Record<string, unknown>;
}

interface Source {
  link?: string | null;
  relatedToType?: string | null;
  relatedToId?: string | null;
}

const ID = "([0-9a-fA-F-]{36})";
const q = (link: string, key: string) => new RegExp(`[?&]${key}=${ID}`).exec(link)?.[1];

export function notificationTarget(n: Source): NotificationTarget | null {
  const link = n.link ?? "";
  const path = link.split("?")[0];

  const lead = q(link, "lead") ?? (n.relatedToType === "lead" ? n.relatedToId ?? undefined : undefined);
  if (path.startsWith("/crm/leads") || (!path && lead)) {
    return lead ? { label: "Open lead", tab: "Leads", screen: "LeadDetail", params: { leadId: lead, leadName: "Lead" } } : { label: "Open leads", tab: "Leads" };
  }
  if (path.startsWith("/crm/pipeline")) {
    const deal = q(link, "deal");
    return deal ? { label: "Open opportunity", tab: "Pipeline", screen: "DealDetail", params: { dealId: deal, dealTitle: "Opportunity" } } : { label: "Open pipeline", tab: "Pipeline" };
  }
  if (path.startsWith("/crm/customers")) {
    const account = q(link, "customer");
    return account ? { label: "Open account", tab: "Leads", screen: "AccountDetail", params: { accountId: account, accountName: "Account" } } : { label: "Open accounts", tab: "Leads", screen: "AccountsList" };
  }
  if (path.startsWith("/crm/activities")) return { label: "Open tasks", tab: "Leads", screen: "Activities" };

  // Things waiting for a decision all live on the Approvals screen.
  if (path === "/hr/leaves" || path === "/hr/payroll" || path.startsWith("/purchase/approvals")) return { label: "Review", tab: "Approvals" };
  if (path.startsWith("/hr")) return { label: "Open HR", tab: "HR" };

  if (path.startsWith("/project-management")) {
    const issue = q(link, "issue");
    return issue ? { label: "Open issue", tab: "Projects", screen: "IssueDetail", params: { issueId: issue, issueKey: "Issue" } } : { label: "Open projects", tab: "Projects" };
  }

  if (path.startsWith("/lead-generation")) {
    const thread = q(link, "thread");
    if (thread) return { label: "Open reply", tab: "LeadGen", screen: "LgThread", params: { id: thread, subject: "Reply" } };
    if (path.endsWith("/mailboxes")) return { label: "Open mailboxes", tab: "LeadGen", screen: "LgMailboxes" };
    const search = q(link, "search");
    if (path.endsWith("/prospects") && search) return { label: "Open results", tab: "LeadGen", screen: "LgProspects", params: { searchId: search, searchName: "Search" } };
    return { label: "Open Lead Generation", tab: "LeadGen" };
  }

  if (path.startsWith("/real-estate")) {
    const property = q(link, "propertyId");
    return property ? { label: "Open property", tab: "RealEstate", screen: "PropertyDetail", params: { propertyId: property, propertyName: "Property" } } : { label: "Open Real Estate", tab: "RealEstate" };
  }
  if (path.startsWith("/sales")) return { label: "Open Sales", tab: "Sales" };
  if (path.startsWith("/finance")) return { label: "Open Finance", tab: "Finance" };
  if (path.startsWith("/manufacturing")) return { label: "Open Manufacturing", tab: "Manufacturing" };
  if (path.startsWith("/trade")) return { label: "Open Import / Export", tab: "Trade" };

  return null;
}

/** What a tapped push carries: a new-lead push names the lead; everything else carries the same link as the bell. */
export function pushTarget(data: { type?: string; leadId?: string; link?: string } | undefined): NotificationTarget | null {
  if (!data) return null;
  if (data.type === "lead" && data.leadId) return notificationTarget({ relatedToType: "lead", relatedToId: data.leadId });
  return notificationTarget({ link: data.link });
}

/** Navigates, or returns false when this session has no such screen (module not subscribed, access revoked). */
export function openNotificationTarget(
  navRef: ReturnType<typeof useNavigationContainerRef<AppTabParamList>>,
  target: NotificationTarget,
): boolean {
  if (!navRef.isReady()) return false;
  // A tab only exists as a route when this session holds access to it (tab-config.ts). An alert can be
  // tapped after that access was revoked, so check rather than let an unregistered navigate throw.
  if (!navRef.getState()?.routeNames?.includes(target.tab)) return false;
  try {
    const nav = navRef as unknown as { navigate: (name: string, params?: unknown) => void };
    if (target.screen) nav.navigate(target.tab, { screen: target.screen, params: target.params });
    else nav.navigate(target.tab);
    return true;
  } catch {
    // Best-effort deep link -- worst case the person opens the screen from its tab.
    return false;
  }
}
