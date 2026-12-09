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
/// Opportunity / account exports for a super admin. Same rule as the lead export: a super admin bypasses the tenant
/// filter, so the workspace is always named explicitly or these queries would read every workspace at once.
/// </summary>
internal static class AdminRecordQuery
{
    public static IQueryable<Deal> Deals(CrmDbContext db, Guid tenantId, AdminRecordFilter f)
    {
        var q = db.Deals.IgnoreQueryFilters().AsNoTracking()
            .Where(d => EF.Property<Guid?>(d, TenantIsolation.Column) == tenantId);
        if (!f.IncludeDeleted) q = q.Where(d => !d.IsDeleted);
        var stages = AdminLeadQuery.List(f.Statuses);
        if (stages.Count > 0) q = q.Where(d => stages.Contains(d.Stage));

        var start = AdminLeadQuery.Day(f.From) is { } from ? from.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc) : (DateTime?)null;
        var end   = AdminLeadQuery.Day(f.To) is { } to ? to.AddDays(1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc) : (DateTime?)null;
        if (f.DateBasis == "closed")
        {
            // Only won / lost opportunities carry a close date.
            if (start != null) q = q.Where(d => d.ClosedAt != null && d.ClosedAt >= start);
            if (end != null)   q = q.Where(d => d.ClosedAt != null && d.ClosedAt < end);
        }
        else
        {
            if (start != null) q = q.Where(d => d.CreatedAt >= start);
            if (end != null)   q = q.Where(d => d.CreatedAt < end);
        }
        return q;
    }

    public static IQueryable<CrmCustomer> Accounts(CrmDbContext db, Guid tenantId, AdminRecordFilter f)
    {
        var q = db.Customers.IgnoreQueryFilters().AsNoTracking()
            .Where(c => EF.Property<Guid?>(c, TenantIsolation.Column) == tenantId);
        if (!f.IncludeDeleted) q = q.Where(c => !c.IsDeleted);
        var statuses = AdminLeadQuery.List(f.Statuses);
        if (statuses.Count > 0) q = q.Where(c => statuses.Contains(c.Status));
        if (AdminLeadQuery.Day(f.From) is { } from) { var s = from.ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc); q = q.Where(c => c.CreatedAt >= s); }
        if (AdminLeadQuery.Day(f.To) is { } to)     { var e = to.AddDays(1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc); q = q.Where(c => c.CreatedAt < e); }
        return q;
    }

    public static async Task<Dictionary<Guid, string>> TeamNamesAsync(CrmDbContext db, IEnumerable<Guid?> ids, CancellationToken ct)
    {
        var list = ids.Where(i => i != null).Select(i => i!.Value).Distinct().ToList();
        return list.Count == 0 ? new() : await db.Set<IdentityTeamView>().AsNoTracking().Where(t => list.Contains(t.Id))
            .ToDictionaryAsync(t => t.Id, t => t.Name, ct);
    }
}

internal sealed class GetAdminDealCountHandler(CrmDbContext db) : IQueryHandler<GetAdminDealCountQuery, AdminLeadCountDto>
{
    public async Task<Result<AdminLeadCountDto>> Handle(GetAdminDealCountQuery q, CancellationToken ct)
    {
        var deals = AdminRecordQuery.Deals(db, q.TenantId, q.Filter);
        var by = await deals.GroupBy(d => d.Stage).Select(g => new { g.Key, N = g.Count() }).ToListAsync(ct);
        var total = by.Sum(x => x.N);
        var oldest = total == 0 ? (DateTime?)null : await deals.MinAsync(d => d.CreatedAt, ct);
        var newest = total == 0 ? (DateTime?)null : await deals.MaxAsync(d => d.CreatedAt, ct);
        return Result.Success(new AdminLeadCountDto(total, AdminLeadQuery.ExportLimit,
            by.OrderByDescending(x => x.N).Select(x => new AdminLeadStatusCount(x.Key, x.N)).ToList(), oldest, newest));
    }
}

