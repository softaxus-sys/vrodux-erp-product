using System.Globalization;
using Microsoft.EntityFrameworkCore;
using Softaxis.BuildingBlocks.Application.CQRS;
using Softaxis.BuildingBlocks.Domain.Results;
using Softaxis.CRM.Application.Dashboard.Dtos;
using Softaxis.CRM.Application.Dashboard.Queries;
using Softaxis.CRM.Infrastructure.Persistence;
using Softaxis.CRM.Infrastructure.Services;

namespace Softaxis.CRM.Infrastructure.Handlers.Dashboard;

/// <summary>
/// The CRM dashboard. Every figure runs through the same access guard as the list screens, so a team
/// lead sees their team's numbers and a rep their own — the dashboard cannot be used to infer totals
/// for records the caller may not open. All counting happens in SQL; only the small per-bucket
/// timestamp lists for the trend chart are read into memory.
///
/// !IsDeleted is applied by hand throughout: the tenant filter replaces the entity-level soft-delete one.
/// </summary>
internal sealed class GetCrmOverviewHandler(CrmDbContext db, ILeadAccessGuard access)
    : IQueryHandler<GetCrmOverviewQuery, CrmOverviewDto>
{
    private const int MaxDays = 366;
    private static readonly string[] ClosedLeadStatuses = ["converted", "unqualified", "lost"];
    private static readonly string[] LeadStatuses = ["new", "contacted", "qualified", "converted", "unqualified", "lost"];
    private static readonly string[] OpenStages = ["lead", "qualified", "proposal", "negotiation"];
    private static readonly string[] ForecastOrder = ["commit", "best_case", "pipeline"];

    public async Task<Result<CrmOverviewDto>> Handle(GetCrmOverviewQuery q, CancellationToken ct)
    {
        var offset = TimeSpan.FromMinutes(Math.Clamp(q.UtcOffsetMinutes, -840, 840));
        var nowUtc = DateTime.UtcNow;
        var today = DateOnly.FromDateTime(nowUtc + offset);

        var to = ParseDay(q.To) ?? today;
        var from = ParseDay(q.From) ?? to.AddDays(-29);
        if (from > to) (from, to) = (to, from);
        if (to.DayNumber - from.DayNumber + 1 > MaxDays) from = to.AddDays(-(MaxDays - 1));

        var days = to.DayNumber - from.DayNumber + 1;
        var prevTo = from.AddDays(-1);
        var prevFrom = prevTo.AddDays(-(days - 1));

        // Local midnight → UTC instant. [start, end) so a record at 23:59 local is in, 00:00 next day is out.
        DateTime Start(DateOnly d) => DateTime.SpecifyKind(d.ToDateTime(TimeOnly.MinValue) - offset, DateTimeKind.Utc);
        var s = Start(from);   var e = Start(to.AddDays(1));
        var ps = Start(prevFrom); var pe = Start(prevTo.AddDays(1));
        var todayStr = today.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

        var leads = access.ScopeReadable(db.Leads.AsNoTracking()).Where(l => !l.IsDeleted);
        var deals = access.ScopeDeals(db.Deals.AsNoTracking()).Where(d => !d.IsDeleted);
        var acts  = access.ScopeActivities(db.Activities.AsNoTracking()).Where(a => !a.IsDeleted);

        // ── Period figures (current and previous) ────────────────────────────────────────────
        var newLeads     = await leads.CountAsync(l => l.CreatedAt >= s && l.CreatedAt < e, ct);
        var prevNewLeads = await leads.CountAsync(l => l.CreatedAt >= ps && l.CreatedAt < pe, ct);
        var converted     = await leads.CountAsync(l => l.ConvertedAt != null && l.ConvertedAt >= s && l.ConvertedAt < e, ct);
        var prevConverted = await leads.CountAsync(l => l.ConvertedAt != null && l.ConvertedAt >= ps && l.ConvertedAt < pe, ct);

        var wonNow  = deals.Where(d => d.Stage == "won"  && d.ClosedAt != null && d.ClosedAt >= s  && d.ClosedAt < e);
        var wonPrev = deals.Where(d => d.Stage == "won"  && d.ClosedAt != null && d.ClosedAt >= ps && d.ClosedAt < pe);
        var wonDeals     = await wonNow.CountAsync(ct);
        var prevWonDeals = await wonPrev.CountAsync(ct);
        var wonValue     = await wonNow.SumAsync(d => d.ClosedValue ?? d.Value, ct);
        var prevWonValue = await wonPrev.SumAsync(d => d.ClosedValue ?? d.Value, ct);
        var lostDeals     = await deals.CountAsync(d => d.Stage == "lost" && d.ClosedAt != null && d.ClosedAt >= s  && d.ClosedAt < e, ct);
        var prevLostDeals = await deals.CountAsync(d => d.Stage == "lost" && d.ClosedAt != null && d.ClosedAt >= ps && d.ClosedAt < pe, ct);

        // ── Snapshot figures (right now) ─────────────────────────────────────────────────────
        var openDeals = deals.Where(d => d.Stage != "won" && d.Stage != "lost");
        var openPipelineValue = await openDeals.SumAsync(d => d.Value, ct);
        var weighted          = await openDeals.SumAsync(d => d.Value * d.Probability / 100m, ct);
        var commit            = await openDeals.Where(d => d.ForecastCategory == "commit").SumAsync(d => d.Value, ct);
        var openDealCount     = await openDeals.CountAsync(ct);

        var openLeads = leads.Where(l => !ClosedLeadStatuses.Contains(l.Status));
        var firstContactCutoff = nowUtc.AddDays(-1);
        var openLeadCount  = await openLeads.CountAsync(ct);
        var hotLeadCount   = await openLeads.CountAsync(l => l.Score >= 70, ct);
        var needFirst      = await leads.CountAsync(l => l.Status == "new" && l.CreatedAt < firstContactCutoff, ct);

        var openTasks = acts.Where(a => !a.Completed && a.Type != "note");
        var openTaskCount = await openTasks.CountAsync(ct);
        var overdue       = await openTasks.CountAsync(a => a.DueDate != null && string.Compare(a.DueDate, todayStr) < 0, ct);
        var dueToday      = await openTasks.CountAsync(a => a.DueDate == todayStr, ct);

        var kpis = new OverviewKpisDto(
            newLeads, prevNewLeads,
            converted, prevConverted,
            Rate(converted, newLeads), Rate(prevConverted, prevNewLeads),
            wonDeals, prevWonDeals, wonValue, prevWonValue, lostDeals,
            Rate(wonDeals, wonDeals + lostDeals), Rate(prevWonDeals, prevWonDeals + prevLostDeals),
            openPipelineValue, weighted, commit, openDealCount,
            openLeadCount, hotLeadCount, needFirst,
            openTaskCount, overdue, dueToday);

        // ── Trend ───────────────────────────────────────────────────────────────────────────
        var unit = days <= 45 ? "day" : "week";
        var createdAt   = await leads.Where(l => l.CreatedAt >= s && l.CreatedAt < e).Select(l => l.CreatedAt).ToListAsync(ct);
        var convertedAt = await leads.Where(l => l.ConvertedAt != null && l.ConvertedAt >= s && l.ConvertedAt < e).Select(l => l.ConvertedAt!.Value).ToListAsync(ct);
        var wonAt       = await wonNow.Select(d => d.ClosedAt!.Value).ToListAsync(ct);
        var trend = BuildTrend(from, to, unit, offset, createdAt, convertedAt, wonAt);

        // ── Cohort breakdowns (leads created in the period) ──────────────────────────────────
        var cohort = leads.Where(l => l.CreatedAt >= s && l.CreatedAt < e);
        var byStatus = await cohort.GroupBy(l => l.Status).Select(g => new { g.Key, N = g.Count() }).ToListAsync(ct);
        var funnel = LeadStatuses.Select(st => new LeadFunnelStageDto(st, byStatus.FirstOrDefault(x => x.Key == st)?.N ?? 0)).ToList();

        var bySource = await cohort.GroupBy(l => l.Source)
            .Select(g => new { g.Key, N = g.Count(), C = g.Count(l => l.Status == "converted") }).ToListAsync(ct);
        var sources = bySource
            .Select(x => new SourcePerformanceDto(string.IsNullOrWhiteSpace(x.Key) ? "other" : x.Key, x.N, x.C))
            .GroupBy(x => x.Source)
            .Select(g => new SourcePerformanceDto(g.Key, g.Sum(x => x.Leads), g.Sum(x => x.Converted)))
            .OrderByDescending(x => x.Leads).Take(8).ToList();

        // ── Open pipeline + forecast (snapshot) ──────────────────────────────────────────────
        var byStage = await openDeals.GroupBy(d => d.Stage).Select(g => new { g.Key, N = g.Count(), V = g.Sum(d => d.Value) }).ToListAsync(ct);
        var openPipeline = OpenStages.Select(st =>
        {
            var row = byStage.FirstOrDefault(x => x.Key == st);
            return new PipelineStageDto(st, row?.N ?? 0, row?.V ?? 0m);
        }).ToList();

        var byForecast = await openDeals.GroupBy(d => d.ForecastCategory)
            .Select(g => new { g.Key, N = g.Count(), V = g.Sum(d => d.Value), W = g.Sum(d => d.Value * d.Probability / 100m) }).ToListAsync(ct);
        var forecast = ForecastOrder.Select(c =>
        {
            var row = byForecast.FirstOrDefault(x => x.Key == c);
            return new ForecastBucketDto(c, row?.N ?? 0, row?.V ?? 0m, row?.W ?? 0m);
        }).ToList();

        // ── Team / owner leaderboard ─────────────────────────────────────────────────────────
        var repNew = await cohort.GroupBy(l => new { l.AssignedToUserId, l.AssignedTo })
            .Select(g => new { g.Key.AssignedToUserId, g.Key.AssignedTo, N = g.Count() }).ToListAsync(ct);
        var repConv = await leads.Where(l => l.ConvertedAt != null && l.ConvertedAt >= s && l.ConvertedAt < e)
            .GroupBy(l => new { l.AssignedToUserId, l.AssignedTo })
            .Select(g => new { g.Key.AssignedToUserId, g.Key.AssignedTo, N = g.Count() }).ToListAsync(ct);
        var repWon = await wonNow.GroupBy(d => new { d.AssignedToUserId, d.AssignedTo })
            .Select(g => new { g.Key.AssignedToUserId, g.Key.AssignedTo, N = g.Count(), V = g.Sum(d => d.ClosedValue ?? d.Value) }).ToListAsync(ct);
        var repOpen = await openDeals.GroupBy(d => new { d.AssignedToUserId, d.AssignedTo })
            .Select(g => new { g.Key.AssignedToUserId, g.Key.AssignedTo, V = g.Sum(d => d.Value) }).ToListAsync(ct);
        var repOver = await openTasks.Where(a => a.DueDate != null && string.Compare(a.DueDate, todayStr) < 0)
            .GroupBy(a => new { a.AssignedToUserId, a.AssignedTo })
            .Select(g => new { g.Key.AssignedToUserId, g.Key.AssignedTo, N = g.Count() }).ToListAsync(ct);

        var reps = new Dictionary<string, Rep>();
        Rep Of(Guid? id, string? name)
        {
            // A person is their user id where there is one; otherwise their typed name (legacy rows).
            var key = id?.ToString() ?? "name:" + (name ?? "").Trim().ToLowerInvariant();
            if (!reps.TryGetValue(key, out var r)) reps[key] = r = new Rep(id, string.IsNullOrWhiteSpace(name) ? "" : name.Trim());
            if (r.Name.Length == 0 && !string.IsNullOrWhiteSpace(name)) r.Name = name.Trim();
            return r;
        }
        foreach (var x in repNew)  Of(x.AssignedToUserId, x.AssignedTo).NewLeads += x.N;
        foreach (var x in repConv) Of(x.AssignedToUserId, x.AssignedTo).Converted += x.N;
        foreach (var x in repWon)  { var r = Of(x.AssignedToUserId, x.AssignedTo); r.Won += x.N; r.WonValue += x.V; }
        foreach (var x in repOpen) Of(x.AssignedToUserId, x.AssignedTo).Open += x.V;
        foreach (var x in repOver) Of(x.AssignedToUserId, x.AssignedTo).Overdue += x.N;

        var repRows = reps.Values
            .OrderByDescending(r => r.WonValue).ThenByDescending(r => r.NewLeads).ThenByDescending(r => r.Open)
            .Take(10)
            .Select(r => new RepPerformanceDto(r.Id, r.Name, r.NewLeads, r.Converted, r.Won, r.WonValue, r.Open, r.Overdue))
            .ToList();

        // ── Needs attention ──────────────────────────────────────────────────────────────────
        var hot = await openLeads.Where(l => l.Score >= 70)
            .OrderByDescending(l => l.Score).ThenByDescending(l => l.CreatedAt).Take(8)
            .Select(l => new LeadRow(l.Id, l.FirstName, l.LastName, l.Company, l.Score, l.Status, l.Source, l.AssignedTo, l.CreatedAt, l.PurchaseTimeframe, l.Phone))
            .ToListAsync(ct);
        var waiting = await leads.Where(l => l.Status == "new" && l.CreatedAt < firstContactCutoff)
            .OrderByDescending(l => l.Score).ThenBy(l => l.CreatedAt).Take(8)
            .Select(l => new LeadRow(l.Id, l.FirstName, l.LastName, l.Company, l.Score, l.Status, l.Source, l.AssignedTo, l.CreatedAt, l.PurchaseTimeframe, l.Phone))
            .ToListAsync(ct);
        var tasks = await openTasks.Where(a => a.DueDate != null && string.Compare(a.DueDate, todayStr) <= 0)
            .OrderBy(a => a.DueDate).ThenBy(a => a.DueTime).Take(8)
            .Select(a => new { a.Id, a.Type, a.Subject, a.DueDate, a.DueTime, a.RelatedToType, a.RelatedToId, a.RelatedToName, a.AssignedTo })
            .ToListAsync(ct);

        return Result.Success(new CrmOverviewDto(
            new OverviewPeriodDto(Fmt(from), Fmt(to), days, Fmt(prevFrom), Fmt(prevTo), unit),
            kpis, trend, funnel, sources, openPipeline, forecast, repRows,
            hot.Select(ToLead).ToList(), waiting.Select(ToLead).ToList(),
            tasks.Select(t => new AttentionTaskDto(t.Id, t.Type, t.Subject, t.DueDate, t.DueTime,
                t.RelatedToType, t.RelatedToId, t.RelatedToName, t.AssignedTo,
                t.DueDate != null && string.CompareOrdinal(t.DueDate, todayStr) < 0)).ToList()));
    }

    // ── helpers ──────────────────────────────────────────────────────────────────────────────

    /// <summary>A percentage to one decimal; 0 — never NaN — when there is nothing to divide by.</summary>
    private static double Rate(int part, int whole) => whole > 0 ? Math.Round((double)part / whole * 100, 1) : 0;

    private static string Fmt(DateOnly d) => d.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);

    private static DateOnly? ParseDay(string? s) =>
        DateOnly.TryParseExact(s, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out var d) ? d : null;

    /// <summary>One point per day (short windows) or per Monday-start week (long ones), zero-filled so a
    /// quiet day is a visible zero rather than a gap that makes the chart look broken.</summary>
    private static List<TrendPointDto> BuildTrend(
        DateOnly from, DateOnly to, string unit, TimeSpan offset,
        List<DateTime> created, List<DateTime> converted, List<DateTime> won)
    {
        DateOnly Bucket(DateTime utc)
        {
            var d = DateOnly.FromDateTime(utc + offset);
            if (unit == "day") return d;
            var back = ((int)d.DayOfWeek + 6) % 7;            // Monday = 0
            var monday = d.AddDays(-back);
            return monday < from ? from : monday;             // the first partial week starts at the window edge
        }

        var a = created.GroupBy(Bucket).ToDictionary(g => g.Key, g => g.Count());
        var b = converted.GroupBy(Bucket).ToDictionary(g => g.Key, g => g.Count());
        var c = won.GroupBy(Bucket).ToDictionary(g => g.Key, g => g.Count());

        var points = new List<TrendPointDto>();
        var cursor = from;
        while (cursor <= to)
        {
            points.Add(new TrendPointDto(Fmt(cursor), a.GetValueOrDefault(cursor), b.GetValueOrDefault(cursor), c.GetValueOrDefault(cursor)));
            cursor = unit == "day" ? cursor.AddDays(1) : NextWeekStart(cursor);
        }
        return points;
    }

    private static DateOnly NextWeekStart(DateOnly d) => d.AddDays(7 - ((int)d.DayOfWeek + 6) % 7);

    private static AttentionLeadDto ToLead(LeadRow l) => new(
        l.Id, $"{l.FirstName} {l.LastName}".Trim(), l.Company, l.Score, l.Status, l.Source, l.AssignedTo,
        l.CreatedAt, l.PurchaseTimeframe, l.Phone);

    private sealed record LeadRow(
        Guid Id, string FirstName, string LastName, string Company, int Score, string Status, string Source,
        string AssignedTo, DateTime CreatedAt, string? PurchaseTimeframe, string? Phone);

    private sealed class Rep(Guid? id, string name)
    {
        public Guid? Id { get; } = id;
        public string Name { get; set; } = name;
        public int NewLeads, Converted, Won, Overdue;
        public decimal WonValue, Open;
    }
}
