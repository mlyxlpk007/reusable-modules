// Extracted from src/SportsTwin.Modules.Displays/LedFrameStore.cs; see ../source-provenance.json.

namespace UnrealSceneBridge.Control;

public sealed record LedDisplayDefinition(
    string Id,
    string Name,
    int Width,
    int Height,
    string Description);

public sealed record LedFrameMetadata(
    string PlaybackId,
    string EventType,
    string ProgramId,
    long TriggeredUtcMs,
    long DisplayAtUtcMs,
    long DurationMs);

public sealed record LedFrameWrite(
    string DisplayId,
    byte[] Frame,
    int Width,
    int Height,
    LedFrameMetadata? Metadata = null);

public sealed record LedFrameWriteResult(
    string DisplayId,
    long Revision,
    int Width,
    int Height,
    LedFrameMetadata? Metadata = null);

/// <summary>
/// LED 帧存储：仅用于静态帧、低帧率调试和自动化测试。
/// 生产连续视频通过 Media Fabric 路由，禁止高频 RGBA 帧走 HTTP。
/// </summary>
public sealed class LedFrameStore
{
    public IReadOnlyList<LedDisplayDefinition> Definitions { get; }
    private readonly int maximumFramePixels;
    public LedFrameStore(SceneBridgeOptions options)
    {
        Definitions = options.Displays.ToArray();
        maximumFramePixels = options.MaximumFramePixels;
    }

    private sealed class FrameEntry
    {
        public byte[] Frame { get; set; } = [];
        public long Revision { get; set; }
        public int Width { get; set; }
        public int Height { get; set; }
        public LedFrameMetadata? Metadata { get; set; }
    }

    private readonly object gate = new();
    // Frame revisions restart with this in-memory store. The epoch lets UE
    // distinguish a new host process from an old revision with the same id.
    public string Epoch { get; } = Guid.NewGuid().ToString("N");
    private readonly Dictionary<string, FrameEntry> frames = new(StringComparer.OrdinalIgnoreCase);
    private readonly Dictionary<string, long> consumerHeartbeats = new(StringComparer.OrdinalIgnoreCase);

    public string CanonicalizeDisplayId(string displayId) =>
        Definitions.FirstOrDefault(d => string.Equals(d.Id, displayId, StringComparison.OrdinalIgnoreCase))?.Id ?? displayId;

    public LedDisplayDefinition? FindDefinition(string displayId)
    {
        var canonicalDisplayId = CanonicalizeDisplayId(displayId);
        return Definitions.FirstOrDefault(item =>
            string.Equals(item.Id, canonicalDisplayId, StringComparison.OrdinalIgnoreCase));
    }

    public void MarkConsumerHeartbeat(string displayId)
    {
        var canonicalDisplayId = CanonicalizeDisplayId(displayId);
        lock (gate)
        {
            consumerHeartbeats[canonicalDisplayId] = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        }
    }

    public bool IsConsumerOnline(string displayId, long nowUtcMs, long timeoutMs = 3_000)
    {
        var canonicalDisplayId = CanonicalizeDisplayId(displayId);
        lock (gate)
        {
            return consumerHeartbeats.TryGetValue(canonicalDisplayId, out var lastHeartbeatUtcMs) &&
                nowUtcMs >= lastHeartbeatUtcMs &&
                nowUtcMs - lastHeartbeatUtcMs <= timeoutMs;
        }
    }

    public long Store(
        string displayId,
        byte[] frame,
        int width,
        int height,
        LedFrameMetadata? metadata = null)
    {
        var canonicalDisplayId = CanonicalizeDisplayId(displayId);
        lock (gate)
        {
            return StoreLocked(canonicalDisplayId, frame, width, height, metadata);
        }
    }

