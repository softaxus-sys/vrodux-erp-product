using Softaxis.CRM.Application.LeadIntake;
using Softaxis.CRM.Domain.Entities;
using Softaxis.CRM.Domain.Entities.Integrations;
using Softaxis.CRM.Infrastructure.Integrations.Providers.Meta;

namespace Softaxis.CRM.Tests;

public class BudgetParserTests
{
    [Theory]
    [InlineData("Under 1M AED", 1_000_000)]
    [InlineData("under 1 million AED", 1_000_000)]
    [InlineData("Below AED 500,000", 500_000)]
    [InlineData("up_to_60_lakh", 6_000_000)]
    [InlineData("Less than 1.5M", 1_500_000)]
    [InlineData("1M+", 1_000_000)]
    [InlineData("More than 2 mil", 2_000_000)]
    [InlineData("AED 800k - 1.2M", 1_000_000)]
    [InlineData("1M - 2M AED", 1_500_000)]
    [InlineData("65–70 lakh", 6_750_000)]
    public void Reads_limits_and_ranges(string text, double expected) =>
        Assert.Equal((decimal)expected, BudgetParser.Parse(text));

    [Theory]
    [InlineData("50")]          // ambiguous bare number — never guessed
    [InlineData("under 18")]
    [InlineData("hello")]
    public void Refuses_what_it_cannot_read(string text) => Assert.Null(BudgetParser.Parse(text));

    [Theory]
    [InlineData("Under 1M AED", true)]
    [InlineData("AED 500,000", true)]
    [InlineData("up to 60 lakh", true)]
    [InlineData("12345", false)]
    [InlineData("John", false)]
    public void Detects_money_cues(string text, bool expected) => Assert.Equal(expected, BudgetParser.HasMoneyCue(text));
}

public class LeadBudgetFinderTests
{
    private static string? Find(params (string K, string V)[] f) =>
        LeadBudgetFinder.Find(f.Select(x => new KeyValuePair<string, string?>(x.K, x.V)));

    [Fact]
    public void Finds_budget_under_an_unhelpful_field_name() =>
        Assert.Equal("Under 1M AED", Find(("full_name", "Sara Khan"), ("Q7", "Under 1M AED"), ("city", "Dubai")));

    [Fact]
    public void Finds_budget_by_a_money_word_in_the_name_even_with_a_plain_number() =>
        Assert.Equal("1,500,000", Find(("How much do you want to invest", "1,500,000")));

    [Fact]
    public void A_bare_number_under_a_meaningless_name_is_not_a_budget() =>
        Assert.Null(Find(("Q3", "250000")));

    [Fact]
    public void Ignores_contact_details_ids_dates_and_links() =>
        Assert.Null(Find(
            ("phone_number", "+971501234567"), ("mobile", "0501234567"), ("listing_reference", "AED-12345"),
            ("created_at", "2026-11-03T10:00:00Z"), ("zip_code", "100000"), ("profile", "https://x.com/1m"),
            ("email", "1m@aed.com")));

    [Fact]
    public void Prefers_the_field_named_like_a_budget_over_a_value_that_merely_looks_like_money() =>
        Assert.Equal("Up to 2M", Find(("notes", "interested in 3M villas"), ("Your Budget", "Up to 2M")));

    [Fact]
    public void Returns_null_when_nothing_looks_like_money() =>
        Assert.Null(Find(("name", "Ali"), ("when_to_buy", "next month")));
}

public class MetaRoutingTests
{
    private static Integration Make(bool pageOn, params (string Form, bool On)[] forms)
    {
        var i = new Integration("meta", "Meta");
        var p = new IntegrationResource(i.Id, "page", "PAGE1", "Diamond Land");
        p.SetEnabled(pageOn);
        i.Resources.Add(p);
        foreach (var (f, on) in forms)
        {
            var r = new IntegrationResource(i.Id, "form", f, f, "PAGE1");
            r.SetEnabled(on);
            i.Resources.Add(r);
        }
        return i;
    }

    [Fact]
    public void A_page_that_was_never_ticked_receives_nothing() =>
        Assert.False(MetaRouting.Accepts(Make(false, ("F1", true)), "PAGE1", "F1"));

    [Fact]
    public void A_ticked_form_on_a_ticked_page_is_accepted() =>
        Assert.True(MetaRouting.Accepts(Make(true, ("F1", true)), "PAGE1", "F1"));

    [Fact]
    public void A_form_that_was_not_ticked_is_refused() =>
        Assert.False(MetaRouting.Accepts(Make(true, ("F1", true), ("F2", false)), "PAGE1", "F2"));

    [Fact]
    public void An_enabled_page_with_no_ticked_form_wants_nothing() =>
        Assert.False(MetaRouting.Accepts(Make(true), "PAGE1", "F1"));

    [Fact]
    public void Another_page_is_refused() =>
        Assert.False(MetaRouting.Accepts(Make(true, ("F1", true)), "PAGE2", "F1"));
}
