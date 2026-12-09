using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Softaxis.BuildingBlocks.Domain.Multitenancy;
using Softaxis.CRM.Application.Abstractions;
using Softaxis.CRM.Application.AdminExport;
using Softaxis.CRM.Domain.Entities;
using Softaxis.CRM.Infrastructure.Handlers.AdminExport;
using Softaxis.CRM.Infrastructure.Persistence;

namespace Softaxis.CRM.Tests;

/// <summary>
/// The super-admin lead export against a real SQL Server (opt-in via CRM_TEST_DB, like the dashboard test).
/// The point is isolation: a super admin bypasses the tenant filter, so only the explicit tenant predicate
/// stands between "export this workspace" and "export every workspace".
/// </summary>
public class AdminLeadExportDatabaseTests
{
    private static readonly string? Conn = Environment.GetEnvironmentVariable("CRM_TEST_DB");

    private sealed class Admin : ICurrentUser
    {
        public Guid? Id => Guid.NewGuid();
        public string? Username => "root";
        public string? Email => "root@example.com";
        public bool IsSuperAdmin => true;
        public bool HasPermission(string permissionKey) => true;
    }

    private static CrmDbContext NewDb() =>
        new(new DbContextOptionsBuilder<CrmDbContext>().UseSqlServer(Conn!).Options);

    private static Lead L(string first, string status = "new", string? message = null)
    {
        var l = new Lead(first, "Export", "", "Acme", "", $"{first}@example.com", "+971500000000", "AE", "Dubai", "meta", "medium",
            0m, "Tester", null, message: message);
        if (status == "converted") l.Convert(Guid.NewGuid().ToString());
        return l;
    }

    [Fact]
    public async Task Export_returns_only_the_named_workspace_and_honours_filters()
    {
        if (string.IsNullOrWhiteSpace(Conn)) return;

        var a = Guid.NewGuid();
        var b = Guid.NewGuid();
        try
        {
            await using (var db = NewDb())
            {
                TenantAmbient.Set(a, false, true);
                db.Leads.AddRange(L("A1"), L("A2", message: "=HYPERLINK(\"http://evil\")"), L("A3", "converted"));
                await db.SaveChangesAsync();
                TenantAmbient.Set(b, false, true);
                db.Leads.AddRange(L("B1"), L("B2"));
                await db.SaveChangesAsync();
            }

            // A super admin has no tenant of their own — the filter is bypassed, which is the dangerous case.
            TenantAmbient.Set(null, true, true);
            await using var q = NewDb();

            var count = await new GetAdminLeadCountHandler(q).Handle(new GetAdminLeadCountQuery(a, new AdminLeadFilter()), default);
            Assert.True(count.IsSuccess);
            Assert.Equal(3, count.Value.Total);
            Assert.Equal(1, count.Value.ByStatus.Single(s => s.Status == "converted").Count);

            var export = new GetAdminLeadExportHandler(q, new Admin(), NullLogger<GetAdminLeadExportHandler>.Instance);
            var all = await export.Handle(new GetAdminLeadExportQuery(a, new AdminLeadFilter()), default);
            Assert.True(all.IsSuccess);
            Assert.Equal(3, all.Value.Rows.Count);
            Assert.All(all.Value.Rows, r => Assert.StartsWith("A", r.FirstName));   // nothing from workspace B
            Assert.False(all.Value.Truncated);

            var onlyConverted = await export.Handle(new GetAdminLeadExportQuery(a, new AdminLeadFilter(Status: "converted")), default);
            Assert.Single(onlyConverted.Value.Rows);

            var future = DateTime.UtcNow.AddDays(2).ToString("yyyy-MM-dd");
            var none = await export.Handle(new GetAdminLeadExportQuery(a, new AdminLeadFilter(From: future)), default);
            Assert.Empty(none.Value.Rows);

            var unknown = await export.Handle(new GetAdminLeadExportQuery(Guid.NewGuid(), new AdminLeadFilter()), default);
            Assert.Empty(unknown.Value.Rows);                                       // an unknown workspace is empty, not "everything"
        }
        finally
        {
            await using var cleanup = NewDb();
            await cleanup.Database.ExecuteSqlRawAsync("DELETE FROM crm.leads WHERE TenantId IN ({0}, {1})", a, b);
            TenantAmbient.Set(null, false, false);
        }
    }

