using Softaxis.CRM.Domain.Entities.Integrations;

namespace Softaxis.CRM.Infrastructure.Integrations.Providers.Meta;

/// <summary>
/// Decides whether one workspace's Meta connection should receive a given lead.
///
/// <para>A Facebook login exposes EVERY page the person administers, so connecting records all of them
/// (switched off) and the tenant then ticks the forms it wants. Webhooks arrive per page, so the
/// question "does this connection want this lead?" has to be answered from what the tenant actually
/// ticked — an enabled page AND an enabled form. Matching on the page row alone sent every lead of a
/// shared Facebook account to every workspace that had ever authorised it.</para>
/// </summary>
internal static class MetaRouting
{
    public static bool Accepts(Integration integration, string? pageId, string? formId)
    {
        if (string.IsNullOrWhiteSpace(pageId)) return false;

        var pageOn = integration.Resources.Any(r =>
            r.ResourceType == "page" && r.Enabled && r.ExternalId == pageId);
        if (!pageOn) return false;

        // Meta always names the form on a leadgen event. If it somehow does not, the page switch is
        // all there is to go on.
        if (string.IsNullOrWhiteSpace(formId)) return true;

        // An enabled page with no ticked form wants nothing — it must not default to "everything".
        return integration.Resources.Any(r =>
            r.ResourceType == "form" && r.Enabled && r.ParentExternalId == pageId && r.ExternalId == formId);
    }
}
