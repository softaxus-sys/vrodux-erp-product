using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Softaxis.CRM.API.Controllers.Common;
using Softaxis.CRM.Application.AdminExport;

namespace Softaxis.CRM.API.Controllers;

/// <summary>
/// Platform operators taking one workspace's CRM leads out as a file. Super admin only — this reads a
/// customer's contact list, so it is not reachable with any tenant permission, however high.
/// </summary>
[ApiController]
[Route("api/admin/crm/tenants/{tenantId:guid}/leads")]
[Authorize(Policy = "SuperAdminOnly")]
public sealed class CrmAdminExportController(ISender sender) : CrmControllerBase
{
    [HttpGet("count")]
    public async Task<IActionResult> Count(Guid tenantId, [FromQuery] string? status, [FromQuery] string? statuses, [FromQuery] string? from,
        [FromQuery] string? to, [FromQuery] bool includeDeleted = false, [FromQuery] string dateBasis = "created", CancellationToken ct = default) =>
        OkOrError(await sender.Send(new GetAdminLeadCountQuery(tenantId, new AdminLeadFilter(status, from, to, includeDeleted, statuses, dateBasis)), ct));

    [HttpGet("export")]
    public async Task<IActionResult> Export(Guid tenantId, [FromQuery] string? status, [FromQuery] string? statuses, [FromQuery] string? from,
        [FromQuery] string? to, [FromQuery] bool includeDeleted = false, [FromQuery] string dateBasis = "created", CancellationToken ct = default) =>
        OkOrError(await sender.Send(new GetAdminLeadExportQuery(tenantId, new AdminLeadFilter(status, from, to, includeDeleted, statuses, dateBasis)), ct));
}

/// <summary>Opportunities and accounts of one workspace, for a super admin. Same rules as the lead export.</summary>
[ApiController]
[Route("api/admin/crm/tenants/{tenantId:guid}")]
[Authorize(Policy = "SuperAdminOnly")]
public sealed class CrmAdminRecordsExportController(ISender sender) : CrmControllerBase
{
    private static AdminRecordFilter F(string? statuses, string? from, string? to, bool includeDeleted, string dateBasis) =>
        new(statuses, from, to, includeDeleted, dateBasis);

    [HttpGet("deals/count")]
    public async Task<IActionResult> DealCount(Guid tenantId, [FromQuery] string? statuses, [FromQuery] string? from, [FromQuery] string? to,
        [FromQuery] bool includeDeleted = false, [FromQuery] string dateBasis = "created", CancellationToken ct = default) =>
        OkOrError(await sender.Send(new GetAdminDealCountQuery(tenantId, F(statuses, from, to, includeDeleted, dateBasis)), ct));

    [HttpGet("deals/export")]
    public async Task<IActionResult> DealExport(Guid tenantId, [FromQuery] string? statuses, [FromQuery] string? from, [FromQuery] string? to,
        [FromQuery] bool includeDeleted = false, [FromQuery] string dateBasis = "created", CancellationToken ct = default) =>
        OkOrError(await sender.Send(new GetAdminDealExportQuery(tenantId, F(statuses, from, to, includeDeleted, dateBasis)), ct));

    [HttpGet("accounts/count")]
    public async Task<IActionResult> AccountCount(Guid tenantId, [FromQuery] string? statuses, [FromQuery] string? from, [FromQuery] string? to,
        [FromQuery] bool includeDeleted = false, CancellationToken ct = default) =>
        OkOrError(await sender.Send(new GetAdminAccountCountQuery(tenantId, F(statuses, from, to, includeDeleted, "created")), ct));

    [HttpGet("accounts/export")]
    public async Task<IActionResult> AccountExport(Guid tenantId, [FromQuery] string? statuses, [FromQuery] string? from, [FromQuery] string? to,
        [FromQuery] bool includeDeleted = false, CancellationToken ct = default) =>
        OkOrError(await sender.Send(new GetAdminAccountExportQuery(tenantId, F(statuses, from, to, includeDeleted, "created")), ct));
}
