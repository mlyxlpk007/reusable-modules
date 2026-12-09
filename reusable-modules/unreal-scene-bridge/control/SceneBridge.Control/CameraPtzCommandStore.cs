// Extracted from src/SportsTwin.Modules.Cameras/CameraPtzCommandStore.cs; see ../source-provenance.json.
namespace UnrealSceneBridge.Control;

public sealed record CameraPtzCommandRequest(
    double PanDeltaDegrees = 0,
    double TiltDeltaDegrees = 0,
    double ZoomDeltaMm = 0,
    bool Reset = false);

public sealed record CameraPtzCommand(
    long Revision,
    string CameraId,
    double PanDeltaDegrees,
    double TiltDeltaDegrees,
    double ZoomDeltaMm,
    bool Reset,
    long CreatedUtcMs);

public sealed class CameraPtzCommandStore
{
    private const int MaximumRetainedCommands = 512;
    private readonly object gate = new();
    private readonly List<CameraPtzCommand> commands = [];
    private long nextRevision;
    public string Epoch { get; } = Guid.NewGuid().ToString("N");

    public CameraPtzCommand Submit(string cameraId, CameraPtzCommandRequest request)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(cameraId);
        ArgumentNullException.ThrowIfNull(request);
        if (!double.IsFinite(request.PanDeltaDegrees) ||
            !double.IsFinite(request.TiltDeltaDegrees) ||
            !double.IsFinite(request.ZoomDeltaMm))
        {
            throw new ArgumentException("PTZ deltas must be finite numbers.");
        }

        lock (gate)
        {
            var command = new CameraPtzCommand(
                ++nextRevision,
                cameraId,
                Math.Clamp(request.PanDeltaDegrees, -15, 15),
                Math.Clamp(request.TiltDeltaDegrees, -15, 15),
                Math.Clamp(request.ZoomDeltaMm, -25, 25),
                request.Reset,
                DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());

            commands.Add(command);
            if (commands.Count > MaximumRetainedCommands)
                commands.RemoveRange(0, commands.Count - MaximumRetainedCommands);
            return command;
        }
    }

    public IReadOnlyList<CameraPtzCommand> ReadAfter(long revision)
    {
        lock (gate)
            return commands.Where(command => command.Revision > revision).ToArray();
    }
}