    [Fact]
    public async Task Opportunities_accounts_and_multi_status_leads_export_only_what_was_asked_for()
    {
        if (string.IsNullOrWhiteSpace(Conn)) return;

        var a = Guid.NewGuid();
        var b = Guid.NewGuid();
        try
        {
            await using (var db = NewDb())
            {
                Deal D(string title, string stage) => new(title, "Acme", 1000m, stage, "medium", 50, "2099-01-01", "Tester", "meta", "", "");
                TenantAmbient.Set(a, false, true);
                db.Leads.AddRange(L("A1"), L("A2", "converted"));
                db.Deals.AddRange(D("Won one", "won"), D("Won two", "won"), D("Nego", "negotiation"), D("Lost", "lost"));
                db.Customers.AddRange(new CrmCustomer("Acme Ltd", "Tech", "AE", "Dubai", "x", "+971500000000", "a@x.com", "standard", "Tester", ""));
                await db.SaveChangesAsync();
                TenantAmbient.Set(b, false, true);
                db.Deals.Add(D("Other tenant won", "won"));
                db.Customers.Add(new CrmCustomer("Other Ltd", "Tech", "AE", "Dubai", "x", "+971500000001", "b@x.com", "standard", "Tester", ""));
                await db.SaveChangesAsync();
            }

            TenantAmbient.Set(null, true, true);
            await using var q = NewDb();
            var user = new Admin();

            var dealExport = new GetAdminDealExportHandler(q, user, NullLogger<GetAdminDealExportHandler>.Instance);
            var all = await dealExport.Handle(new GetAdminDealExportQuery(a, new AdminRecordFilter()), default);
            Assert.Equal(4, all.Value.Rows.Count);                                          // nothing from workspace B

            var won = await dealExport.Handle(new GetAdminDealExportQuery(a, new AdminRecordFilter("won")), default);
            Assert.Equal(2, won.Value.Rows.Count);
            Assert.All(won.Value.Rows, r => Assert.Equal("won", r.Stage));

            var wonOrNego = await dealExport.Handle(new GetAdminDealExportQuery(a, new AdminRecordFilter("won, negotiation")), default);
            Assert.Equal(3, wonOrNego.Value.Rows.Count);

            var closedToday = DateTime.UtcNow.ToString("yyyy-MM-dd");
            var closedInWindow = await dealExport.Handle(
                new GetAdminDealExportQuery(a, new AdminRecordFilter("won", closedToday, closedToday, false, "closed")), default);
            Assert.Equal(2, closedInWindow.Value.Rows.Count);                               // closing date is stamped on creation as won

            var future = DateTime.UtcNow.AddDays(2).ToString("yyyy-MM-dd");
            var none = await dealExport.Handle(new GetAdminDealExportQuery(a, new AdminRecordFilter(null, future)), default);
            Assert.Empty(none.Value.Rows);

            var dealCount = await new GetAdminDealCountHandler(q).Handle(new GetAdminDealCountQuery(a, new AdminRecordFilter("won,lost")), default);
            Assert.Equal(3, dealCount.Value.Total);

            var accounts = await new GetAdminAccountExportHandler(q, user, NullLogger<GetAdminAccountExportHandler>.Instance)
                .Handle(new GetAdminAccountExportQuery(a, new AdminRecordFilter()), default);
            Assert.Single(accounts.Value.Rows);
            Assert.Equal("Acme Ltd", accounts.Value.Rows[0].Name);

            // Leads: several statuses at once, and the older single-status value still works.
            var leads = new GetAdminLeadExportHandler(q, user, NullLogger<GetAdminLeadExportHandler>.Instance);
            var both = await leads.Handle(new GetAdminLeadExportQuery(a, new AdminLeadFilter(Statuses: "new,converted")), default);
            Assert.Equal(2, both.Value.Rows.Count);
            var convertedOnly = await leads.Handle(new GetAdminLeadExportQuery(a, new AdminLeadFilter(Statuses: "converted")), default);
            Assert.Single(convertedOnly.Value.Rows);
            var convertedByDate = await leads.Handle(
                new GetAdminLeadExportQuery(a, new AdminLeadFilter(Statuses: "converted", From: closedToday, To: closedToday, DateBasis: "converted")), default);
            Assert.Single(convertedByDate.Value.Rows);
            var convertedWindowOfNew = await leads.Handle(
                new GetAdminLeadExportQuery(a, new AdminLeadFilter(Statuses: "new", From: closedToday, DateBasis: "converted")), default);
            Assert.Empty(convertedWindowOfNew.Value.Rows);                                  // a new lead has no conversion date
        }
        finally
        {
            await using var cleanup = NewDb();
            await cleanup.Database.ExecuteSqlRawAsync("DELETE FROM crm.leads WHERE TenantId IN ({0}, {1})", a, b);
            await cleanup.Database.ExecuteSqlRawAsync("DELETE FROM crm.deals WHERE TenantId IN ({0}, {1})", a, b);
            await cleanup.Database.ExecuteSqlRawAsync("DELETE FROM crm.customers WHERE TenantId IN ({0}, {1})", a, b);
            TenantAmbient.Set(null, false, false);
        }
    }
}
