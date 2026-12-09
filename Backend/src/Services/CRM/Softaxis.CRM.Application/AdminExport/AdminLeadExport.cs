using Softaxis.BuildingBlocks.Application.CQRS;

namespace Softaxis.CRM.Application.AdminExport;

/// <summary>
/// Which of a workspace's leads to export. Dates are calendar days (UTC), inclusive. <paramref name="Statuses"/> is a
/// comma-separated list (any of); <paramref name="Status"/> is the older single value. <paramref name="DateBasis"/> is
/// "created" (default) or "converted".
/// </summary>
public sealed record AdminLeadFilter(string? Status = null, string? From = null, string? To = null, bool IncludeDeleted = false,
    string? Statuses = null, string DateBasis = "created");

public sealed record GetAdminLeadCountQuery(Guid TenantId, AdminLeadFilter Filter) : IQuery<AdminLeadCountDto>;

public sealed record GetAdminLeadExportQuery(Guid TenantId, AdminLeadFilter Filter) : IQuery<AdminLeadExportDto>;

public sealed record AdminLeadStatusCount(string Status, int Count);

/// <summary>What an export with these filters would contain — shown before anyone downloads anything.</summary>
public sealed record AdminLeadCountDto(
    int Total, int ExportLimit, IReadOnlyList<AdminLeadStatusCount> ByStatus,
    DateTime? Oldest, DateTime? Newest);

public sealed record AdminLeadExportRow(
    Guid LeadId, DateTime CreatedAt, string FirstName, string LastName, string Company, string Title, string Industry,
    string Email, string Phone, string? WhatsApp, string Country, string City,
    string Source, string? Platform, string? Campaign, string? FormName, string? AdName, string? AdSetName, bool? IsOrganic,
    string Status, string Priority, int Score, decimal EstimatedValue, string Currency,
    string? Budget, string? InterestedIn, string? PurchaseTimeframe, string? Message, string? Notes,
    string AssignedTo, string? Team, DateTime? ConvertedAt, string? LastContactDate, string? NextFollowUp,
    string Tags, string FormResponses, bool IsDeleted);

/// <param name="Truncated">True when the workspace has more matching leads than <see cref="AdminLeadExportDto.Limit"/>;
/// the newest are returned. Narrow the filters to export the rest.</param>
public sealed record AdminLeadExportDto(
    Guid TenantId, DateTime ExportedAt, int Total, int Limit, bool Truncated, IReadOnlyList<AdminLeadExportRow> Rows);
