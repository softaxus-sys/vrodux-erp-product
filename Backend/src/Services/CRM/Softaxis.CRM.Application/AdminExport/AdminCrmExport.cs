using Softaxis.BuildingBlocks.Application.CQRS;

namespace Softaxis.CRM.Application.AdminExport;

/// <summary>
/// Which opportunities / accounts of a workspace to export. <paramref name="Statuses"/> is a comma-separated list
/// (any of): stages for opportunities, account statuses for accounts. Dates are calendar days (UTC), inclusive.
/// <paramref name="DateBasis"/>: opportunities "created" (default) or "closed" (won / lost date); accounts "created".
/// </summary>
public sealed record AdminRecordFilter(string? Statuses = null, string? From = null, string? To = null,
    bool IncludeDeleted = false, string DateBasis = "created");

public sealed record GetAdminDealCountQuery(Guid TenantId, AdminRecordFilter Filter) : IQuery<AdminLeadCountDto>;
public sealed record GetAdminDealExportQuery(Guid TenantId, AdminRecordFilter Filter) : IQuery<AdminDealExportDto>;
public sealed record GetAdminAccountCountQuery(Guid TenantId, AdminRecordFilter Filter) : IQuery<AdminLeadCountDto>;
public sealed record GetAdminAccountExportQuery(Guid TenantId, AdminRecordFilter Filter) : IQuery<AdminAccountExportDto>;

public sealed record AdminDealExportRow(
    Guid DealId, DateTime CreatedAt, string Title, string Company, Guid? AccountId,
    decimal Value, decimal? ClosedValue, string Currency, string Stage, int Probability, string ForecastCategory,
    string? LossReason, string ExpectedCloseDate, DateTime? ClosedAt, string Priority,
    string AssignedTo, string? Team, string Source, string Industry, string Description,
    string? NextAction, string? NextActionDate, string Tags, bool IsDeleted);

public sealed record AdminAccountExportRow(
    Guid AccountId, DateTime CreatedAt, string Name, string? TradeName, string Industry, string? Website,
    string Country, string City, string Address, string Phone, string Email, string Status, string Tier,
    string AccountManager, string? Team, string Since, decimal TotalRevenue, int OpenDeals, string Currency,
    string? Employees, string? ContractRenewal, string? PaymentTerms, string Description, string Tags, bool IsDeleted);

public sealed record AdminDealExportDto(
    Guid TenantId, DateTime ExportedAt, int Total, int Limit, bool Truncated, IReadOnlyList<AdminDealExportRow> Rows);

public sealed record AdminAccountExportDto(
    Guid TenantId, DateTime ExportedAt, int Total, int Limit, bool Truncated, IReadOnlyList<AdminAccountExportRow> Rows);
