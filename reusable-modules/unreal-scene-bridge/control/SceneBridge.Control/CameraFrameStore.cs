// Extracted from src/SportsTwin.Modules.Cameras/CameraFrameStore.cs; see ../source-provenance.json.
using System.Collections.Concurrent;

namespace UnrealSceneBridge.Control;

public sealed record CameraFrameSnapshot(
    string CameraId,
    byte[] Payload,
    string ContentType,
    long Revision,
    long CapturedUtcMs);

public sealed class CameraFrameStore
{
    public const int MaximumFrameBytes = 4 * 1024 * 1024;

    private readonly ConcurrentDictionary<string, CameraFrameSnapshot> frames =
        new(StringComparer.OrdinalIgnoreCase);
    private long nextRevision;
    private readonly object gate = new();

    public CameraFrameSnapshot Put(string cameraId, byte[] payload, string contentType)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(cameraId);
        ArgumentNullException.ThrowIfNull(payload);
        if (payload.Length == 0 || payload.Length > MaximumFrameBytes)
            throw new ArgumentOutOfRangeException(nameof(payload));

        lock (gate)
        {
        var snapshot = new CameraFrameSnapshot(
            cameraId,
            payload.ToArray(),
            contentType,
            Interlocked.Increment(ref nextRevision),
            DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
        frames[cameraId] = snapshot;
        return snapshot;
        }
    }

    public bool TryGet(string cameraId, out CameraFrameSnapshot? snapshot)
        => frames.TryGetValue(cameraId, out snapshot);
}