internal sealed class GetAdminDealExportHandler(CrmDbContext db, ICurrentUser admin, ILogger<GetAdminDealExportHandler> logger)
    : IQueryHandler<GetAdminDealExportQuery, AdminDealExportDto>
{
    public async Task<Result<AdminDealExportDto>> Handle(GetAdminDealExportQuery q, CancellationToken ct)
    {
        var deals = AdminRecordQuery.Deals(db, q.TenantId, q.Filter);
        var total = await deals.CountAsync(ct);
        var rows = await deals.OrderByDescending(d => d.CreatedAt).Take(AdminLeadQuery.ExportLimit).ToListAsync(ct);
        var teams = await AdminRecordQuery.TeamNamesAsync(db, rows.Select(d => d.TeamId), ct);

        logger.LogWarning("Super admin {Admin} exported {Count} CRM opportunities of tenant {Tenant} (stages {Stages}, {Basis} {From}..{To}, deleted {Deleted}).",
            admin.Id, rows.Count, q.TenantId, q.Filter.Statuses ?? "any", q.Filter.DateBasis, q.Filter.From ?? "-", q.Filter.To ?? "-", q.Filter.IncludeDeleted);

        return Result.Success(new AdminDealExportDto(q.TenantId, DateTime.UtcNow, total, AdminLeadQuery.ExportLimit, total > rows.Count,
            rows.Select(d => new AdminDealExportRow(
                d.Id, d.CreatedAt, d.Title, d.Company, d.CustomerId,
                d.Value, d.ClosedValue, d.Currency, d.Stage, d.Probability, d.ForecastCategory,
                d.LossReason, d.ExpectedCloseDate, d.ClosedAt, d.Priority,
                d.AssignedTo, d.TeamId is { } t && teams.TryGetValue(t, out var tn) ? tn : null,
                d.Source, d.Industry, d.Description, d.NextAction, d.NextActionDate,
                string.Join("; ", d.Tags), d.IsDeleted)).ToList()));
    }
}

internal sealed class GetAdminAccountCountHandler(CrmDbContext db) : IQueryHandler<GetAdminAccountCountQuery, AdminLeadCountDto>
{
    public async Task<Result<AdminLeadCountDto>> Handle(GetAdminAccountCountQuery q, CancellationToken ct)
    {
        var accounts = AdminRecordQuery.Accounts(db, q.TenantId, q.Filter);
        var by = await accounts.GroupBy(c => c.Status).Select(g => new { g.Key, N = g.Count() }).ToListAsync(ct);
        var total = by.Sum(x => x.N);
        var oldest = total == 0 ? (DateTime?)null : await accounts.MinAsync(c => c.CreatedAt, ct);
        var newest = total == 0 ? (DateTime?)null : await accounts.MaxAsync(c => c.CreatedAt, ct);
        return Result.Success(new AdminLeadCountDto(total, AdminLeadQuery.ExportLimit,
            by.OrderByDescending(x => x.N).Select(x => new AdminLeadStatusCount(x.Key, x.N)).ToList(), oldest, newest));
    }
}

internal sealed class GetAdminAccountExportHandler(CrmDbContext db, ICurrentUser admin, ILogger<GetAdminAccountExportHandler> logger)
    : IQueryHandler<GetAdminAccountExportQuery, AdminAccountExportDto>
{
    public async Task<Result<AdminAccountExportDto>> Handle(GetAdminAccountExportQuery q, CancellationToken ct)
    {
        var accounts = AdminRecordQuery.Accounts(db, q.TenantId, q.Filter);
        var total = await accounts.CountAsync(ct);
        var rows = await accounts.OrderByDescending(c => c.CreatedAt).Take(AdminLeadQuery.ExportLimit).ToListAsync(ct);
        var teams = await AdminRecordQuery.TeamNamesAsync(db, rows.Select(c => c.TeamId), ct);

        logger.LogWarning("Super admin {Admin} exported {Count} CRM accounts of tenant {Tenant} (status {Status}, {From}..{To}, deleted {Deleted}).",
            admin.Id, rows.Count, q.TenantId, q.Filter.Statuses ?? "any", q.Filter.From ?? "-", q.Filter.To ?? "-", q.Filter.IncludeDeleted);

        return Result.Success(new AdminAccountExportDto(q.TenantId, DateTime.UtcNow, total, AdminLeadQuery.ExportLimit, total > rows.Count,
            rows.Select(c => new AdminAccountExportRow(
                c.Id, c.CreatedAt, c.Name, c.TradeName, c.Industry, c.Website,
                c.Country, c.City, c.Address, c.Phone, c.Email, c.Status, c.Tier,
                c.AccountManager, c.TeamId is { } t && teams.TryGetValue(t, out var tn) ? tn : null,
                c.Since, c.TotalRevenue, c.OpenDeals, c.Currency, c.Employees, c.ContractRenewal, c.PaymentTerms,
                c.Description, string.Join("; ", c.Tags), c.IsDeleted)).ToList()));
    }
}
