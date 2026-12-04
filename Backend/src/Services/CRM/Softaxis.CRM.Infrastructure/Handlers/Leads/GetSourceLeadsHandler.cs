using Microsoft.EntityFrameworkCore;
using Softaxis.BuildingBlocks.Application.CQRS;
using Softaxis.BuildingBlocks.Domain.Results;
using Softaxis.CRM.Application.Leads.Dtos;
using Softaxis.CRM.Application.Leads.Queries;
using Softaxis.CRM.Infrastructure.Persistence;
using Softaxis.CRM.Infrastructure.Services;

namespace Softaxis.CRM.Infrastructure.Handlers.Leads;

internal sealed class GetSourceLeadsHandler(CrmDbContext db, ILeadAccessGuard access)
    : IQueryHandler<GetSourceLeadsQuery, IReadOnlyList<LeadDto>>
{
    public async Task<Result<IReadOnlyList<LeadDto>>> Handle(GetSourceLeadsQuery query, CancellationToken ct)
    {
        // The caller must be able to read the record they are asking from, and then only gets the
        // leads their own lead tier allows — this never widens what anyone can see.
        // !IsDeleted is manual: the tenant filter replaces the soft-delete one.
        var scoped = access.ScopeReadable(db.Leads.AsNoTracking()).Where(l => !l.IsDeleted);

        if (query.DealId is { } dealId)
        {
            var deal = await db.Deals.AsNoTracking().FirstOrDefaultAsync(x => x.Id == dealId && !x.IsDeleted, ct);
            if (deal is null || !await access.CanReadDealAsync(deal, ct))
                return Result.Failure<IReadOnlyList<LeadDto>>(Error.NotFoundById("Deal", dealId));

            var key = dealId.ToString();
            scoped = scoped.Where(l => l.ConvertedDealId == key);
        }
        else
        {
            var customerId = query.CustomerId ?? Guid.Empty;
            var customer = await db.Customers.AsNoTracking().FirstOrDefaultAsync(x => x.Id == customerId && !x.IsDeleted, ct);
            if (customer is null || !await access.CanReadCustomerAsync(customer, ct))
                return Result.Failure<IReadOnlyList<LeadDto>>(Error.NotFoundById("Customer", customerId));

            // Older conversions recorded only the opportunity on the lead, so match through the
            // account's opportunities as well as the direct account link.
            var dealKeys = (await db.Deals.AsNoTracking()
                    .Where(d => d.CustomerId == customerId)
                    .Select(d => d.Id)
                    .ToListAsync(ct))
                .Select(id => id.ToString())
                .ToList();

            scoped = scoped.Where(l => l.ConvertedCustomerId == customerId
                                    || (l.ConvertedDealId != null && dealKeys.Contains(l.ConvertedDealId)));
        }

        var leads = await scoped.OrderByDescending(l => l.CreatedAt).Take(20).ToListAsync(ct);
        var outcomes = await ConvertedDealOutcomes.LoadAsync(db, leads, ct);

        return Result.Success<IReadOnlyList<LeadDto>>(leads.Select(l =>
        {
            var (stage, value) = ConvertedDealOutcomes.For(outcomes, l);
            return LeadMappings.ToDto(l, stage, value);
        }).ToList());
    }
}
