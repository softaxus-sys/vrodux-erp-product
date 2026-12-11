import { issuesApi } from "@/lib/project-management/issues.api";

/**
 * Alert links are written by the server and a few do not match a page address as they stand.
 * This turns one into somewhere the web app can really go.
 *   /project-management/issues?issue={id}  -> the issue's own project page, which needs the project id
 *   /seo/sites/{id}                        -> the sites page with that site's drawer open
 * Everything else is already a page address and passes through. Never throws: a link that cannot be
 * resolved falls back to the module's start page rather than a dead end.
 */
export async function resolveNotificationLink(link: string): Promise<string> {
  const issue = /^\/project-management\/issues\?(?:.*&)?issue=([0-9a-fA-F-]{36})/.exec(link)?.[1];
  if (issue) {
    try {
      const i = await issuesApi.getById(issue);
      return `/project-management/${i.projectId}/issues?issue=${issue}`;
    } catch {
      return "/project-management";
    }
  }

  const site = /^\/seo\/sites\/([0-9a-fA-F-]{36})/.exec(link)?.[1];
  if (site) return `/seo/sites?site=${site}`;

  return link;
}
