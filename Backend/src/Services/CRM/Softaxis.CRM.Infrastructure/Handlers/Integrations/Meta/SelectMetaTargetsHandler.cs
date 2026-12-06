using Microsoft.EntityFrameworkCore;
using Softaxis.BuildingBlocks.Application.CQRS;
using Softaxis.BuildingBlocks.Domain.Results;
using Softaxis.CRM.Application.Integrations.Commands;
using Softaxis.CRM.Application.LeadIntake.Abstractions;
using Softaxis.CRM.Domain.Entities.Integrations;
using Softaxis.CRM.Infrastructure.Integrations.Providers.Meta;
using Softaxis.CRM.Infrastructure.Persistence;

namespace Softaxis.CRM.Infrastructure.Handlers.Integrations.Meta;

/// <summary>
/// Finalize Meta setup: enable the chosen pages, (re)create the selected form resources,
/// subscribe each page to leadgen webhooks, and mark the integration connected. Authenticated,
/// so new rows are tenant-stamped automatically.
/// </summary>
internal sealed class SelectMetaTargetsHandler(CrmDbContext db, MetaGraphClient graph, ISecretProtector protector)
    : ICommandHandler<SelectMetaTargetsCommand>
{
    public async Task<Result> Handle(SelectMetaTargetsCommand cmd, CancellationToken ct)
    {
        var integration = await db.Integrations.Include(x => x.Resources)
            .FirstOrDefaultAsync(x => x.Id == cmd.IntegrationId && !x.IsDeleted, ct);
        if (integration is null)
            return Result.Failure(Error.NotFoundById("Integration", cmd.IntegrationId));

        // Reset form selections; we recreate from the request.
        var oldForms = integration.Resources.Where(r => r.ResourceType == "form").ToList();
        db.IntegrationResources.RemoveRange(oldForms);

        var selectedPageIds = cmd.Pages.Select(p => p.PageId).ToHashSet();
        var subscribed = 0;
        var newForms = new List<IntegrationResource>();

        // Snapshot page resources first — we add form resources to the same collection below.
        var pageResources = integration.Resources.Where(r => r.ResourceType == "page").ToList();
        foreach (var pageRes in pageResources)
        {
            var enabled = selectedPageIds.Contains(pageRes.ExternalId);
            pageRes.SetEnabled(enabled);
            if (!enabled || pageRes.AccessToken is null) continue;

            var token = protector.Unprotect(pageRes.AccessToken)!;
            if (await graph.SubscribePageAsync(pageRes.ExternalId, token, ct)) subscribed++;

            var sel = cmd.Pages.First(p => p.PageId == pageRes.ExternalId);
            foreach (var form in sel.Forms)
            {
                var res = new IntegrationResource(integration.Id, "form", form.FormId, form.Name, pageRes.ExternalId);
                res.SetEnabled(true);
                newForms.Add(res);
            }
        }

        foreach (var res in newForms) integration.Resources.Add(res);

        // Selecting nothing is a legitimate request: it switches every page off, which is how a workspace
        // stops receiving a page's leads (e.g. connected by mistake). Only a non-empty selection that
        // cannot subscribe is an error.
        if (subscribed == 0 && selectedPageIds.Count > 0)
            return Result.Failure(Error.Custom("Integration.Conflict",
                "Could not subscribe any selected page to webhooks — check the page permissions."));

        integration.MarkConnected();
        await db.SaveChangesAsync(ct);
        return Result.Success();
    }
}
