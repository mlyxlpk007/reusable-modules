// Extracted from src/SportsTwin.Modules.Media/DirectorService.cs; see ../source-provenance.json.
using Microsoft.Extensions.Logging;

namespace UnrealSceneBridge.Control;

public sealed class DirectorService
{
    private readonly VideoMatrix matrix;
    private readonly ILogger<DirectorService> logger;
    private readonly SemaphoreSlim operationGate = new(1, 1);
    private readonly object stateGate = new();
    private string? currentProgramSourceId;
    private readonly SceneBridgeOptions options;
    private string? currentPreviewSourceId;
    private string transitionKind = "cut";
    private long transitionDurationMs;
    private long revision = 1;
    private long updatedUtcMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

    public DirectorService(VideoMatrix matrix, ILogger<DirectorService> logger, SceneBridgeOptions options)
    {
        this.matrix = matrix;
        this.logger = logger;
        this.options = options;
        currentProgramSourceId = options.InitialProgramSourceId;
        currentPreviewSourceId = options.InitialPreviewSourceId;
    }

    public DirectorState Snapshot()
    {
        lock (stateGate)
        {
            return new DirectorState(
                currentProgramSourceId,
                currentPreviewSourceId,
                transitionKind,
                transitionDurationMs,
                revision,
                updatedUtcMs);
        }
    }

    public async Task SetPreviewAsync(string sourceId, CancellationToken cancellationToken)
    {
        await operationGate.WaitAsync(cancellationToken);
        try
        {
            await ReplaceRouteAsync(sourceId, options.PreviewDestinationId, cancellationToken);
            lock (stateGate)
            {
                currentPreviewSourceId = sourceId;
                transitionKind = "preview";
                transitionDurationMs = 0;
                revision++;
                updatedUtcMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            }
            logger.LogInformation("SPORTSTWIN_DIRECTOR_PREVIEW source={Source}", sourceId);
        }
        finally
        {
            operationGate.Release();
        }
    }

    public async Task CutToProgramAsync(string sourceId, CancellationToken cancellationToken)
    {
        await SwitchProgramAsync(sourceId, "cut", 0, cancellationToken);
    }

    public async Task AutoTransitionAsync(string sourceId, long durationMs, CancellationToken cancellationToken)
    {
        var safeDurationMs = Math.Clamp(durationMs, 0, 2_000);
        await operationGate.WaitAsync(cancellationToken);
        try
        {
            await ReplaceRouteAsync(sourceId, options.PreviewDestinationId, cancellationToken);
            lock (stateGate)
            {
                currentPreviewSourceId = sourceId;
                transitionKind = "auto";
                transitionDurationMs = safeDurationMs;
                revision++;
                updatedUtcMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            }

            await Task.Delay(TimeSpan.FromMilliseconds(safeDurationMs), cancellationToken);
            await SwitchProgramCoreAsync(sourceId, "auto", safeDurationMs, cancellationToken);
        }
        finally
        {
            operationGate.Release();
        }
    }

    private async Task SwitchProgramAsync(
        string sourceId,
        string kind,
        long durationMs,
        CancellationToken cancellationToken)
    {
        await operationGate.WaitAsync(cancellationToken);
        try
        {
            await SwitchProgramCoreAsync(sourceId, kind, durationMs, cancellationToken);
        }
        finally
        {
            operationGate.Release();
        }
    }

    private async Task SwitchProgramCoreAsync(
        string sourceId,
        string kind,
        long durationMs,
        CancellationToken cancellationToken)
    {
        string? previous;
        lock (stateGate)
        {
            previous = currentProgramSourceId;
        }

        await matrix.ReplaceRoutesAsync(new Dictionary<string, string?>
        {
            [options.ProgramDestinationId] = sourceId,
            [options.PreviewDestinationId] = previous == sourceId ? null : previous
        }, cancellationToken);

        lock (stateGate)
        {
            currentProgramSourceId = sourceId;
            currentPreviewSourceId = previous == sourceId ? null : previous;
            transitionKind = kind;
            transitionDurationMs = durationMs;
            revision++;
            updatedUtcMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        }
        logger.LogInformation(
            "SPORTSTWIN_DIRECTOR_SWITCH kind={Kind} from={Previous} to={Source} durationMs={Duration}",
            kind,
            previous,
            sourceId,
            durationMs);
    }

    private async Task ReplaceRouteAsync(
        string sourceId,
        string destinationId,
        CancellationToken cancellationToken)
    {
        await matrix.ReplaceRoutesAsync(new Dictionary<string, string?>
        {
            [destinationId] = sourceId
        }, cancellationToken);
    }
}

public sealed record DirectorState(
    string? CurrentProgram,
    string? CurrentPreview,
    string TransitionKind,
    long TransitionDurationMs,
    long Revision,
    long UpdatedUtcMs);
