using MediatR;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Softaxis.CRM.API.Authorization;
using Softaxis.CRM.API.Controllers.Common;
using Softaxis.CRM.Application.Activities.Queries;
using Softaxis.CRM.Application.Customers.Commands;
using Softaxis.CRM.Application.Customers.Queries;
using Softaxis.CRM.Application.Leads.Queries;

namespace Softaxis.CRM.API.Controllers;

[ApiController][Route("api/crm/customers")][Authorize]
public sealed class CrmCustomersController(ISender sender) : CrmControllerBase
{
    [HttpGet("summary")]
    [RequireAnyPermission("crm.customers.view", "crm.customers-team.view", "crm.customers-assigned.view")]
    public async Task<IActionResult> GetSummary(CancellationToken ct)
    {
        var result = await sender.Send(new GetCrmCustomersSummaryQuery(), ct);
        return OkOrError(result);
    }

    [HttpGet]
    [RequireAnyPermission("crm.customers.view", "crm.customers-team.view", "crm.customers-assigned.view")]
    public async Task<IActionResult> GetAll(
        [FromQuery] string? search = null,
        [FromQuery] string? status = null,
        [FromQuery] string? tier = null,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 30,
        CancellationToken ct = default)
    {
        var result = await sender.Send(new GetCrmCustomersQuery(search, status, tier, page, pageSize), ct);
        return OkOrError(result);
    }

    [HttpGet("{id:guid}")]
    [RequireAnyPermission("crm.customers.view", "crm.customers-team.view", "crm.customers-assigned.view")]
    public async Task<IActionResult> GetById(Guid id, CancellationToken ct)
    {
        var result = await sender.Send(new GetCrmCustomerByIdQuery(id), ct);
        return OkOrError(result);
    }

    // The lead(s) this account was converted from, with everything captured on them.
    [HttpGet("{id:guid}/source-leads")]
    [RequireAnyPermission("crm.customers.view", "crm.customers-team.view", "crm.customers-assigned.view")]
    public async Task<IActionResult> GetSourceLeads(Guid id, CancellationToken ct)
    {
        var result = await sender.Send(new GetSourceLeadsQuery(CustomerId: id), ct);
        return OkOrError(result);
    }

    // Rolled-up account timeline (account + its opportunities + its converted lead).
    [HttpGet("{id:guid}/timeline")]
    [RequireAnyPermission("crm.customers.view", "crm.customers-team.view", "crm.customers-assigned.view")]
    public async Task<IActionResult> GetTimeline(Guid id, CancellationToken ct)
    {
        var result = await sender.Send(new GetCustomerTimelineQuery(id), ct);
        return OkOrError(result);
    }

    [HttpPost]
    [RequirePermission("crm.customers.create")]
    public async Task<IActionResult> Create([FromBody] CreateCrmCustomerCommand cmd, CancellationToken ct)
    {
        var result = await sender.Send(cmd, ct);
        return CreatedOrError(result, nameof(GetById), new { id = result.IsSuccess ? (object?)result.Value.Id : null });
    }

    [HttpPut("{id:guid}")]
    [RequireAnyPermission("crm.customers.edit", "crm.customers-team.edit", "crm.customers-assigned.edit")]
    public async Task<IActionResult> Update(Guid id, [FromBody] UpdateCrmCustomerRequest req, CancellationToken ct)
    {
        var result = await sender.Send(new UpdateCrmCustomerCommand(id, req.Name, req.Industry, req.Country, req.City,
            req.Address, req.Phone, req.Email, req.Status, req.Tier, req.AccountManager, req.Description,
            req.Website, req.TradeName, req.Employees, req.NpsScore, req.ContractRenewal, req.Tags,
            req.AccountManagerUserId, req.TeamId, req.PaymentTerms), ct);
        return NoContentOrError(result);
    }

    [HttpDelete("{id:guid}")]
    [RequirePermission("crm.customers.delete")]
    public async Task<IActionResult> Delete(Guid id, CancellationToken ct)
    {
        var result = await sender.Send(new DeleteCrmCustomerCommand(id), ct);
        return NoContentOrError(result);
    }

    /// <summary>File many accounts to a team at once (null un-files). Each is permission-checked
    /// individually; ones the caller may not edit are skipped and reported.</summary>
    [HttpPost("bulk-file-to-team")]
    [RequireAnyPermission("crm.customers.edit", "crm.customers-team.edit", "crm.customers-assigned.edit")]
    public async Task<IActionResult> BulkFileToTeam([FromBody] BulkFileCustomersReq req, CancellationToken ct)
        => OkOrError(await sender.Send(new BulkFileCustomersToTeamCommand(req.CustomerIds ?? [], req.TeamId), ct));

    public sealed record BulkFileCustomersReq(List<Guid>? CustomerIds, Guid? TeamId);

    public sealed record UpdateCrmCustomerRequest(string Name, string Industry, string Country, string City,
        string Address, string Phone, string Email, string Status, string Tier, string AccountManager,
        string Description, string? Website, string? TradeName, string? Employees, int? NpsScore,
        string? ContractRenewal, List<string>? Tags, Guid? AccountManagerUserId = null, Guid? TeamId = null,
        string? PaymentTerms = null);
}
