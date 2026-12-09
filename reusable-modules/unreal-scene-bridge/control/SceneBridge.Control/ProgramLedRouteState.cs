// Based on SportsTwin.Host/ProgramLedRouteState.cs; configurable target and takeover.
namespace UnrealSceneBridge.Control;

public sealed class ProgramLedRouteState(SceneBridgeOptions options)
{
    private readonly object gate = new();
    private bool enabled;
    private long revision = 1;
    public string DisplayId => options.ProgramLedDisplayId;
    public ProgramLedRouteSnapshot Snapshot() { lock (gate) return new(enabled, DisplayId, revision); }
    public ProgramLedRouteSnapshot SetEnabled(bool value)
    {
        lock (gate)
        {
            if (enabled != value) { enabled = value; revision++; }
            return new(enabled, DisplayId, revision);
        }
    }
    public long PublishFrame(LedFrameStore frames, string displayId, byte[] bytes, int width, int height,
        bool manualTakeover = false, LedFrameMetadata? metadata = null)
    {
        lock (gate)
        {
            var frameRevision = frames.Store(displayId, bytes, width, height, metadata);
            if (manualTakeover && string.Equals(displayId, DisplayId, StringComparison.OrdinalIgnoreCase) && enabled)
            {
                enabled = false;
                revision++;
            }
            return frameRevision;
        }
    }
}
public sealed record ProgramLedRouteSnapshot(bool Enabled, string DisplayId, long Revision);
public sealed record ProgramLedRouteRequest(bool? Enabled);
