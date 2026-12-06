using System.Text.RegularExpressions;
using Softaxis.CRM.Application.LeadIntake.Dtos;
using Softaxis.CRM.Domain.Entities;

namespace Softaxis.CRM.Application.LeadIntake;

/// <summary>
/// Finds a lead's budget when the form's budget question was never mapped and its field name gives
/// nothing away ("Your range?", "Q7", "Option 3"). Every client words their form differently, so
/// the name cannot be the only clue: this also reads the VALUES, and accepts one that reads as money
/// ("Under 1M AED", "AED 500,000", "2-3 crore", "up to 60 lakh").
///
/// <para>Deliberately cautious, because a wrong budget is worse than a missing one — it inflates the
/// score and the pipeline value. A value counts only if the parser can read an amount from it AND
/// either the field name or the value itself carries a money cue. Contact details, ids, dates, links
/// and anything the classifier already knows to be another field are never considered.</para>
/// </summary>
public static class LeadBudgetFinder
{
    // Words in a field NAME that say "this is about money".
    private static readonly HashSet<string> KeyCues = new(StringComparer.OrdinalIgnoreCase)
    {
        "budget", "price", "pricing", "cost", "invest", "investment", "investing", "spend", "spending",
        "afford", "funds", "fund", "capital", "range", "worth", "amount", "allocate", "allocation",
        "pay", "payment", "ticket", "ceiling", "maximum", "max", "limit", "aed", "usd", "pkr", "sar",
    };

    // Names that look numeric but are never a budget.
    private static readonly HashSet<string> KeyBlock = new(StringComparer.OrdinalIgnoreCase)
    {
        "id", "ids", "uuid", "zip", "zipcode", "postcode", "postal", "pincode", "pin", "code", "date",
        "time", "datetime", "created", "updated", "url", "link", "ref", "reference", "licence", "license",
        "age", "year", "dob", "birth", "ip", "utm", "fbclid", "gclid", "token", "otp", "unit", "floor",
        "bedrooms", "bathrooms", "beds", "baths", "area", "size", "sqft", "sqm", "listing",
    };

    public static string? Find(IEnumerable<KeyValuePair<string, string?>> fields)
    {
        string? best = null;
        var bestScore = 0;

        foreach (var (key, raw) in fields)
        {
            var value = raw?.Trim();
            if (string.IsNullOrEmpty(value) || value.Length > 120) continue;     // budgets are short answers
            if (LooksLikeNonBudget(value)) continue;

            var tokens = Tokens(key);
            if (tokens.Any(KeyBlock.Contains)) continue;

            // A name we already recognise as something else (phone, city, message…) is not a budget.
            var known = LeadFieldClassifier.Classify(key);
            if (known is not null && known != CanonicalLeadFields.Budget) continue;

            if (BudgetParser.Parse(value) is not > 0) continue;

            var score = 0;
            if (known == CanonicalLeadFields.Budget || tokens.Any(KeyCues.Contains)) score += 2;
            if (BudgetParser.HasMoneyCue(value)) score += 1;
            if (score == 0) continue;               // a bare number under a name that says nothing

            if (score > bestScore) { best = value; bestScore = score; }
        }

        return best;
    }

    private static bool LooksLikeNonBudget(string v) =>
        v.Contains('@')                                               // email
        || Regex.IsMatch(v, @"^https?://|^www\.", RegexOptions.IgnoreCase)
        || Regex.IsMatch(v, @"^\d{4}-\d{2}-\d{2}")                    // ISO date / timestamp
        || Regex.IsMatch(v, @"^\+|^00\d")                             // international phone
        || Regex.IsMatch(v, @"^\d{10,}$");                            // a long bare digit run is a phone / id

    /// <summary>Splits a field name into lower-case words: "your_budget?" → [your, budget];
    /// "maxBudget" → [max, budget].</summary>
    private static string[] Tokens(string key) =>
        Regex.Matches(Regex.Replace(key ?? "", "([a-z])([A-Z])", "$1 $2"), "[A-Za-z]+")
             .Select(m => m.Value.ToLowerInvariant()).ToArray();
}
