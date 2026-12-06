using Softaxis.BuildingBlocks.Application.CQRS;
using Softaxis.CRM.Application.Dashboard.Dtos;

namespace Softaxis.CRM.Application.Dashboard.Queries;

/// <param name="From">First day, "yyyy-MM-dd", in the viewer's time zone. Default: 29 days before <paramref name="To"/>.</param>
/// <param name="To">Last day, inclusive. Default: today.</param>
/// <param name="UtcOffsetMinutes">Minutes EAST of UTC for the viewer (Dubai = 240), so "today" and the daily
/// buckets fall on the viewer's calendar rather than the server's.</param>
public sealed record GetCrmOverviewQuery(string? From = null, string? To = null, int UtcOffsetMinutes = 0)
    : IQuery<CrmOverviewDto>;
