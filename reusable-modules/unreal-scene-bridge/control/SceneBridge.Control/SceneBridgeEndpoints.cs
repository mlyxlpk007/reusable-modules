// Endpoint bodies adapted from SportsTwin.Host/Program.cs and DirectorEndpoints.cs.
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;

namespace UnrealSceneBridge.Control;

public sealed record DirectorTransitionRequest(string? SourceId,
    [property: JsonNumberHandling(JsonNumberHandling.Strict)] long DurationMs = 1000);

public static class SceneBridgeEndpoints
{
    public static IServiceCollection AddSceneBridge(this IServiceCollection services, Action<SceneBridgeOptions> configure)
    {
        var options = new SceneBridgeOptions();
        configure(options);
        options.Validate();
        services.AddSingleton(options);
        services.ConfigureHttpJsonOptions(json => json.SerializerOptions.Converters.Add(new JsonStringEnumConverter()));
        services.TryAddSingleton<IMediaStore, InMemoryMediaStore>();
        services.TryAddSingleton<ICameraStore, InMemoryCameraStore>();
        services.AddSingleton<VideoMatrix>();
        services.AddSingleton<DirectorService>();
        services.AddSingleton<CameraPtzCommandStore>();
        services.AddSingleton<CameraFrameStore>();
        services.AddSingleton<LedFrameStore>();
        services.AddSingleton<ProgramLedRouteState>();
        return services;
    }

