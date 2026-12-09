// Extracted from src/SportsTwin.Modules.Media/VideoMatrix.cs; see ../source-provenance.json.
using Microsoft.Extensions.Logging;

namespace UnrealSceneBridge.Control;

public sealed class VideoMatrix
{
    private readonly IMediaStore store;
    private readonly ILogger<VideoMatrix> logger;

    public VideoMatrix(IMediaStore store, ILogger<VideoMatrix> logger)
    {
        this.store = store;
        this.logger = logger;
    }

    public async Task<CrosspointRoute> RouteAsync(
        string sourceId, string destinationId, CancellationToken cancellationToken)
    {
        var routeId = Guid.NewGuid().ToString();
        var route = new CrosspointRoute
        {
            RouteId = routeId,
            SourceId = sourceId,
            DestinationId = destinationId,
            Status = RouteStatus.Active,
            EffectiveUtcMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
            Revision = 1,
            SchemaVersion = 1
        };

        await store.SaveRouteAsync(route, cancellationToken);
        logger.LogInformation("SPORTSTWIN_MATRIX_ROUTE route={RouteId} {Source} -> {Dest}", routeId, sourceId, destinationId);
        return route;
    }

    public Task ReplaceRoutesAsync(IReadOnlyDictionary<string, string?> destinations, CancellationToken cancellationToken)
        => store.ReplaceRoutesAsync(destinations, cancellationToken);

    public async Task UnrouteAsync(string routeId, CancellationToken cancellationToken)
    {
        await store.UpdateRouteStatusAsync(routeId, RouteStatus.Inactive, cancellationToken);
        logger.LogInformation("SPORTSTWIN_MATRIX_UNROUTE route={RouteId}", routeId);
    }

    public async Task<IReadOnlyList<CrosspointRoute>> GetRoutesAsync(CancellationToken cancellationToken)
        => await store.ListRoutesAsync(cancellationToken);

    public async Task<IReadOnlyList<MediaSource>> GetSourcesAsync(CancellationToken cancellationToken)
        => await store.ListSourcesAsync(cancellationToken);

    public async Task<IReadOnlyList<MediaDestination>> GetDestinationsAsync(CancellationToken cancellationToken)
        => await store.ListDestinationsAsync(cancellationToken);
}