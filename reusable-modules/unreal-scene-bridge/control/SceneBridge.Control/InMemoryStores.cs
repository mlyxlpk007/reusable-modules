namespace UnrealSceneBridge.Control;

public interface IMediaStore
{
    Task ReplaceRoutesAsync(IReadOnlyDictionary<string, string?> destinations, CancellationToken cancellationToken);
    Task RegisterSourceAsync(MediaSource source, CancellationToken cancellationToken);
    Task<MediaSource?> GetSourceAsync(string sourceId, CancellationToken cancellationToken);
    Task<IReadOnlyList<MediaSource>> ListSourcesAsync(CancellationToken cancellationToken);
    Task RegisterDestinationAsync(MediaDestination destination, CancellationToken cancellationToken);
    Task<IReadOnlyList<MediaDestination>> ListDestinationsAsync(CancellationToken cancellationToken);
    Task SaveRouteAsync(CrosspointRoute route, CancellationToken cancellationToken);
    Task<CrosspointRoute?> GetRouteAsync(string routeId, CancellationToken cancellationToken);
    Task<IReadOnlyList<CrosspointRoute>> ListRoutesAsync(CancellationToken cancellationToken);
    Task UpdateRouteStatusAsync(string routeId, RouteStatus status, CancellationToken cancellationToken);
}

/// <summary>Dependency-free sample adapter. Replace this interface for durable routing.</summary>
public sealed class InMemoryMediaStore : IMediaStore
{
    private readonly object gate = new();
    private readonly Dictionary<string, MediaSource> sources = new(StringComparer.Ordinal);
    private readonly Dictionary<string, MediaDestination> destinations = new(StringComparer.Ordinal);
    private readonly Dictionary<string, CrosspointRoute> routes = new(StringComparer.Ordinal);
    public InMemoryMediaStore(SceneBridgeOptions options)
    {
        foreach (var camera in options.Cameras)
            sources.Add(camera.SourceId, new() { SourceId = camera.SourceId, Name = camera.Name });
        destinations.Add(options.ProgramDestinationId, new() { DestinationId = options.ProgramDestinationId, Name = "Program", DestinationType = MediaDestinationType.Program });
        destinations.Add(options.PreviewDestinationId, new() { DestinationId = options.PreviewDestinationId, Name = "Preview", DestinationType = MediaDestinationType.Preview });
    }
    public Task ReplaceRoutesAsync(IReadOnlyDictionary<string, string?> requested, CancellationToken token)
    {
        token.ThrowIfCancellationRequested();
        lock (gate)
        {
            if (requested.Count == 0 || requested.Any(p => !destinations.ContainsKey(p.Key) || p.Value is not null && !sources.ContainsKey(p.Value)))
                throw new InvalidOperationException("Unknown source or destination.");
            foreach (var (destination, source) in requested)
            {
                // Keep only the current route per destination; a durable adapter owns history.
                foreach (var key in routes.Where(p => p.Value.DestinationId == destination).Select(p => p.Key).ToArray()) routes.Remove(key);
                if (source is null) continue;
                var route = new CrosspointRoute { RouteId = Guid.NewGuid().ToString(), SourceId = source, DestinationId = destination,
                    Status = RouteStatus.Active, EffectiveUtcMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(), Revision = 1 };
                routes.Add(route.RouteId, route);
            }
        }
        return Task.CompletedTask;
    }
    public Task RegisterSourceAsync(MediaSource source, CancellationToken token) { token.ThrowIfCancellationRequested(); lock (gate) sources[source.SourceId] = source; return Task.CompletedTask; }
    public Task<MediaSource?> GetSourceAsync(string id, CancellationToken token) { token.ThrowIfCancellationRequested(); lock (gate) return Task.FromResult(sources.GetValueOrDefault(id)); }
    public Task<IReadOnlyList<MediaSource>> ListSourcesAsync(CancellationToken token) { token.ThrowIfCancellationRequested(); lock (gate) return Task.FromResult<IReadOnlyList<MediaSource>>(sources.Values.ToArray()); }
    public Task RegisterDestinationAsync(MediaDestination destination, CancellationToken token) { token.ThrowIfCancellationRequested(); lock (gate) destinations[destination.DestinationId] = destination; return Task.CompletedTask; }
    public Task<IReadOnlyList<MediaDestination>> ListDestinationsAsync(CancellationToken token) { token.ThrowIfCancellationRequested(); lock (gate) return Task.FromResult<IReadOnlyList<MediaDestination>>(destinations.Values.ToArray()); }
    public Task SaveRouteAsync(CrosspointRoute route, CancellationToken token) { token.ThrowIfCancellationRequested(); lock (gate) routes[route.RouteId] = route; return Task.CompletedTask; }
    public Task<CrosspointRoute?> GetRouteAsync(string id, CancellationToken token) { token.ThrowIfCancellationRequested(); lock (gate) return Task.FromResult(routes.GetValueOrDefault(id)); }
    public Task<IReadOnlyList<CrosspointRoute>> ListRoutesAsync(CancellationToken token) { token.ThrowIfCancellationRequested(); lock (gate) return Task.FromResult<IReadOnlyList<CrosspointRoute>>(routes.Values.ToArray()); }
    public Task UpdateRouteStatusAsync(string id, RouteStatus status, CancellationToken token) { token.ThrowIfCancellationRequested(); lock (gate) { if (routes.TryGetValue(id, out var route)) routes[id] = route with { Status = status, Revision = route.Revision + 1 }; } return Task.CompletedTask; }
}

