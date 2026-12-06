using System.Net.Sockets;

namespace Softaxis.BuildingBlocks.Infrastructure.Net;

/// <summary>
/// Retries a request that never reached the server: DNS lookup failed ("Resource temporarily
/// unavailable" = EAI_AGAIN), connection refused/reset, network unreachable. These are blips in
/// the host's network, not answers from the provider, and they routinely clear within seconds.
/// Without this, one failed lookup fails the whole poll and raises a "not receiving leads" alert.
/// </summary>
/// <remarks>
/// Only connection-level failures are retried, never an HTTP response (a 4xx/5xx reached the
/// provider and is theirs to report). Safe for GET and POST alike because no request bytes were
/// delivered. Timeouts are not retried — the request may have been received.
/// </remarks>
public sealed class TransientNetworkRetryHandler : DelegatingHandler
{
    private static readonly TimeSpan[] Delays =
        [TimeSpan.FromSeconds(1), TimeSpan.FromSeconds(3), TimeSpan.FromSeconds(8)];

    protected override async Task<HttpResponseMessage> SendAsync(
        HttpRequestMessage request, CancellationToken ct)
    {
        for (var attempt = 0; ; attempt++)
        {
            try
            {
                return await base.SendAsync(request, ct);
            }
            catch (HttpRequestException ex) when (attempt < Delays.Length && IsConnectionFailure(ex)
                                                  && !ct.IsCancellationRequested)
            {
                await Task.Delay(Delays[attempt], ct);
            }
        }
    }

    /// <summary>True when the request failed before any byte reached the server.</summary>
    public static bool IsConnectionFailure(Exception? ex)
    {
        for (var e = ex; e is not null; e = e.InnerException)
        {
            if (e is SocketException s)
                return s.SocketErrorCode is SocketError.TryAgain or SocketError.HostNotFound
                    or SocketError.NoData or SocketError.ConnectionRefused or SocketError.ConnectionReset
                    or SocketError.NetworkUnreachable or SocketError.HostUnreachable
                    or SocketError.NetworkDown or SocketError.TimedOut;
            if (e is HttpRequestException { HttpRequestError: HttpRequestError.NameResolutionError
                                            or HttpRequestError.ConnectionError })
                return true;
        }
        return false;
    }
}
