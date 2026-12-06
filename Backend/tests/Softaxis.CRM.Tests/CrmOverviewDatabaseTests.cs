using Microsoft.EntityFrameworkCore;
using Softaxis.BuildingBlocks.Domain.Multitenancy;
using Softaxis.BuildingBlocks.Infrastructure.Persistence;
using Softaxis.CRM.Application.Abstractions;
using Softaxis.CRM.Application.Dashboard.Queries;
using Softaxis.CRM.Domain.Entities;
using Softaxis.CRM.Infrastructure.Handlers.Dashboard;
using Softaxis.CRM.Infrastructure.Persistence;
using Softaxis.CRM.Infrastructure.Services;

namespace Softaxis.CRM.Tests;

/// <summary>
/// Runs the CRM dashboard query against a real SQL Server, because EF can compile a query that it then
/// cannot translate, and only executing it finds out. Opt-in: set CRM_TEST_DB to a connection string whose
/// database has the CRM schema applied. Without it every test returns immediately, so CI is unaffected.
/// Rows are stamped with a throwaway tenant and removed afterwards.
/// </summary>
public class CrmOverviewDatabaseTests
{
    private static readonly string? Conn = Environment.GetEnvironmentVariable("CRM_TEST_DB");

    private sealed class SuperAdmin : ICurrentUser
    {
        public Guid? Id => Guid.NewGuid();
        public string? Username => "test";
        public string? Email => "test@example.com";
        public bool IsSuperAdmin => true;
        public bool HasPermission(string permissionKey) => true;
    }

    private static CrmDbContext NewDb() =>
        new(new DbContextOptionsBuilder<CrmDbContext>().UseSqlServer(Conn!).Options);

    [Fact]
    public async Task Overview_translates_to_sql_and_counts_correctly()
    {
        if (string.IsNullOrWhiteSpace(Conn)) return;

        var tenant = Guid.NewGuid();
        TenantAmbient.Set(tenant, false, true);
        try
        {
            await using var db = NewDb();

            Lead L(string first, string source, string? timeframe = null) =>
                new(first, "Test", "", "", "", $"{first}@example.com", "0500000000", "AE", "Dubai", source, "medium",
                    0m, "Tester", null, budget: "Under 1M AED", purchaseTimeframe: timeframe);

            var a = L("A", "meta", "immediately"); a.RecalculateScore(0);
            var b = L("B", "website");
            var c = L("C", "meta"); c.Convert(Guid.NewGuid().ToString());
            db.Leads.AddRange(a, b, c);

            var open = new Deal("Open deal", "Acme", 1000m, "negotiation", "medium", 80, "2099-01-01", "Tester", "meta", "", "");
            var won  = new Deal("Won deal",  "Acme", 500m,  "won",         "medium", 100, "2099-01-01", "Tester", "meta", "", "");
            db.Deals.AddRange(open, won);

            var yesterday = DateTime.UtcNow.AddDays(-1).ToString("yyyy-MM-dd");
            db.Activities.Add(new Activity("task", "Call back", null, "lead", a.Id, "A Test", yesterday, "Tester"));
            await db.SaveChangesAsync();

            var handler = new GetCrmOverviewHandler(db, new LeadAccessGuard(db, new SuperAdmin()));
            var result = await handler.Handle(new GetCrmOverviewQuery(UtcOffsetMinutes: 240), CancellationToken.None);

            Assert.True(result.IsSuccess, result.IsSuccess ? "" : result.Error.ToString());
            var o = result.Value;
            Assert.Equal(3, o.Kpis.NewLeads);
            Assert.Equal(1, o.Kpis.Converted);
            Assert.Equal(1, o.Kpis.WonDeals);
            Assert.Equal(500m, o.Kpis.WonValue);
            Assert.Equal(1000m, o.Kpis.OpenPipelineValue);
            Assert.Equal(800m, o.Kpis.WeightedForecast);
            Assert.Equal(1, o.Kpis.OverdueTasks);
            Assert.Equal(3, o.Trend.Sum(p => p.NewLeads));
            Assert.Equal(30, o.Trend.Count);                       // zero-filled: one point per day
            Assert.Equal(3, o.Funnel.Sum(f => f.Count));
            Assert.Contains(o.Sources, s => s.Source == "meta" && s.Leads == 2 && s.Converted == 1);
            Assert.NotEmpty(o.Reps);
            Assert.Single(o.Tasks);
            Assert.True(o.Tasks[0].Overdue);
        }
        finally
        {
            await using var cleanup = NewDb();
            TenantAmbient.Set(null, true, true);               // bypass the tenant filter to find the rows
            await cleanup.Database.ExecuteSqlRawAsync("DELETE FROM crm.leads WHERE TenantId = {0}", tenant);
            await cleanup.Database.ExecuteSqlRawAsync("DELETE FROM crm.deals WHERE TenantId = {0}", tenant);
            await cleanup.Database.ExecuteSqlRawAsync("DELETE FROM crm.activities WHERE TenantId = {0}", tenant);
            TenantAmbient.Set(null, false, false);
        }
    }

    [Fact]
    public async Task A_one_day_range_and_a_year_both_translate()
    {
        if (string.IsNullOrWhiteSpace(Conn)) return;

        TenantAmbient.Set(Guid.NewGuid(), false, true);
        try
        {
            await using var db = NewDb();
            var handler = new GetCrmOverviewHandler(db, new LeadAccessGuard(db, new SuperAdmin()));
            var today = DateTime.UtcNow.ToString("yyyy-MM-dd");

            var day = await handler.Handle(new GetCrmOverviewQuery(today, today), CancellationToken.None);
            Assert.True(day.IsSuccess);
            Assert.Single(day.Value.Trend);

            var year = await handler.Handle(new GetCrmOverviewQuery(DateTime.UtcNow.AddDays(-365).ToString("yyyy-MM-dd"), today), CancellationToken.None);
            Assert.True(year.IsSuccess);
            Assert.Equal("week", year.Value.Period.BucketUnit);
        }
        finally { TenantAmbient.Set(null, false, false); }
    }
}