    // Replace an existing frame only if no other publisher changed it while
    // a new frame was being rendered.
    public bool StoreIfRevision(string displayId, long expectedRevision, byte[] frame, int width, int height, LedFrameMetadata? metadata = null)
    {
        var canonicalDisplayId = CanonicalizeDisplayId(displayId);
        lock (gate)
        {
            if (!frames.TryGetValue(canonicalDisplayId, out var entry) || entry.Revision != expectedRevision) return false;
            StoreLocked(canonicalDisplayId, frame, width, height, metadata);
            return true;
        }
    }

    public IReadOnlyList<LedFrameWriteResult> StoreBatch(IEnumerable<LedFrameWrite> writes)
    {
        lock (gate)
        {
            return writes.Select(write =>
            {
                var displayId = CanonicalizeDisplayId(write.DisplayId);
                var revision = StoreLocked(displayId, write.Frame, write.Width, write.Height, write.Metadata);
                return new LedFrameWriteResult(displayId, revision, write.Width, write.Height, write.Metadata);
            }).ToArray();
        }
    }

    private long StoreLocked(
        string displayId,
        byte[] frame,
        int width,
        int height,
        LedFrameMetadata? metadata)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(displayId);
        ArgumentNullException.ThrowIfNull(frame);
        if (FindDefinition(displayId) is null) throw new ArgumentException("Unknown display.", nameof(displayId));
        var pixels = (long)width * height;
        if (width <= 0 || height <= 0 || pixels > maximumFramePixels || frame.LongLength != pixels * 4)
            throw new ArgumentException("Frame must be RGBA8 matching valid width and height.");
        if (!frames.TryGetValue(displayId, out var entry))
        {
            entry = new FrameEntry();
            frames.Add(displayId, entry);
        }

        entry.Frame = frame.ToArray();
        entry.Width = width;
        entry.Height = height;
        entry.Metadata = metadata;
        entry.Revision++;
        return entry.Revision;
    }

    public void Broadcast(byte[] frame, int width, int height)
    {
        foreach (var definition in Definitions)
        {
            Store(definition.Id, frame, width, height);
        }
    }

    public (byte[] Frame, long Revision, int Width, int Height) Snapshot(string displayId)
    {
        var canonicalDisplayId = CanonicalizeDisplayId(displayId);
        lock (gate)
        {
            if (frames.TryGetValue(canonicalDisplayId, out var entry))
            {
                return (entry.Frame, entry.Revision, entry.Width, entry.Height);
            }
            return ([], 0, 0, 0);
        }
    }

    public (byte[] Frame, long Revision, int Width, int Height, LedFrameMetadata? Metadata) SnapshotWithMetadata(
        string displayId)
    {
        var canonicalDisplayId = CanonicalizeDisplayId(displayId);
        lock (gate)
        {
            if (frames.TryGetValue(canonicalDisplayId, out var entry))
            {
                return (entry.Frame, entry.Revision, entry.Width, entry.Height, entry.Metadata);
            }
            return ([], 0, 0, 0, null);
        }
    }

    public IReadOnlyList<object> Status()
    {
        lock (gate)
        {
            return Definitions.Select(definition =>
            {
                frames.TryGetValue(definition.Id, out var entry);
                return (object)new
                {
                    definition.Id,
                    definition.Name,
                    definition.Width,
                    definition.Height,
                    definition.Description,
                    consumerOnline = consumerHeartbeats.TryGetValue(definition.Id, out var heartbeat)
                        && DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() - heartbeat is >= 0 and <= 3000,
                    revision = entry?.Revision ?? 0,
                    lastFrameWidth = entry?.Width ?? 0,
                    lastFrameHeight = entry?.Height ?? 0,
                    playbackId = entry?.Metadata?.PlaybackId ?? "",
                    eventType = entry?.Metadata?.EventType ?? "",
                    programId = entry?.Metadata?.ProgramId ?? "",
                    triggeredUtcMs = entry?.Metadata?.TriggeredUtcMs ?? 0,
                    displayAtUtcMs = entry?.Metadata?.DisplayAtUtcMs ?? 0,
                    durationMs = entry?.Metadata?.DurationMs ?? 0
                };
            }).ToArray();
        }
    }
}