public interface ICameraStore
{
    Task RegisterCameraAsync(CameraDefinition camera, CancellationToken token);
    Task<CameraDefinition?> GetCameraAsync(string cameraId, CancellationToken token);
    Task<IReadOnlyList<CameraDefinition>> ListCamerasAsync(CancellationToken token);
    Task UpdateCameraStatusAsync(CameraStatus status, CancellationToken token);
    Task<IReadOnlyList<CameraStatus>> ListCameraStatusesAsync(CancellationToken token);
}
public sealed class InMemoryCameraStore : ICameraStore
{
    private readonly object gate = new();
    private readonly Dictionary<string, CameraDefinition> cameras;
    private readonly Dictionary<string, CameraStatus> statuses;
    public InMemoryCameraStore(SceneBridgeOptions options)
    {
        cameras = options.Cameras.ToDictionary(c => c.CameraId, c => c, StringComparer.Ordinal);
        statuses = options.Cameras.ToDictionary(c => c.CameraId, c => new CameraStatus { CameraId = c.CameraId }, StringComparer.Ordinal);
    }
    public Task RegisterCameraAsync(CameraDefinition camera, CancellationToken token) { token.ThrowIfCancellationRequested(); lock (gate) cameras[camera.CameraId] = camera; return Task.CompletedTask; }
    public Task<CameraDefinition?> GetCameraAsync(string id, CancellationToken token) { token.ThrowIfCancellationRequested(); lock (gate) return Task.FromResult(cameras.GetValueOrDefault(id)); }
    public Task<IReadOnlyList<CameraDefinition>> ListCamerasAsync(CancellationToken token) { token.ThrowIfCancellationRequested(); lock (gate) return Task.FromResult<IReadOnlyList<CameraDefinition>>(cameras.Values.ToArray()); }
    public Task UpdateCameraStatusAsync(CameraStatus status, CancellationToken token) { token.ThrowIfCancellationRequested(); lock (gate) statuses[status.CameraId] = status; return Task.CompletedTask; }
    public Task<IReadOnlyList<CameraStatus>> ListCameraStatusesAsync(CancellationToken token)
    {
        token.ThrowIfCancellationRequested();
        lock (gate)
        {
            var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            return Task.FromResult<IReadOnlyList<CameraStatus>>(statuses.Values.Select(s => s.LastFrameUtcMs <= 0
                || now - s.LastFrameUtcMs is < 0 or > 5000 ? s with { IsOnline = false, TallyState = TallyState.Off } : s).ToArray());
        }
    }
}
