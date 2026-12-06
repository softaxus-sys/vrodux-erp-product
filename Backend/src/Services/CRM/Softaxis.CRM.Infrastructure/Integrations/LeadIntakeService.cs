using System.Text.Json;
using System.Text.Json.Nodes;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Softaxis.BuildingBlocks.Application.AiEvents;
using Softaxis.BuildingBlocks.Infrastructure.Persistence;
using Softaxis.CRM.Application.LeadIntake;
using Softaxis.CRM.Application.LeadIntake.Abstractions;
using Softaxis.CRM.Application.LeadIntake.Dtos;
using Softaxis.CRM.Application.LeadIntake.Notifications;
using Softaxis.CRM.Domain.Entities;
using Softaxis.CRM.Domain.Entities.Integrations;
using Softaxis.CRM.Infrastructure.Persistence;

namespace Softaxis.CRM.Infrastructure.Integrations;

/// <summary>
/// The single intake funnel. Tenant-explicit (safe from anonymous webhook contexts):
/// it filters and stamps by <paramref name="tenantId"/> rather than relying on the ambient
/// tenant, because webhooks arrive unauthenticated.
/// </summary>
public sealed class LeadIntakeService(
    CrmDbContext db,
    IMediator mediator,
    IAiEventBus aiEvents,
    IEnumerable<IPortalAgentDirectory> agentDirectories,
    IEnumerable<IPortalListingDirectory> listingDirectories,
    Softaxis.CRM.Infrastructure.Services.IMetaConversionOutbox metaOutbox,
    ILogger<LeadIntakeService> logger) : ILeadIntakeService, IPortalOwnerResolver
{
    public async Task<IntakeResult> IngestAsync(CanonicalLead lead, Guid tenantId, Integration? integration, CancellationToken ct, LeadOwner? owner = null)
    {
        ApplyFieldMappings(lead, integration);
        NormalizeNames(lead);

        if (Clean(lead.Email) is null && Clean(lead.Phone) is null
            && Clean(lead.FirstName) is null && Clean(lead.LastName) is null)
            return IntakeResult.Rejected("Lead has no email, phone, or name — nothing to create.");

        // Resolved first, because when the source knows whose lead it is, the owner is part of
        // what makes two records "the same". A listing an agent registered as theirs wins over every
        // other rule: it is the agency's own statement of who published the property.
        PortalListing? registered = null;
        if (owner is null)
        {
            registered = await FindRegisteredListingAsync(lead, integration, tenantId, ct);
            owner = registered is not null ? await RegisteredListingOwnerAsync(registered, tenantId, ct) : null;
            if (owner is null) registered = null;   // agent no longer here: fall back, and don't credit the listing
            owner ??= await ResolveFromSourceAsync(lead, integration, tenantId, ct);
        }

        var result = await IngestResolvedAsync(lead, tenantId, integration, owner, ct);

        // Counted only when a lead was actually created or updated — a webhook retry is not a new
        // enquiry. Saved with the lead by the caller's SaveChanges; the listing is a tracked entity.
        if (registered is not null && result.Outcome is IntakeOutcome.Created or IntakeOutcome.Updated)
            registered.RecordEnquiry();
        return result;
    }

    private async Task<IntakeResult> IngestResolvedAsync(
        CanonicalLead lead, Guid tenantId, Integration? integration, LeadOwner? owner, CancellationToken ct)
    {
        var email = Clean(lead.Email)?.ToLowerInvariant();
        var phone = Clean(lead.Phone);
        var first = Clean(lead.FirstName);
        var last  = Clean(lead.LastName);

        // Every enquiry naming both a listing and its agent teaches the listing map, so a later
        // enquiry carrying only the reference (Bayut's WhatsApp push) still reaches that agent.
        // Saved with the lead by the caller's SaveChanges; the integration is a tracked entity.
        LearnListingAgent(lead, integration);

        // ── Duplicate detection (configurable) ────────────────────────────────
        var dedupe = ParseDedupe(integration?.DedupeConfig);
        var match = await FindDuplicateAsync(
            tenantId, email, phone, lead.ExternalLeadId, integration?.ProviderKey, owner?.UserId, dedupe,
            ListingKeys(lead).ToList(), ct);

        // Two very different situations used to share one answer, "duplicate — skipped":
        //
        //  • the SAME source record arriving twice (webhook retries are at-least-once) — a true
        //    no-op, and the only case that should be silently dropped;
        //  • the same PERSON getting in touch again — real, new work. Skipping those was losing a
        //    quarter of everything a property portal sends, usually on the same day, while a buyer
        //    messaged several agents at once. The second and third agent were never told.
        if (match is { } m)
        {
            if (m.MatchedOnExternalId)
            {
                logger.LogInformation("Intake: already received {External} for tenant {Tenant}.",
                    lead.ExternalLeadId, tenantId);
                return IntakeResult.Duplicate(m.LeadId);
            }

            if (lead.IsBulkImport)
                return await FillBlanksOnlyAsync(m.LeadId, lead, tenantId, ct);

            return await EnrichExistingAsync(m.LeadId, lead, tenantId, integration, owner, source: null, ct);
        }

        // ── Routing / assignment ──────────────────────────────────────────────
        // Precedence: an owner the caller resolved (the import knows exactly who) → the source
        // system's own owner (resolved above) → routing config.
        //
        // Routing config names a person as free text. Until this looked that name up, such a lead
        // carried a display name with AssignedToUserId NULL — so the card read "assigned to X"
        // while the alert handler, seeing no owner, fell through to its whole-team fan-out and
        // emailed the lead to every colleague holding crm.leads. Resolving the name here makes
        // routing produce a real owner like every other path, which also gives the lead a TeamId
        // (a team-less lead is invisible to team leads — Module 31).
        //
        // ResolveAssignee is called EXACTLY ONCE and cached: in round_robin it advances a persisted
        // cursor, so calling it twice would silently skip an agent in the rota.
        var routedName = owner is null ? Clean(ResolveAssignee(integration)) : null;
        if (routedName is not null)
            owner = await FindUserByNameAsync(routedName, tenantId, ct);

        var assignedTo = owner?.UserName ?? routedName ?? "";

        var source = !string.IsNullOrWhiteSpace(integration?.ProviderKey) ? integration!.ProviderKey
                   : !string.IsNullOrWhiteSpace(lead.UtmSource) ? lead.UtmSource!
                   : "integration";

        var newLead = new Lead(
            firstName:      Clip(first, 100) ?? "",
            lastName:       Clip(last, 100) ?? "",
            title:          Clip(lead.Title, 100) ?? "",
            company:        Clip(lead.Company, 200) ?? "",
            industry:       Clip(lead.Industry, 100) ?? "",
            email:          Clip(email, 200) ?? "",
            phone:          Clip(phone, 50) ?? "",
            country:        Clip(lead.Country, 100) ?? "",
            city:           Clip(lead.City, 100) ?? "",
            source:         source,
            priority:       "medium",
            estimatedValue: 0m,
            assignedTo:     Clip(assignedTo, 200) ?? "",
            notes:          Clip(lead.Notes, 2000));

        // Requirements captured from the lead-gen form (or promoted via field mappings).
        // A client whose form never mapped its budget question (or words it in a way the name classifier
        // cannot know) still gets the budget read from the answers themselves.
        var budgetText = !string.IsNullOrWhiteSpace(lead.Budget) ? lead.Budget : LeadBudgetFinder.Find(lead.RawFields);
        newLead.SetRequirements(Clip(lead.WhatsApp, 50), Clip(lead.InterestedIn, 500), Clip(budgetText, 100),
            Clip(lead.Message, 4000), Clip(lead.Timeframe, 100));
        newLead.SetPortalContactLink(Clip(lead.ContactLink, 1000));

        // Marketing / attribution — denormalized onto the lead for the drawer's Marketing panel.
        var platform = Clean(lead.Platform)
                    ?? (string.Equals(source, "integration", StringComparison.OrdinalIgnoreCase) ? null : Clean(source));
        newLead.SetMarketing(
            platform:            platform,
            formName:            Clean(lead.FormName),
            isOrganic:           lead.IsOrganic,
            campaign:            Clean(lead.Campaign) ?? Clean(lead.UtmCampaign),
            adName:              Clean(lead.AdName),
            adSetName:           Clean(lead.AdSetName),
            platformCreatedTime: Clean(lead.PlatformCreatedTime),
            customFields:        BuildCustomFields(lead.RawFields));

        // Derive a pipeline value from the free-text budget (inbound leads carry no numeric value),
        // detect an urgency tag from the message when no explicit timeframe came through, then run
        // automatic rule-based scoring from the captured signals (no activity yet → 0).
        newLead.DeriveEstimatedValueFromBudget();
        newLead.DetectTimeframeFromText();
        newLead.RecalculateScore(0);

        // Stamp tenant explicitly — webhook requests are anonymous, so the ambient tenant
        // is unresolved and SaveChanges' auto-stamp is a no-op.
        // Owner AND team together. A lead filed to a user but to no team is invisible to that
        // user's team lead (Module 31) — precisely what an import must not silently produce.
        if (owner is not null) newLead.AssignTo(owner.UserId, owner.UserName, owner.TeamId);

        StampTenant(newLead, tenantId);
        db.Leads.Add(newLead);

        var provenance = new LeadSource(newLead.Id, integration?.Id, source, lead.ExternalLeadId);
        provenance.SetAttribution(lead.Campaign, lead.CampaignId, lead.AdSetId, lead.AdId, lead.PageId, lead.FormId);
        provenance.SetUtm(lead.UtmSource, lead.UtmMedium, lead.UtmCampaign, lead.UtmTerm, lead.UtmContent);
        provenance.SetRaw(lead.RawJson);
        StampTenant(provenance, tenantId);
        db.LeadSources.Add(provenance);

        // A lead that arrived from a Meta ad is the first stage Meta wants to hear about. Queued in the
        // same save as the lead, so the lead cannot exist without its event.
        await metaOutbox.OnLeadCreatedAsync(newLead, provenance, ct);

        await db.SaveChangesAsync(ct);

        // Automations subscribe to this (task / email / outbound webhook / workflow).
        await mediator.Publish(new LeadIngestedNotification(
            tenantId, newLead.Id, integration?.Id, source, newLead.FullName, email, phone, assignedTo), ct);

        // Fire the AI event too (best-effort, never throws). Tenant-explicit overload: webhook
        // requests are anonymous, so the ambient-tenant overload would silently skip the event —
        // event-triggered AI automations and the voice agent must also fire for integration leads.
        await aiEvents.PublishAsync(new AiTriggerEvent(
            AiEventKeys.CrmLeadCreated, newLead.Id, $"New lead: {newLead.FullName}",
            JsonSerializer.Serialize(new
            {
                newLead.Id, newLead.FirstName, newLead.LastName, newLead.Company,
                newLead.Email, newLead.Phone, newLead.Country, newLead.City, newLead.Source,
            })), tenantId, ct);

        logger.LogInformation("Intake: created lead {Lead} for tenant {Tenant} via {Source}.", newLead.Id, tenantId, source);
        return IntakeResult.Created(newLead.Id);
    }

    // ── Field mapping ─────────────────────────────────────────────────────────

    private static void ApplyFieldMappings(CanonicalLead lead, Integration? integration)
    {
        if (integration?.FieldMappings is not { Count: > 0 } mappings) return;

        foreach (var m in mappings)
        {
            if (!lead.RawFields.TryGetValue(m.SourceField, out var value) || string.IsNullOrWhiteSpace(value))
                continue;

            switch (m.TargetField)
            {
                case CanonicalLeadFields.FirstName: lead.FirstName ??= value; break;
                case CanonicalLeadFields.LastName:  lead.LastName  ??= value; break;
                case CanonicalLeadFields.FullName:  lead.FullName  ??= value; break;
                case CanonicalLeadFields.Email:     lead.Email     ??= value; break;
                case CanonicalLeadFields.Phone:     lead.Phone     ??= value; break;
                case CanonicalLeadFields.Company:   lead.Company   ??= value; break;
                case CanonicalLeadFields.Title:     lead.Title     ??= value; break;
                case CanonicalLeadFields.Industry:  lead.Industry  ??= value; break;
                case CanonicalLeadFields.Address:   lead.Address   ??= value; break;
                case CanonicalLeadFields.City:      lead.City      ??= value; break;
                case CanonicalLeadFields.Country:   lead.Country   ??= value; break;
                case CanonicalLeadFields.Notes:     lead.Notes     ??= value; break;
                case CanonicalLeadFields.WhatsApp:     lead.WhatsApp     ??= value; break;
                case CanonicalLeadFields.InterestedIn: lead.InterestedIn ??= value; break;
                case CanonicalLeadFields.Budget:       lead.Budget       ??= value; break;
                case CanonicalLeadFields.Message:      lead.Message      ??= value; break;
                case CanonicalLeadFields.Timeframe:    lead.Timeframe    ??= value; break;
                case CanonicalLeadFields.Campaign:     lead.Campaign     ??= value; break;
                case CanonicalLeadFields.FormName:     lead.FormName     ??= value; break;
            }
        }
    }

    private static void NormalizeNames(CanonicalLead lead)
    {
        if (!string.IsNullOrWhiteSpace(lead.FirstName)) return;
        var full = Clean(lead.FullName);
        if (full is null) return;

        var parts = full.Split(' ', 2, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        lead.FirstName = parts.Length > 0 ? parts[0] : full;
        if (parts.Length > 1) lead.LastName ??= parts[1];
    }

    // ── Duplicate detection ───────────────────────────────────────────────────

    /// <summary>An existing lead this payload belongs to, and what identified it.</summary>
    private readonly record struct DuplicateMatch(Guid LeadId, bool MatchedOnExternalId);

    /// <param name="ownerUserId">
    /// When the source system says who owns this lead, two records only count as the same lead if
    /// they belong to the SAME owner.
    ///
    /// <para>On a property portal one buyer commonly contacts several agents — 433 people in the
    /// connected account did, some as many as ten. Merging on the phone number alone gave the lead
    /// to whichever agent happened to be most recent and left the others with nothing, even though
    /// the portal had assigned each of them an enquiry of their own. Each agent now gets their own
    /// lead; repeat contact with the SAME agent still merges onto theirs.</para>
    ///
    /// <para>Null for sources that do not know an owner (web forms, ad platforms), which keeps the
    /// plain one-lead-per-person behaviour for them.</para>
    /// </param>
    private async Task<DuplicateMatch?> FindDuplicateAsync(
        Guid tenantId, string? email, string? phone, string? externalId, string? providerKey,
        Guid? ownerUserId, DedupeRules rules, IReadOnlyList<string> listingKeys, CancellationToken ct)
    {
        if (rules.ByExternalId && !string.IsNullOrWhiteSpace(externalId) && !string.IsNullOrWhiteSpace(providerKey))
        {
            var src = await db.LeadSources.AsNoTracking()
                .Where(x => EF.Property<Guid?>(x, TenantIsolation.Column) == tenantId
                         && x.ProviderKey == providerKey && x.ExternalLeadId == externalId)
                .Select(x => (Guid?)x.LeadId)
                .FirstOrDefaultAsync(ct);
            // The same source record, seen before — provenance rows are written per enquiry, so
            // this is what makes an at-least-once webhook redelivery a genuine no-op.
            if (src is not null) return new DuplicateMatch(src.Value, MatchedOnExternalId: true);
        }

        var leads = db.Leads.AsNoTracking()
            .Where(x => !x.IsDeleted && EF.Property<Guid?>(x, TenantIsolation.Column) == tenantId);

        // An unowned lead is still a match: the first agent to be given this person should take it
        // over rather than have a second copy created alongside it.
        if (ownerUserId is { } oid)
            leads = leads.Where(x => x.AssignedToUserId == oid || x.AssignedToUserId == null);

        // Same person AND same listing = one lead (repeat contact goes on its timeline). Same person on
        // a DIFFERENT listing is a new enquiry and gets its own lead. The listing a lead is about lives
        // in its CustomFields (listing_reference / listing_id), which is JSON, so candidates are
        // narrowed in SQL by email/phone and the listing compared in memory.
        if (rules.ByEmail && !string.IsNullOrWhiteSpace(email))
        {
            var byEmail = await leads.Where(x => x.Email == email)
                .OrderBy(x => x.CreatedAt).Select(x => new { x.Id, x.CustomFields }).Take(50).ToListAsync(ct);
            var hit = byEmail.FirstOrDefault(c => SameListing(c.CustomFields, listingKeys));
            if (hit is not null) return new DuplicateMatch(hit.Id, MatchedOnExternalId: false);
        }

        if (rules.ByPhone && !string.IsNullOrWhiteSpace(phone))
        {
            var byPhone = await leads.Where(x => x.Phone == phone)
                .OrderBy(x => x.CreatedAt).Select(x => new { x.Id, x.CustomFields }).Take(50).ToListAsync(ct);
            var hit = byPhone.FirstOrDefault(c => SameListing(c.CustomFields, listingKeys));
            if (hit is not null) return new DuplicateMatch(hit.Id, MatchedOnExternalId: false);
        }

        return null;
    }

    /// <summary>
    /// Whether an existing lead is about the same listing as this enquiry. No listing on the enquiry
    /// (web forms, ads) keeps the old one-lead-per-person rule. An existing lead with no listing only
    /// matches an enquiry that also has none.
    /// </summary>
    internal static bool SameListing(IReadOnlyDictionary<string, string>? customFields, IReadOnlyList<string> incoming)
    {
        if (incoming.Count == 0) return true;
        var existing = new List<string>();
        if (customFields is not null)
            foreach (var (k, v) in customFields)
            {
                var nk = Normalize(k);
                if ((nk is "listingreference" or "listingid") && !string.IsNullOrWhiteSpace(v)) existing.Add(v.Trim());
            }
        if (existing.Count == 0) return false;
        return existing.Any(e => incoming.Any(i => string.Equals(e, i, StringComparison.OrdinalIgnoreCase)));
    }

    // ── Repeat contact ────────────────────────────────────────────────────────

    /// <summary>
    /// Someone already in the CRM has been in touch again. The existing lead is enriched rather
    /// than duplicated: the contact goes on its timeline, newer details fill in, the score is
    /// recomputed, and the owner is notified — so a returning buyer surfaces instead of vanishing.
    /// </summary>
    private async Task<IntakeResult> EnrichExistingAsync(
        Guid leadId, CanonicalLead lead, Guid tenantId, Integration? integration,
        LeadOwner? owner, string? source, CancellationToken ct)
    {
        var existing = await db.Leads.FirstOrDefaultAsync(
            x => x.Id == leadId && EF.Property<Guid?>(x, TenantIsolation.Column) == tenantId, ct);
        if (existing is null) return IntakeResult.Duplicate(leadId);

        source ??= !string.IsNullOrWhiteSpace(integration?.ProviderKey) ? integration!.ProviderKey : "integration";

        // Ownership only moves when the source says so. A repeat enquiry must NOT quietly transfer
        // a lead to whichever agent happened to receive the latest message — the first agent owns
        // the relationship. An unowned lead is the exception: someone is better than nobody.
        owner ??= await ResolveAsync(lead, integration, tenantId, ct);
        if (owner is not null && (lead.IsReassignment || existing.AssignedToUserId is null))
            existing.AssignTo(owner.UserId, owner.UserName, owner.TeamId);

        // Newer details win where they exist, but never blank out what is already known — the
        // timeline keeps the previous values, so nothing is actually lost.
        existing.SetRequirements(
            Clip(lead.WhatsApp, 50)      ?? existing.WhatsApp,
            Clip(lead.InterestedIn, 500) ?? existing.InterestedIn,
            Clip(lead.Budget, 100)       ?? existing.Budget,
            Clip(lead.Message, 4000)     ?? existing.Message,
            Clip(lead.Timeframe, 100)    ?? existing.PurchaseTimeframe);
        // The latest enquiry's link is the one the agent should answer through.
        existing.SetPortalContactLink(Clip(lead.ContactLink, 1000));

        var activity = new Activity(
            type:          "note",
            subject:       Clip(RepeatSubject(lead, source), 300) ?? "Enquiry",
            description:   Clip(lead.Notes, 2000) ?? Clip(lead.Message, 2000),
            relatedToType: "lead",
            relatedToId:   existing.Id,
            relatedToName: existing.FullName,
            dueDate:       null,
            assignedTo:    existing.AssignedTo);
        StampTenant(activity, tenantId);
        db.Activities.Add(activity);

        // Provenance per enquiry, not per lead: without a row for THIS record, a webhook redelivery
        // would look like yet another repeat and log the same contact twice.
        var provenance = new LeadSource(existing.Id, integration?.Id, source, lead.ExternalLeadId);
        provenance.SetRaw(lead.RawJson);
        StampTenant(provenance, tenantId);
        db.LeadSources.Add(provenance);

        // Getting in touch again is the strongest intent signal there is, so it must move the score.
        var activityCount = await db.Activities.CountAsync(
            a => a.RelatedToType == "lead" && a.RelatedToId == existing.Id && !a.IsDeleted, ct);
        existing.DeriveEstimatedValueFromBudget();
        existing.DetectTimeframeFromText();
        existing.RecalculateScore(activityCount + 1);

        await db.SaveChangesAsync(ct);

        // Same notification as a new lead: to the owner this IS new work, and automations that act
        // on an incoming enquiry should fire for a returning buyer too.
        await mediator.Publish(new LeadIngestedNotification(
            tenantId, existing.Id, integration?.Id, source, existing.FullName,
            existing.Email, existing.Phone, existing.AssignedTo), ct);

        logger.LogInformation(
            "Intake: repeat contact recorded on lead {Lead} for tenant {Tenant} via {Source}.",
            existing.Id, tenantId, source);

        return IntakeResult.Updated(existing.Id);
    }

    /// <summary>
    /// A file upload matched an existing lead. Only EMPTY fields are filled from the file; nothing
    /// existing is overwritten, and no activity, provenance row, score bump or notification is
    /// created — so importing the same file again is a harmless no-op.
    /// </summary>
    private async Task<IntakeResult> FillBlanksOnlyAsync(
        Guid leadId, CanonicalLead lead, Guid tenantId, CancellationToken ct)
    {
        var existing = await db.Leads.FirstOrDefaultAsync(
            x => x.Id == leadId && EF.Property<Guid?>(x, TenantIsolation.Column) == tenantId, ct);
        if (existing is null) return IntakeResult.Duplicate(leadId);

        static string? Blank(string? s) => string.IsNullOrWhiteSpace(s) ? null : s;

        var whatsApp = Blank(existing.WhatsApp)          ?? Clip(lead.WhatsApp, 50);
        var interest = Blank(existing.InterestedIn)      ?? Clip(lead.InterestedIn, 500);
        var budget   = Blank(existing.Budget)            ?? Clip(lead.Budget, 100);
        var message  = Blank(existing.Message)           ?? Clip(lead.Message, 4000);
        var timeframe = Blank(existing.PurchaseTimeframe) ?? Clip(lead.Timeframe, 100);

        var changed = whatsApp != existing.WhatsApp || interest != existing.InterestedIn
                   || budget != existing.Budget || message != existing.Message
                   || timeframe != existing.PurchaseTimeframe;
        if (!changed) return IntakeResult.Duplicate(leadId);

        existing.SetRequirements(whatsApp, interest, budget, message, timeframe);
        var activityCount = await db.Activities.CountAsync(
            a => a.RelatedToType == "lead" && a.RelatedToId == existing.Id && !a.IsDeleted, ct);
        existing.DeriveEstimatedValueFromBudget();
        existing.DetectTimeframeFromText();
        existing.RecalculateScore(activityCount);
        await db.SaveChangesAsync(ct);
        return IntakeResult.Updated(leadId);
    }

    private static string RepeatSubject(CanonicalLead lead, string source)
    {
        if (lead.IsReassignment) return "Reassigned by " + Humanise(source);
        var what = Clean(lead.InterestedIn);
        var head = Humanise(source) + " enquiry";
        return what is null ? head : $"{head} — {(what.Length > 90 ? what[..90] + "…" : what)}";
    }

    private static string Humanise(string s) =>
        string.IsNullOrWhiteSpace(s) ? "New" :
        char.ToUpperInvariant(s[0]) + s[1..].Replace('-', ' ').Replace('_', ' ');

    // ── Routing ───────────────────────────────────────────────────────────────

    /// <summary>
    /// Resolves the lead to a real Vrodux user using the source system's own owner id.
    ///
    /// <para>Routing config can only name someone, which leaves <c>AssignedToUserId</c> and
    /// <c>TeamId</c> null — and since Module 31 a record with no team is invisible to team leads.
    /// When the source already knows whose lead it is (a portal assigns each enquiry to an agent),
    /// honouring that beats round-robining it to whoever is next.</para>
    /// </summary>
    public async Task<LeadOwner?> ResolveAsync(
        CanonicalLead lead, Integration? integration, Guid tenantId, CancellationToken ct)
    {
        if (await FindRegisteredListingAsync(lead, integration, tenantId, ct) is { } registered
            && await RegisteredListingOwnerAsync(registered, tenantId, ct) is { } owner)
            return owner;
        return await ResolveFromSourceAsync(lead, integration, tenantId, ct);
    }

    /// <summary>
    /// The listing an agent registered in Vrodux (CRM → My Listings) that this enquiry is about, or null.
    ///
    /// <para>Tenant-explicit — webhooks arrive with no ambient tenant, so the query filter is ignored and
    /// the tenant is applied by hand. Matched on either key, since a push may carry the reference, the
    /// id, or both. When the two keys point at different registrations the reference wins: it is the
    /// account's own code, the id is only read out of a URL.</para>
    /// </summary>
    private async Task<PortalListing?> FindRegisteredListingAsync(
        CanonicalLead lead, Integration? integration, Guid tenantId, CancellationToken ct)
    {
        var keys = ListingKeys(lead).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
        if (keys.Count == 0) return null;

        var query = db.PortalListings.IgnoreQueryFilters()
            .Where(x => EF.Property<Guid?>(x, TenantIsolation.Column) == tenantId && !x.IsDeleted && x.IsActive
                        && ((x.Reference != null && keys.Contains(x.Reference))
                            || (x.ListingId != null && keys.Contains(x.ListingId))));
        if (integration is not null) query = query.Where(x => x.Portal == integration.ProviderKey);

        var hits = await query.Take(5).ToListAsync(ct);
        if (hits.Count == 0) return null;

        var reference = Clean(lead.ListingReference);
        return hits.FirstOrDefault(x => reference is not null
                                        && string.Equals(x.Reference, reference, StringComparison.OrdinalIgnoreCase))
               ?? hits[0];
    }

    /// <summary>The registered agent as a lead owner — null when their login no longer exists here.</summary>
    private async Task<LeadOwner?> RegisteredListingOwnerAsync(PortalListing listing, Guid tenantId, CancellationToken ct)
    {
        var exists = await db.Set<IdentityUserView>().AsNoTracking()
            .AnyAsync(u => u.Id == listing.AgentUserId && u.TenantId == tenantId && !u.IsDeleted, ct);
        if (!exists) return null;
        return new LeadOwner(listing.AgentUserId, listing.AgentName,
            listing.TeamId ?? await SoleTeamAsync(listing.AgentUserId, tenantId, ct));
    }

    private async Task<LeadOwner?> ResolveFromSourceAsync(
        CanonicalLead lead, Integration? integration, Guid tenantId, CancellationToken ct)
    {
        var routing = ParseRouting(integration?.RoutingConfig);

        // 1. The source named its own owner, and an admin mapped that owner to a Vrodux user.
        var agentKey = Clean(lead.ExternalOwnerId);
        if (agentKey is not null && FindEntry(routing.ExternalMap, agentKey) is { } direct
            && ToOwner(direct.UserId, direct.UserName, direct.TeamId) is { } mapped)
            return mapped;

        // 2. Only a listing (Bayut's WhatsApp push names no agent at all): the listing map says whose
        //    listing it is — a user an admin pinned to it, or the portal agent learned from an earlier
        //    enquiry on the same property. Both keys are tried because the reference and the numeric
        //    listing id are different identifiers and a payload may carry either one alone.
        var agentPhone = Clean(lead.ExternalOwnerPhone);
        if (agentKey is null)
        {
            foreach (var key in ListingKeys(lead))
            {
                if (FindEntry(routing.ListingMap, key) is not { } listing) continue;

                if (ToOwner(listing.UserId, listing.UserName, listing.TeamId) is { } pinned) return pinned;

                agentKey   = Clean(listing.AgentKey);
                agentPhone ??= Clean(listing.AgentPhone);
                if (agentKey is not null && FindEntry(routing.ExternalMap, agentKey) is { } viaAgent
                    && ToOwner(viaAgent.UserId, viaAgent.UserName, viaAgent.TeamId) is { } agentOwner)
                    return agentOwner;
                break;
            }
        }

        // 2b. Still nothing, and the enquiry names a listing: ask who holds it. This is what makes
        //     a Bayut WhatsApp push routable on its own. Its payload has no agent, and waiting for
        //     a pull enquiry on the same property to teach us is a wait with no end in sight.
        var agentName = Clean(lead.ExternalOwnerName);
        var email = Clean(lead.ExternalOwnerEmail);
        var fromPublicListing = false;
        if (agentKey is null && email is null && agentPhone is null && integration is not null)
        {
            foreach (var listingKey in ListingKeys(lead))
            {
                var found = false;
                foreach (var directory in listingDirectories)
                {
                    if (!directory.Handles(integration.ProviderKey)) continue;
                    if (await directory.FindListingAgentAsync(
                            integration.Id, integration.ProviderKey, listingKey, ct) is not { } listingAgent)
                        continue;

                    agentKey     = Clean(listingAgent.Key);
                    agentName  ??= Clean(listingAgent.Name);
                    email      ??= Clean(listingAgent.Email);
                    agentPhone ??= Clean(listingAgent.Phone);
                    // Flagged because it changes how the match is made below: these details came
                    // from a public listing page, not from the account's own directory.
                    fromPublicListing = true;
                    found = true;
                    break;
                }
                if (found) break;
            }
        }

        // 3. The payload named an agent we have no contact details for — Property Finder identifies
        //    its agents by a bare publicProfile.id. Ask the portal's own directory who that is, so a
        //    newly-added agent is matched on their first lead instead of waiting for someone to
        //    re-run the import wizard. Fail-soft: an unavailable directory just returns null.
        if (agentKey is not null && email is null && agentPhone is null && integration is not null)
        {
            foreach (var directory in agentDirectories)
            {
                if (!directory.Handles(integration.ProviderKey)) continue;
                if (await directory.FindAsync(integration.Id, integration.ProviderKey, agentKey, ct) is not { } agent)
                    break;
                email      = Clean(agent.Email);
                agentPhone = Clean(agent.Phone);
                agentName ??= Clean(agent.Name);
                break;
            }
        }

        // 4. Match the portal agent to a login in THIS workspace.
        //
        //    Name leads ONLY when the details came from a public listing. What a portal shows
        //    publicly is frequently the AGENCY's address ("hello@agency.ae") or a masked forwarding
        //    number, both shared by everyone there — matching on those would funnel an entire
        //    agency's leads onto one person, silently. The agent's NAME is the one field that is
        //    actually about the individual. An account's own directory (Property Finder's
        //    /v1/users) carries real per-agent details, so that path keeps email first.
        email ??= agentKey is not null && agentKey.Contains('@') ? agentKey : null;

        LeadOwner? matched = null;
        if (fromPublicListing && agentName is not null)
            matched = await FindUserByNameAsync(agentName, tenantId, ct);

        matched ??= email is not null ? await FindUserByEmailAsync(email, tenantId, ct) : null;
        matched ??= agentPhone is not null ? await FindUserByPhoneAsync(agentPhone, tenantId, ct) : null;
        if (matched is null) return null;

        // Written back so the match is made once, not on every enquiry that agent ever sends — and
        // so an admin can see in Routing who the portal's agents resolved to. Only ever ADDS a key
        // the map does not already hold, so a mapping an admin set by hand is never overwritten.
        if (agentKey is not null && integration is not null
            && FindEntry(routing.ExternalMap, agentKey) is null)
            RememberAgentMapping(integration, agentKey, matched, agentName);

        // Recorded against the listing too, so the next enquiry on this property resolves from our
        // own map rather than calling the lookup service again.
        if (fromPublicListing && integration is not null && agentKey is not null)
            RememberListingAgent(integration, ListingKeys(lead), agentKey, agentName, agentPhone);

        return matched;
    }

    /// <summary>
    /// Adds one portal-agent → user mapping to the integration's <c>externalMap</c>, preserving
    /// every other routing setting. Edited as JSON in place rather than re-serialised from the
    /// parsed rules, which would drop any key this code does not model.
    /// </summary>
    private static void RememberAgentMapping(Integration integration, string agentKey, LeadOwner owner, string? agentName)
    {
        JsonObject root;
        try
        {
            root = JsonNode.Parse(string.IsNullOrWhiteSpace(integration.RoutingConfig) ? "{}" : integration.RoutingConfig)
                   as JsonObject ?? new JsonObject();
        }
        catch { return; }   // never overwrite a routing config we cannot read

        if (root["externalMap"] is not JsonObject map)
        {
            map = new JsonObject();
            root["externalMap"] = map;
        }
        if (map.Any(e => string.Equals(e.Key, agentKey, StringComparison.OrdinalIgnoreCase))) return;

        map[agentKey] = new JsonObject
        {
            ["userId"]    = owner.UserId.ToString(),
            ["userName"]  = owner.UserName,
            ["teamId"]    = owner.TeamId?.ToString(),
            ["agentName"] = agentName,
            ["learned"]   = true,
        };
        root["mode"] ??= "fixed";
        integration.SetRoutingConfig(root.ToJsonString());
    }

    /// <summary>
    /// Every identifier this enquiry offers for the property, most specific first. The reference is
    /// preferred because it is the account's own code; the numeric id is what a listing URL yields.
    /// </summary>
    private static IEnumerable<string> ListingKeys(CanonicalLead lead)
    {
        if (Clean(lead.ListingReference) is { } r) yield return r;
        if (Clean(lead.ListingId) is { } id) yield return id;
    }


    /// <summary>Tenant-scoped login lookup by email; filed to the user's team only when they have exactly one.</summary>
    private async Task<LeadOwner?> FindUserByEmailAsync(string email, Guid tenantId, CancellationToken ct)
    {
        var normalized = email.Trim().ToLowerInvariant();
        var user = await db.Set<IdentityUserView>().AsNoTracking()
            .Where(u => u.TenantId == tenantId && !u.IsDeleted && u.Email == normalized)
            .Select(u => new { u.Id, u.FirstName, u.LastName, u.Username })
            .FirstOrDefaultAsync(ct);
        if (user is null) return null;

        // Same "don't guess" rule as elsewhere: a person in several teams gets no team rather than the wrong one.
        var teams = await (
                from m in db.Set<IdentityTeamMemberView>()
                join t in db.Set<IdentityTeamView>() on m.TeamId equals t.Id
                where m.UserId == user.Id && t.TenantId == tenantId && t.IsActive && !t.IsDeleted
                select t.Id)
            .Distinct().Take(2).ToListAsync(ct);

        var name = $"{user.FirstName} {user.LastName}".Trim();
        return new LeadOwner(user.Id, name.Length > 0 ? name : user.Username, teams.Count == 1 ? teams[0] : null);
    }

    /// <summary>
    /// Tenant-scoped login lookup by phone number.
    ///
    /// <para>Compared on the last nine digits, not on equality. The same person is written
    /// "971505035501" by the portal, "+971 50 503 5501" in their profile and "0505035501" by
    /// whoever typed it in a hurry; an exact match finds none of those against the others. Nine
    /// digits is the UAE subscriber number without the country code or the trunk zero — long
    /// enough not to collide across a workspace, short enough to survive every spelling.</para>
    ///
    /// <para>An ambiguous match is treated as no match: two logins ending in the same nine digits
    /// means the number does not identify a person, and picking one would hand the lead to
    /// someone who never listed the property.</para>
    /// </summary>
    private async Task<LeadOwner?> FindUserByPhoneAsync(string phone, Guid tenantId, CancellationToken ct)
    {
        var digits = new string(phone.Where(char.IsAsciiDigit).ToArray());
        if (digits.Length < 9) return null;                    // too short to identify anyone
        var tail = digits[^9..];

        // Loaded and compared in memory: the stored numbers carry spaces, dashes and "+", which SQL
        // cannot strip without a scan-per-row anyway, and a workspace's user list is small.
        var candidates = await db.Set<IdentityUserView>().AsNoTracking()
            .Where(u => u.TenantId == tenantId && !u.IsDeleted && u.PhoneNumber != null && u.PhoneNumber != "")
            .Select(u => new { u.Id, u.FirstName, u.LastName, u.Username, u.PhoneNumber })
            .ToListAsync(ct);

        var matches = candidates
            .Where(u =>
            {
                var d = new string(u.PhoneNumber!.Where(char.IsAsciiDigit).ToArray());
                return d.Length >= 9 && d[^9..] == tail;
            })
            .Take(2).ToList();
        if (matches.Count != 1) return null;

        var hit  = matches[0];
        var name = $"{hit.FirstName} {hit.LastName}".Trim();
        return new LeadOwner(hit.Id, name.Length > 0 ? name : hit.Username, await SoleTeamAsync(hit.Id, tenantId, ct));
    }

    /// <summary>The user's team when they are in exactly one — the same "don't guess" rule used everywhere else.</summary>
    private async Task<Guid?> SoleTeamAsync(Guid userId, Guid tenantId, CancellationToken ct)
    {
        var teams = await (
                from m in db.Set<IdentityTeamMemberView>()
                join t in db.Set<IdentityTeamView>() on m.TeamId equals t.Id
                where m.UserId == userId && t.TenantId == tenantId && t.IsActive && !t.IsDeleted
                select t.Id)
            .Distinct().Take(2).ToListAsync(ct);
        return teams.Count == 1 ? teams[0] : null;
    }

    /// <summary>
    /// Tenant-scoped login lookup by full name.
    ///
    /// <para>Used only for details read off a public listing, where the email and phone shown are
    /// often the agency's rather than the agent's. Names are a weak identifier, so the rules are
    /// strict: compared with punctuation and extra spacing removed, and <b>a match is only accepted
    /// when exactly one login matches</b>. Two people called Mohammed Khan means the name does not
    /// identify anyone, and picking one would hand the lead to someone who never listed the
    /// property — the precise failure this whole path exists to avoid.</para>
    /// </summary>
    private async Task<LeadOwner?> FindUserByNameAsync(string fullName, Guid tenantId, CancellationToken ct)
    {
        var wanted = NormalizeName(fullName);
        if (wanted.Length < 4) return null;   // too short to identify anyone

        // A routing pool and a portal directory both tend to tag a name with a branch or team —
        // "Maria Noreen (TI)". That is a label, not part of anybody's name, so an exact match alone
        // would never resolve her and the lead would stay ownerless. Tried only as a SECOND pass,
        // so a genuine exact match always wins.
        var stripped = NormalizeName(StripTrailingTag(fullName));

        var candidates = await db.Set<IdentityUserView>().AsNoTracking()
            .Where(u => u.TenantId == tenantId && !u.IsDeleted)
            .Select(u => new NameCandidate(u.Id, u.FirstName, u.LastName, u.Username))
            .ToListAsync(ct);

        var hit = UniqueByName(candidates, wanted);
        if (hit is null && stripped.Length >= 4 && stripped != wanted)
            hit = UniqueByName(candidates, stripped);
        if (hit is null) return null;

        var name = $"{hit.FirstName} {hit.LastName}".Trim();
        return new LeadOwner(hit.Id, name.Length > 0 ? name : hit.Username, await SoleTeamAsync(hit.Id, tenantId, ct));
    }

    private sealed record NameCandidate(Guid Id, string FirstName, string LastName, string Username);

    /// <summary>
    /// The one user whose name is <paramref name="target"/>, or null.
    ///
    /// <para>Ambiguity is never resolved by guessing: two people sharing a name means nobody is
    /// matched, because picking one would hand a colleague's leads to the wrong person silently.</para>
    /// </summary>
    private static NameCandidate? UniqueByName(IReadOnlyList<NameCandidate> candidates, string target)
    {
        var found = candidates
            .Where(u => NormalizeName($"{u.FirstName} {u.LastName}") == target
                     || NormalizeName(u.Username) == target)
            .Take(2).ToList();
        return found.Count == 1 ? found[0] : null;
    }

    /// <summary>Drops a trailing "(...)" tag — a branch or team label appended to a display name.</summary>
    private static string StripTrailingTag(string s)
    {
        var t = s.Trim();
        var open = t.LastIndexOf('(');
        return open > 0 && t.EndsWith(')') ? t[..open].Trim() : t;
    }

    /// <summary>Lower-cased letters and digits only, single-spaced — so "Al-Mansoori" matches "Al Mansoori".</summary>
    private static string NormalizeName(string s)
    {
        var parts = new string(s.Select(c => char.IsLetterOrDigit(c) ? char.ToLowerInvariant(c) : ' ').ToArray())
            .Split(' ', StringSplitOptions.RemoveEmptyEntries);
        return string.Join(' ', parts);
    }

    private static LeadOwner? ToOwner(string? userId, string? userName, string? teamId) =>
        Guid.TryParse(userId, out var u)
            ? new LeadOwner(u, userName ?? "", Guid.TryParse(teamId, out var t) ? t : null)
            : null;

    /// <summary>Case-insensitive lookup — listing references and agent emails arrive in whatever case the portal uses.</summary>
    private static T? FindEntry<T>(Dictionary<string, T>? map, string key) where T : class
    {
        if (map is null || map.Count == 0) return null;
        if (map.TryGetValue(key, out var hit)) return hit;
        foreach (var (k, v) in map)
            if (string.Equals(k.Trim(), key, StringComparison.OrdinalIgnoreCase)) return v;
        return null;
    }

    /// <summary>
    /// Records listing → portal agent in the integration's routing config (<c>listingMap</c>). Learned
    /// entries follow the portal when a listing changes hands; an entry an admin set is never replaced.
    /// Edits the JSON in place so every other routing setting is preserved untouched.
    /// </summary>
    private static void LearnListingAgent(CanonicalLead lead, Integration? integration)
    {
        if (integration is null) return;
        var agentKey = Clean(lead.ExternalOwnerId);
        if (agentKey is null) return;

        // Recorded under EVERY identifier this enquiry carried for the property. A pull enquiry
        // usually states both the reference and the listing id; a push may quote only a URL. Storing
        // one and looking up the other is exactly how the match silently fails.
        RememberListingAgent(
            integration, ListingKeys(lead), agentKey,
            Clean(lead.ExternalOwnerName)
                ?? (lead.RawFields.TryGetValue("agent_name", out var rawName) ? rawName : null),
            Clean(lead.ExternalOwnerPhone));
    }

    /// <summary>
    /// Writes listing → agent into the integration's <c>listingMap</c>, under every identifier
    /// given for the property. A pull enquiry usually states both the reference and the listing id;
    /// a push may quote only a URL. Storing one and looking up the other is exactly how the match
    /// silently fails.
    /// </summary>
    private static void RememberListingAgent(
        Integration integration, IEnumerable<string> listingKeys,
        string agentKey, string? agentName, string? agentPhone)
    {
        var keys = listingKeys.ToList();
        if (keys.Count == 0) return;

        JsonObject root;
        try
        {
            root = JsonNode.Parse(string.IsNullOrWhiteSpace(integration.RoutingConfig) ? "{}" : integration.RoutingConfig)
                   as JsonObject ?? new JsonObject();
        }
        catch { return; }   // never overwrite a routing config we cannot read

        if (root["listingMap"] is not JsonObject map)
        {
            map = new JsonObject();
            root["listingMap"] = map;
        }

        var changed = false;

        foreach (var key in keys)
        {
            var existingKey = map.Select(x => x.Key)
                .FirstOrDefault(k => string.Equals(k, key, StringComparison.OrdinalIgnoreCase));
            if (existingKey is not null && map[existingKey] is JsonObject current)
            {
                var learned = current["learned"] is JsonValue lv && lv.TryGetValue<bool>(out var b) && b;
                if (!learned) continue;   // an admin's entry wins
                var sameAgent = current["agentKey"] is JsonValue av && av.TryGetValue<string>(out var known)
                             && string.Equals(known, agentKey, StringComparison.OrdinalIgnoreCase);
                // A known agent still gets rewritten when this enquiry adds a phone we did not have —
                // that is the field the next push will be matched on.
                var addsPhone = agentPhone is not null
                             && !(current["agentPhone"] is JsonValue pv && pv.TryGetValue<string>(out var p0)
                                  && !string.IsNullOrWhiteSpace(p0));
                if (sameAgent && !addsPhone) continue;
                map.Remove(existingKey);
            }

            map[key] = new JsonObject
            {
                ["agentKey"]   = agentKey,
                ["agentName"]  = agentName,
                ["agentPhone"] = agentPhone,
                ["learned"]    = true,
            };
            changed = true;
        }

        if (!changed) return;
        root["mode"] ??= "fixed";
        integration.SetRoutingConfig(root.ToJsonString());
    }

    private static string ResolveAssignee(Integration? integration)
    {
        var routing = ParseRouting(integration?.RoutingConfig);
        return routing.Mode switch
        {
            "unassigned"  => "",
            "round_robin" when routing.Pool is { Length: > 0 } && integration is not null
                          => routing.Pool[integration.NextRoutingCursor(routing.Pool.Length)],
            _             => routing.AssignTo ?? "",
        };
    }

    // ── Helpers ───────────────────────────────────────────────────────────────

    private void StampTenant(object entity, Guid tenantId) =>
        db.Entry(entity).Property(TenantIsolation.Column).CurrentValue = tenantId;

    private static string? Clean(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();

    /// <summary>
    /// Trim to what the column can hold.
    ///
    /// <para>Every value here comes from someone else's system, so its length is not ours to
    /// assume. A property portal listing title, an enquiry note or a call-recording URL can each
    /// be far longer than the field it lands in, and SQL Server answers that with "String or
    /// binary data would be truncated" — which fails the whole save, not just the long field. One
    /// oversized title would abandon an entire import batch.</para>
    ///
    /// <para>The limits mirror <c>CrmConfigurations</c>. They are stated at the call site rather
    /// than centralised so that changing a column and forgetting this is a visible mismatch.</para>
    /// </summary>
    private static string? Clip(string? s, int max)
    {
        var v = Clean(s);
        return v is null || v.Length <= max ? v : v[..max];
    }

    /// <summary>
    /// Raw source fields that were NOT promoted to a standard lead field become the lead's
    /// "Form Responses" (survey Q&amp;A / custom questions). Known contact/attribution keys are
    /// filtered out so the catch-all doesn't just repeat name/email/phone.
    /// </summary>
    private static Dictionary<string, string>? BuildCustomFields(IReadOnlyDictionary<string, string?> raw)
    {
        if (raw.Count == 0) return null;
        var extra = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var (k, v) in raw)
        {
            if (string.IsNullOrWhiteSpace(k) || string.IsNullOrWhiteSpace(v)) continue;
            if (KnownRawKeys.Contains(Normalize(k))) continue;
            extra[k] = v.Trim();
        }
        return extra.Count > 0 ? extra : null;
    }

    private static string Normalize(string s)
    {
        Span<char> buf = stackalloc char[s.Length];
        var n = 0;
        foreach (var c in s)
            if (char.IsLetterOrDigit(c)) buf[n++] = char.ToLowerInvariant(c);
        return new string(buf[..n]);
    }

    private static readonly HashSet<string> KnownRawKeys = new(StringComparer.Ordinal)
    {
        "firstname", "lastname", "fullname", "name", "email", "emailaddress", "phone", "phonenumber",
        "mobile", "company", "companyname", "jobtitle", "title", "industry", "address", "streetaddress",
        "city", "country", "notes", "whatsapp", "whatsappnumber", "interestedin", "budget", "message",
        "timeframe", "timeline", "whentobuy", "whenlookingtobuy", "purchasetimeline", "buyingtimeline",
        "whenplanningtoinvest", "movein", "urgency",
        "campaign", "campaignname", "formname", "form",
        // Promoted to Lead.PortalContactLink and shown as the tracked reply button.
        "contactlink", "contacturl",
    };

    private static DedupeRules ParseDedupe(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return new DedupeRules(true, true, true);
        try { return JsonSerializer.Deserialize<DedupeRules>(json, JsonOpts) ?? new(true, true, true); }
        catch { return new DedupeRules(true, true, true); }
    }

    private static RoutingRules ParseRouting(string? json)
    {
        if (string.IsNullOrWhiteSpace(json)) return new RoutingRules("fixed", null, null);
        try { return JsonSerializer.Deserialize<RoutingRules>(json, JsonOpts) ?? new("fixed", null, null); }
        catch { return new RoutingRules("fixed", null, null); }
    }

    private static readonly JsonSerializerOptions JsonOpts = new(JsonSerializerDefaults.Web);

    private sealed record DedupeRules(bool ByEmail, bool ByPhone, bool ByExternalId);
    private sealed record RoutingRules(
        string Mode, string? AssignTo, string[]? Pool,
        /// <summary>Source-system owner id → the Vrodux user who should own their leads.</summary>
        Dictionary<string, ExternalOwnerEntry>? ExternalMap = null,
        /// <summary>Portal listing reference → its agent (learned) or a user an admin pinned to it.</summary>
        Dictionary<string, ListingMapEntry>? ListingMap = null);

    private sealed record ListingMapEntry(
        string? AgentKey, string? AgentName, string? UserId, string? UserName, string? TeamId, bool Learned,
        /// <summary>The agent's number as the portal gave it, so a later push can be matched on phone
        /// when the portal knows no email for them. Optional: entries written before this existed
        /// simply have none.</summary>
        string? AgentPhone = null);

    private sealed record ExternalOwnerEntry(string? UserId, string? UserName, string? TeamId);
}
