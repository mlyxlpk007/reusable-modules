namespace UnrealSceneBridge.Control;

public sealed class SceneBridgeOptions
{
    public string InitialProgramSourceId { get; set; } = "cam-ue-main";
    public string InitialPreviewSourceId { get; set; } = "cam-ue-wide";
    public string ProgramDestinationId { get; set; } = "dest-program";
    public string PreviewDestinationId { get; set; } = "dest-preview";
    public string ProgramLedDisplayId { get; set; } = "scoreboard-ad";
    public int MaximumFramePixels { get; set; } = 8 * 1024 * 1024;
    public List<LedDisplayDefinition> Displays { get; } = [];
    public List<CameraDefinition> Cameras { get; } = [];

    internal void Validate()
    {
        if (MaximumFramePixels < 1 || MaximumFramePixels > 16 * 1024 * 1024)
            throw new ArgumentOutOfRangeException(nameof(MaximumFramePixels));
        if (string.IsNullOrWhiteSpace(ProgramDestinationId) || string.IsNullOrWhiteSpace(PreviewDestinationId)
            || ProgramDestinationId == PreviewDestinationId)
            throw new ArgumentException("Program and Preview require distinct destination ids.");
        if (Displays.Count == 0 || Displays.Any(d => string.IsNullOrWhiteSpace(d.Id) || d.Width <= 0 || d.Height <= 0
            || (long)d.Width * d.Height > MaximumFramePixels)
            || Displays.Select(d => d.Id).Distinct(StringComparer.OrdinalIgnoreCase).Count() != Displays.Count)
            throw new ArgumentException("Configure unique display ids with valid dimensions.");
        if (!Displays.Any(d => d.Id == ProgramLedDisplayId))
            throw new ArgumentException("ProgramLedDisplayId must identify a configured display.");
        if (Cameras.Any(c => string.IsNullOrWhiteSpace(c.CameraId) || c.CameraId != c.SourceId)
            || Cameras.Select(c => c.CameraId).Distinct(StringComparer.Ordinal).Count() != Cameras.Count)
            throw new ArgumentException("Camera ids must be unique and equal their source ids for the UE adapter.");
    }
}
