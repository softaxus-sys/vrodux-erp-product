using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Softaxis.BuildingBlocks.Domain.Multitenancy;
using Softaxis.BuildingBlocks.Infrastructure.Persistence;
using Softaxis.CRM.Application.LeadIntake.Abstractions;
using Softaxis.CRM.Application.LeadIntake.Dtos;
using Softaxis.CRM.Domain.Entities.Integrations;
using Softaxis.CRM.Infrastructure.Persistence;

namespace Softaxis.CRM.Infrastructure.Integrations.Services;

/// <summary>
/// Pulls leads on a schedule for every connected integration whose provider supports it
/// (<see cref="IPollSyncLeadProvider"/>).
///
/// <para><b>This is a safety net, not the delivery mechanism.</b> Webhooks are how leads normally
/// arrive — instantly, and without burning API quota. But a webhook delivered while the gateway is
/// restarting is gone: the provider retries for a while and then gives up, and nothing in the
/// system would ever know a lead was missed. Polling closes that hole by periodically asking "what
/// has appeared since we last succeeded?".</para>
///
/// <para>Dedupe is what makes it safe to overlap with the webhook: a lead already ingested comes
/// back as a duplicate and is skipped, so the two paths cannot create the same lead twice.</para>
///
/// <para>3 minutes: none of the poll-sync providers document a per-minute rate limit narrow enough
/// for that to matter (Property Finder's OAuth token endpoint is the only documented figure —
/// 60 req/min — and this cadence stays far under it), and each sweep is a handful of requests per
/// integration, not a bulk export. A real outage still isn't hammered: <see cref="DueForRetry"/>
/// backs a failing integration off up to a day regardless of this base interval.</para>
/// </summary>
public sealed class LeadPollSyncService(
    IServiceScopeFactory scopeFactory,
    ILogger<LeadPollSyncService> logger) : BackgroundService
{
    private static readonly TimeSpan Interval = TimeSpan.FromMinutes(3);

    /// <summary>
    /// Long on purpose. Every MigrateAndSeed runs before the host starts serving, and the deploy's
    /// health window is unforgiving — a poll firing into a half-warmed process would compete with
    /// startup for connections and could delay /health.
    /// </summary>
    private static readonly TimeSpan StartupDelay = TimeSpan.FromMinutes(3);

    /// <summary>
    /// Whether a failing integration has waited long enough to be tried again.
    /// </summary>
    /// <remarks>
    /// <para>Exponential on the consecutive-failure count, from one cycle up to a day: the first
    /// couple of failures retry at the normal rate — which is what makes a transient outage heal
    /// itself within minutes — and only a persistently broken one backs off far enough to stop
    /// costing quota.</para>
    ///
    /// <para>A missing <c>LastFailureAt</c> means retry now. It cannot be used to justify skipping,
    /// or an integration with no recorded failure time would be frozen out permanently — the same
    /// class of trap as the deadlock this method exists to break.</para>
    /// </remarks>
    private static bool DueForRetry(Integration integration)
    {
        if (integration.LastFailureAt is not { } lastFailure) return true;

        // Clamped before shifting: RetryCount climbs without bound while an integration is down,
        // and 1 << 40 is undefined-shift territory, not a long wait. The clamp's upper bound
        // (9) is tied to Interval — it is exactly the step count that lets a 3-minute base still
        // reach the 24h ceiling below (3min * 2^9 ≈ 25.6h) rather than plateauing at ~3.2h and
        // hammering a permanently broken key ten times as often as the old 30-minute base did.
        var steps  = Math.Clamp(integration.RetryCount - 1, 0, 9);
        var delay  = TimeSpan.FromTicks(Interval.Ticks * (1L << steps));
        if (delay > MaxRetryDelay) delay = MaxRetryDelay;

        return DateTime.UtcNow - lastFailure >= delay;
    }

    /// <summary>Ceiling on the backoff. A day means a fixed outage is picked up without anyone asking.</summary>
    private static readonly TimeSpan MaxRetryDelay = TimeSpan.FromHours(24);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try { await Task.Delay(StartupDelay, stoppingToken); } catch (OperationCanceledException) { return; }

        while (!stoppingToken.IsCancellationRequested)
        {
            try { await PollAllAsync(stoppingToken); }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                // Never let one bad integration take the loop down — it would silently stop
                // gap-filling for every tenant.
                logger.LogError(ex, "LeadPollSyncService: cycle failed.");
            }

            try { await Task.Delay(Interval, stoppingToken); } catch (OperationCanceledException) { break; }
        }
    }

    private async Task PollAllAsync(CancellationToken ct)
    {
        using var scope = scopeFactory.CreateScope();
        var db       = scope.ServiceProvider.GetRequiredService<CrmDbContext>();
        var registry = scope.ServiceProvider.GetRequiredService<ILeadProviderRegistry>();
        var intake   = scope.ServiceProvider.GetRequiredService<ILeadIntakeService>();
        var alerts   = scope.ServiceProvider.GetRequiredService<IIntegrationHealthAlerter>();

        // No ambient tenant here, so this sees every tenant's integrations — the tenant is then
        // set per integration before anything is written.
        //
        // Errored integrations are included, NOT skipped. RecordSyncFailure sets Status = Error and
        // RecordSyncSuccess clears it again — but success can only come from a poll, so selecting
        // Connected alone was a deadlock: one transient failure stopped an integration being polled
        // for ever, and the only way back was for someone to reconnect it by hand. A DNS blip took
        // Property Finder offline for six days exactly this way, with nothing to show for it but
        // the leads quietly stopping.
        var integrations = await db.Integrations
            .Include(i => i.FieldMappings)
            .Include(i => i.Resources)
            .Where(i => !i.IsDeleted
                        && (i.Status == IntegrationStatus.Connected || i.Status == IntegrationStatus.Error))
            .ToListAsync(ct);

        foreach (var integration in integrations)
        {
            ct.ThrowIfCancellationRequested();

            // Backoff, so a genuinely dead integration — revoked credentials, a decommissioned
            // account — is retried occasionally rather than every cycle for ever. A healthy one is
            // never delayed: this only applies once it is already failing.
            if (integration.Status == IntegrationStatus.Error && !DueForRetry(integration))
                continue;

            if (registry.Find(integration.ProviderKey) is not IPollSyncLeadProvider provider) continue;

            var tenantId = (Guid?)db.Entry(integration).Property(TenantIsolation.Column).CurrentValue;
            if (tenantId is null)
            {
                logger.LogWarning("LeadPollSyncService: integration {Id} has no tenant; skipped.", integration.Id);
                continue;
            }

            // Captured before the sweep: RecordSyncSuccess/Failure overwrite both, and the
            // difference between them is what decides whether this is a transition worth telling
            // anyone about — as opposed to the 48th consecutive failure of an outage they were
            // already emailed about yesterday.
            var wasFailing      = integration.Status == IntegrationStatus.Error;
            var failuresBefore  = integration.RetryCount;
            var lastSuccessAt   = integration.LastSuccessAt;
            // A network blip shorter than three polls was never announced, so its recovery isn't either.
            var failureWasAnnounced = wasFailing && (failuresBefore >= 3 || !LooksLikeNetworkBlip(integration.LastError));

            IntegrationSyncLog? log = null;
            try
            {
                // Every poll is recorded, including the empty ones. Until now this service wrote
                // NOTHING anywhere — only the webhook processor logged — so Sync History could not
                // answer "is Vrodux actually pulling?", and a poll that had been failing silently
                // for weeks looked identical to one that had nothing to fetch.
                log = new IntegrationSyncLog(integration.Id, trigger: "poll");
                db.Entry(log).Property(TenantIsolation.Column).CurrentValue = tenantId;
                db.IntegrationSyncLogs.Add(log);

                var leads = await provider.FetchAsync(integration, ct);
                if (leads.Count == 0)
                {
                    // Still a success: "nothing new" is the normal answer, and recording it keeps
                    // the next window from re-scanning ground already covered.
                    log.Complete(0, 0, 0, 0, "Nothing new since the last poll.");
                    integration.RecordSyncSuccess();
                    await db.SaveChangesAsync(ct);
                    await AnnounceRecoveryAsync(alerts, integration, tenantId.Value, failureWasAnnounced, lastSuccessAt, ct);
                    continue;
                }

                var created = 0; var duplicates = 0; var failed = 0;
                foreach (var lead in leads)
                {
                    try
                    {
                        var outcome = await intake.IngestAsync(lead, tenantId.Value, integration, ct);
                        switch (outcome.Outcome)
                        {
                            case IntakeOutcome.Created:   created++;    break;
                            // Counted with created: the poll caught a real contact the webhook
                            // missed, which is exactly what this service exists to report.
                            case IntakeOutcome.Updated:   created++;    break;
                            case IntakeOutcome.Duplicate: duplicates++; break;
                            default:                      failed++;     break;
                        }
                    }
                    catch (Exception ex) when (ex is not OperationCanceledException)
                    {
                        failed++;
                        logger.LogWarning(ex, "LeadPollSyncService: a lead from {Provider} could not be ingested.",
                            integration.ProviderKey);
                    }
                }

                log.Complete(leads.Count, created, duplicates, failed);
                integration.RecordSyncSuccess();
                await db.SaveChangesAsync(ct);
                await AnnounceRecoveryAsync(alerts, integration, tenantId.Value, failureWasAnnounced, lastSuccessAt, ct);

                // Only worth a log line when the poll actually caught something the webhook missed.
                if (created > 0)
                    logger.LogInformation(
                        "LeadPollSyncService: {Provider} gap-fill created {Created} lead(s) " +
                        "({Duplicates} already present, {Failed} failed) for tenant {Tenant}.",
                        integration.ProviderKey, created, duplicates, failed, tenantId);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                log?.Fail(ex.Message);
                integration.RecordSyncFailure(ex.Message);
                await db.SaveChangesAsync(ct);
                logger.LogError(ex, "LeadPollSyncService: {Provider} poll failed for tenant {Tenant}.",
                    integration.ProviderKey, tenantId);

                if (ShouldAnnounceFailure(wasFailing, failuresBefore, integration.RetryCount,
                        Softaxis.BuildingBlocks.Infrastructure.Net.TransientNetworkRetryHandler.IsConnectionFailure(ex)))
                    await alerts.AlertFailureAsync(integration, tenantId.Value, ex.Message, ex, ct);
            }
        }
    }

    /// <summary>
    /// Whether this failure is worth an email.
    /// </summary>
    /// <remarks>
    /// <para>Twice, and only twice, per outage: on the <b>first</b> failure — so somebody hears
    /// about it within the half hour rather than when the pipeline looks thin — and again when it
    /// crosses into <see cref="IntegrationHealth.Down"/> at the third, which is the point it stops
    /// looking like a blip.</para>
    ///
    /// <para>Everything in between is silent on purpose. The backoff stretches to a day, so an
    /// outage that lasts a week would otherwise send a mail per cycle, and an alert channel that
    /// repeats itself is one people learn to filter — precisely when it next matters.</para>
    /// </remarks>
    /// <para>A network failure on our side (DNS lookup, connection refused) is announced only once
    /// it has lasted three polls: those clear by themselves within minutes, hit every tenant and
    /// provider at once, and announcing the first one produced a "not receiving leads" /
    /// "receiving again" pair for every blip.</para>
    private static bool ShouldAnnounceFailure(bool wasFailing, int failuresBefore, int failuresNow,
        bool networkBlip = false) =>
        networkBlip
            ? failuresBefore < 3 && failuresNow >= 3
            : !wasFailing || failuresBefore < 3 && failuresNow >= 3;

    /// <summary>
    /// The all-clear, sent only to someone who was told it broke. A "recovered" mail for an outage
    /// nobody heard about reads as noise, or worse, as news that something had been wrong.
    /// </summary>
    /// <summary>Recognises a stored connection-failure message (DNS / refused / unreachable).</summary>
    private static bool LooksLikeNetworkBlip(string? error) =>
        error is not null && (error.Contains("Resource temporarily unavailable", StringComparison.OrdinalIgnoreCase)
            || error.Contains("Name or service not known", StringComparison.OrdinalIgnoreCase)
            || error.Contains("No such host", StringComparison.OrdinalIgnoreCase)
            || error.Contains("Connection refused", StringComparison.OrdinalIgnoreCase)
            || error.Contains("Connection reset", StringComparison.OrdinalIgnoreCase)
            || error.Contains("Network is unreachable", StringComparison.OrdinalIgnoreCase)
            || error.Contains("could not be reached", StringComparison.OrdinalIgnoreCase));

    private async Task AnnounceRecoveryAsync(
        IIntegrationHealthAlerter alerts, Integration integration, Guid tenantId,
        bool wasFailing, DateTime? lastSuccessAt, CancellationToken ct)
    {
        if (!wasFailing) return;

        var outage = lastSuccessAt is { } last ? DateTime.UtcNow - last : (TimeSpan?)null;
        logger.LogInformation(
            "LeadPollSyncService: {Provider} recovered for tenant {Tenant} after {Outage}.",
            integration.ProviderKey, tenantId, outage);
        await alerts.AlertRecoveryAsync(integration, tenantId, outage, ct);
    }
}