    public static RouteGroupBuilder MapSceneBridge(this IEndpointRouteBuilder endpoints)
    {
        var api = endpoints.MapGroup("/api/v1");
        api.MapGet("/media/director", (DirectorService director) => Results.Ok(director.Snapshot()));
        foreach (var kind in new[] { "preview", "cut", "auto" })
        {
            api.MapPost($"/media/director/{kind}", async (DirectorTransitionRequest request, DirectorService director,
                VideoMatrix matrix, CancellationToken token) =>
            {
                if (string.IsNullOrWhiteSpace(request.SourceId)) return Results.BadRequest(new { error = "sourceId required" });
                if (kind == "auto" && (request.DurationMs < 0 || request.DurationMs > 2000))
                    return Results.BadRequest(new { error = "durationMs must be an integer between 0 and 2000" });
                var source = request.SourceId.Trim();
                if (!(await matrix.GetSourcesAsync(token)).Any(s => s.SourceId == source))
                    return Results.BadRequest(new { error = "sourceId does not exist" });
                if (kind == "preview") await director.SetPreviewAsync(source, token);
                else if (kind == "cut") await director.CutToProgramAsync(source, token);
                else await director.AutoTransitionAsync(source, request.DurationMs, token);
                return Results.Ok(new { status = kind, sourceId = source });
            });
        }
        api.MapGet("/media/director/program-led", (ProgramLedRouteState route, HttpContext context) =>
        {
            context.Response.Headers.CacheControl = "no-store";
            return Results.Ok(route.Snapshot());
        });
        api.MapPut("/media/director/program-led", (ProgramLedRouteRequest request, ProgramLedRouteState route) =>
            request.Enabled is bool enabled ? Results.Ok(route.SetEnabled(enabled)) : Results.BadRequest(new { error = "enabled required" }));
        api.MapGet("/media/sources", async (VideoMatrix matrix, CancellationToken token) => Results.Ok(await matrix.GetSourcesAsync(token)));
        api.MapGet("/media/sources/{sourceId}", async (string sourceId, IMediaStore store, CancellationToken token) =>
            await store.GetSourceAsync(sourceId, token) is { } source ? Results.Ok(source) : Results.NotFound());
        api.MapGet("/media/destinations", async (VideoMatrix matrix, CancellationToken token) => Results.Ok(await matrix.GetDestinationsAsync(token)));
        api.MapGet("/media/routes", async (VideoMatrix matrix, CancellationToken token) => Results.Ok(await matrix.GetRoutesAsync(token)));

        api.MapGet("/cameras", async (ICameraStore store, CancellationToken token) => Results.Ok(await store.ListCamerasAsync(token)));
        api.MapGet("/cameras/status", async (ICameraStore store, CancellationToken token) => Results.Ok(await store.ListCameraStatusesAsync(token)));
        api.MapPost("/cameras", async (CameraDefinition camera, ICameraStore cameras, IMediaStore media, CancellationToken token) =>
        {
            if (string.IsNullOrWhiteSpace(camera.CameraId) || camera.SourceId != camera.CameraId)
                return Results.BadRequest(new { error = "cameraId must be non-empty and match sourceId" });
            await cameras.RegisterCameraAsync(camera, token);
            await cameras.UpdateCameraStatusAsync(new() { CameraId = camera.CameraId }, token);
            await media.RegisterSourceAsync(new() { SourceId = camera.SourceId, Name = camera.Name, SourceType = MediaSourceType.Ue5 }, token);
            return Results.Ok(new { camera.CameraId, status = "registered" });
        });
        api.MapPost("/cameras/status", async (CameraStatus status, ICameraStore cameras, CancellationToken token) =>
        {
            if (string.IsNullOrWhiteSpace(status.CameraId) || await cameras.GetCameraAsync(status.CameraId, token) is null)
                return Results.BadRequest(new { error = "Unknown camera" });
            await cameras.UpdateCameraStatusAsync(status, token);
            return Results.Ok(new { status.CameraId, status = "updated" });
        });
        api.MapGet("/cameras/ptz/commands", (long? afterRevision, string? epoch, CameraPtzCommandStore ptz, HttpContext context) =>
        {
            context.Response.Headers.CacheControl = "no-store";
            context.Response.Headers["X-Command-Epoch"] = ptz.Epoch;
            var after = epoch is not null && epoch != ptz.Epoch ? 0 : Math.Max(0, afterRevision ?? 0);
            return Results.Ok(ptz.ReadAfter(after));
        });
        api.MapPost("/cameras/{cameraId}/ptz", async (string cameraId, CameraPtzCommandRequest request,
            CameraPtzCommandStore ptz, ICameraStore cameras, CancellationToken token) =>
        {
            if (await cameras.GetCameraAsync(cameraId, token) is null) return Results.NotFound(new { error = "Unknown camera" });
            try { return Results.Ok(ptz.Submit(cameraId, request)); }
            catch (ArgumentException error) { return Results.BadRequest(new { error = error.Message }); }
        });
        api.MapPost("/cameras/{cameraId}/frame", async (string cameraId, HttpContext context, CameraFrameStore frames) =>
        {
            var type = context.Request.ContentType?.Split(';', 2)[0].Trim().ToLowerInvariant();
            if (type is not ("image/jpeg" or "image/png")) return Results.BadRequest(new { error = "Only JPEG/PNG camera frames are supported" });
            var bytes = await ReadBounded(context, CameraFrameStore.MaximumFrameBytes);
            if (bytes is null) return Results.StatusCode(StatusCodes.Status413PayloadTooLarge);
            if (bytes.Length == 0) return Results.BadRequest(new { error = "Empty frame" });
            var frame = frames.Put(cameraId, bytes, type);
            return Results.Ok(new { frame.CameraId, frame.Revision, frame.CapturedUtcMs });
        });
        api.MapGet("/cameras/{cameraId}/frame", (string cameraId, HttpContext context, CameraFrameStore frames) =>
        {
            if (!frames.TryGet(cameraId, out var frame) || frame is null) return Results.NotFound(new { error = "No camera frame" });
            context.Response.Headers.CacheControl = "no-store, no-cache, must-revalidate";
            context.Response.Headers.ETag = $"\"camera-frame-{frame.Revision}\"";
            context.Response.Headers["X-Camera-Id"] = frame.CameraId;
            context.Response.Headers["X-Frame-Revision"] = frame.Revision.ToString();
            context.Response.Headers["X-Captured-Utc-Ms"] = frame.CapturedUtcMs.ToString();
            return Results.File(frame.Payload, frame.ContentType);
        });
        api.MapGet("/led", (LedFrameStore store) => Results.Ok(store.Status()));
        api.MapGet("/led/definitions", (LedFrameStore store) => Results.Ok(store.Definitions));
        api.MapPost("/led/{displayId}/frame", async (string displayId, bool? manual, HttpContext context,
            LedFrameStore frames, ProgramLedRouteState route, SceneBridgeOptions options) =>
        {
            if (frames.FindDefinition(displayId) is null) return Results.NotFound(new { error = "Unknown display" });
            if (!int.TryParse(context.Request.Headers["X-Canvas-Width"], out var width)
                || !int.TryParse(context.Request.Headers["X-Canvas-Height"], out var height)
                || width <= 0 || height <= 0 || (long)width * height > options.MaximumFramePixels)
                return Results.BadRequest(new { error = "Invalid X-Canvas-Width/Height" });
            var expected = (long)width * height * 4;
            var bytes = await ReadBounded(context, expected);
            if (bytes is null) return Results.StatusCode(StatusCodes.Status413PayloadTooLarge);
            if (bytes.LongLength != expected) return Results.BadRequest(new { error = "RGBA8 frame size mismatch", expectedBytes = expected, receivedBytes = bytes.LongLength });
            var revision = route.PublishFrame(frames, displayId, bytes, width, height, manual == true);
            return Results.Ok(new { displayId, revision, width, height, receivedBytes = bytes.Length });
        });
        api.MapGet("/led/{displayId}/frame", (string displayId, HttpContext context, LedFrameStore store) =>
        {
            if (store.FindDefinition(displayId) is null) return Results.NotFound(new { error = "Unknown display" });
            store.MarkConsumerHeartbeat(displayId);
            context.Response.Headers.CacheControl = "no-store";
            context.Response.Headers["X-Frame-Epoch"] = store.Epoch;
            var (frame, revision, width, height, metadata) = store.SnapshotWithMetadata(displayId);
            if (revision == 0 || frame.Length == 0) return Results.NotFound(new { error = "No frame published" });
            if (context.Request.Headers["X-Known-Epoch"] == store.Epoch && long.TryParse(context.Request.Headers["X-Known-Revision"], out var known) && known == revision)
                return Results.StatusCode(StatusCodes.Status304NotModified);
            context.Response.Headers["X-Frame-Revision"] = revision.ToString();
            context.Response.Headers["X-Frame-Width"] = width.ToString();
            context.Response.Headers["X-Frame-Height"] = height.ToString();
            if (metadata is not null)
            {
                context.Response.Headers["X-Playback-Id"] = metadata.PlaybackId;
                context.Response.Headers["X-Playback-Event-Type"] = metadata.EventType;
                context.Response.Headers["X-Playback-Program-Id"] = metadata.ProgramId;
                context.Response.Headers["X-Playback-Triggered-Utc-Ms"] = metadata.TriggeredUtcMs.ToString();
                context.Response.Headers["X-Playback-Display-At-Utc-Ms"] = metadata.DisplayAtUtcMs.ToString();
                context.Response.Headers["X-Playback-Duration-Ms"] = metadata.DurationMs.ToString();
            }
            return Results.File(frame, "application/octet-stream");
        });
        return api;
    }
    private static async Task<byte[]?> ReadBounded(HttpContext context, long maximum)
    {
        if (context.Request.ContentLength > maximum) return null;
        using var output = new MemoryStream();
        var block = new byte[64 * 1024];
        while (true)
        {
            var read = await context.Request.Body.ReadAsync(block, context.RequestAborted);
            if (read == 0) return output.ToArray();
            if (output.Length + read > maximum) return null;
            await output.WriteAsync(block.AsMemory(0, read), context.RequestAborted);
        }
    }
}
