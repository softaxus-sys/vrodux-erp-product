using System.Globalization;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Softaxis.BuildingBlocks.Application.CQRS;
using Softaxis.BuildingBlocks.Domain.Results;
using Softaxis.BuildingBlocks.Infrastructure.Persistence;
using Softaxis.CRM.Application.Abstractions;
using Softaxis.CRM.Application.AdminExport;
using Softaxis.CRM.Domain.Entities;
using Softaxis.CRM.Infrastructure.Persistence;

namespace Softaxis.CRM.Infrastructure.Handlers.AdminExport;

/// <summary>
/// Platform-operator view of ONE workspace's leads. The caller is a super admin (enforced by the
/// controller's policy), so the usual access tiers do not apply — but the workspace is always named
/// explicitly: the tenant filter is bypassed for a super admin, so without the explicit predicate this
/// would read every workspace's leads at once.
/// </summary>
internal static class AdminLeadQuery
{
    public const int ExportLimit = 50_000;

    public static IQueryable<Lead> For(CrmDbContext db, Guid tenantId, AdminLeadFilter f)
    {
        var q = db.Leads.IgnoreQueryFilters().AsNoTracking()
            .Where(l => EF.Property<Guid?>(l, TenantIsolation.Column) == tenantId);

        if (!f.IncludeDeleted) q = q.Where(l => !l.IsDeleted);
        var statuses = List(f.Statuses, f.Status);
        if (statuses.Count > 0) q = q.Where(l => statuses.Contains(l.Status));

        var start = Day(f.From) is { } from ? from.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc) : (DateTime?)null;
        var end   = Day(f.To) is { } to ? to.AddDays(1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc) : (DateTime?)null;
        if (f.DateBasis == "converted")
        {
            // Only converted leads carry a conversion date; asking for a window on it excludes the rest by design.
            if (start != null) q = q.Where(l => l.ConvertedAt != null && l.ConvertedAt >= start);
            if (end != null)   q = q.Where(l => l.ConvertedAt != null && l.ConvertedAt < end);
        }
        else
        {
            if (start != null) q = q.Where(l => l.CreatedAt >= start);
            if (end != null)   q = q.Where(l => l.CreatedAt < end);
        }
        return q;
    }

    /// <summary>"a,b" plus an older single value, trimmed, lower-cased, without blanks or repeats.</summary>
    public static List<string> List(string? many, string? one = null) =>
        ((many ?? "") + "," + (one ?? "")).Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(x => x.ToLowerInvariant()).Distinct().ToList();

    public static DateOnly? Day(string? s) =>
        DateOnly.TryParseExact(s, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) ? d : null;
}

internal sealed class GetAdminLeadCountHandler(CrmDbContext db) : IQueryHandler<GetAdminLeadCountQuery, AdminLeadCountDto>
{
    public async Task<Result<AdminLeadCountDto>> Handle(GetAdminLeadCountQuery q, CancellationToken ct)
    {
        var leads = AdminLeadQuery.For(db, q.TenantId, q.Filter);

        var byStatus = await leads.GroupBy(l => l.Status).Select(g => new { g.Key, N = g.Count() }).ToListAsync(ct);
        var total = byStatus.Sum(x => x.N);
        var oldest = total == 0 ? (DateTime?)null : await leads.MinAsync(l => l.CreatedAt, ct);
        var newest = total == 0 ? (DateTime?)null : await leads.MaxAsync(l => l.CreatedAt, ct);

        return Result.Success(new AdminLeadCountDto(
            total, AdminLeadQuery.ExportLimit,
            byStatus.OrderByDescending(x => x.N).Select(x => new AdminLeadStatusCount(x.Key, x.N)).ToList(),
            oldest, newest));
    }
}

internal sealed class GetAdminLeadExportHandler(CrmDbContext db, ICurrentUser admin, ILogger<GetAdminLeadExportHandler> logger)
    : IQueryHandler<GetAdminLeadExportQuery, AdminLeadExportDto>
{
    public async Task<Result<AdminLeadExportDto>> Handle(GetAdminLeadExportQuery q, CancellationToken ct)
    {
        var leads = AdminLeadQuery.For(db, q.TenantId, q.Filter);
        var total = await leads.CountAsync(ct);

        // Newest first, so a truncated export keeps the leads people are most likely to want.
        var rows = await leads.OrderByDescending(l => l.CreatedAt).Take(AdminLeadQuery.ExportLimit).ToListAsync(ct);

        // Team names live in Identity; read only the ones these leads reference.
        var teamIds = rows.Where(l => l.TeamId != null).Select(l => l.TeamId!.Value).Distinct().ToList();
        var teams = teamIds.Count == 0
            ? new Dictionary<Guid, string>()
            : await db.Set<IdentityTeamView>().AsNoTracking().Where(t => teamIds.Contains(t.Id))
                .ToDictionaryAsync(t => t.Id, t => t.Name, ct);

        // Taking a workspace's customer list out of the platform is worth a record of who did it.
        logger.LogWarning("Super admin {Admin} exported {Count} CRM leads of tenant {Tenant} (status {Status}, {Basis} {From}..{To}, deleted {Deleted}).",
            admin.Id, rows.Count, q.TenantId, q.Filter.Statuses ?? q.Filter.Status ?? "any", q.Filter.DateBasis, q.Filter.From ?? "-", q.Filter.To ?? "-", q.Filter.IncludeDeleted);

        return Result.Success(new AdminLeadExportDto(
            q.TenantId, DateTime.UtcNow, total, AdminLeadQuery.ExportLimit, total > rows.Count,
            rows.Select(l => new AdminLeadExportRow(
                l.Id, l.CreatedAt, l.FirstName, l.LastName, l.Company, l.Title, l.Industry,
                l.Email, l.Phone, l.WhatsApp, l.Country, l.City,
                l.Source, l.Platform, l.Campaign, l.FormName, l.AdName, l.AdSetName, l.IsOrganic,
                l.Status, l.Priority, l.Score, l.EstimatedValue, l.Currency,
                l.Budget, l.InterestedIn, l.PurchaseTimeframe, l.Message, l.Notes,
                l.AssignedTo, l.TeamId is { } t && teams.TryGetValue(t, out var tn) ? tn : null,
                l.ConvertedAt, l.LastContactDate, l.NextFollowUp,
                string.Join("; ", l.Tags),
                l.CustomFields is { Count: > 0 } cf ? string.Join("; ", cf.Select(kv => $"{kv.Key}: {kv.Value}")) : "",
                l.IsDeleted)).ToList()));
    }
}
