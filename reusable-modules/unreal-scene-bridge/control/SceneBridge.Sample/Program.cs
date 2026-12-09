using Microsoft.Extensions.FileProviders;
using UnrealSceneBridge.Control;

var builder = WebApplication.CreateBuilder(args);
if (string.IsNullOrWhiteSpace(builder.Configuration["urls"])) builder.WebHost.UseUrls("http://127.0.0.1:10009");
builder.Services.AddSceneBridge(options =>
{
    options.ProgramLedDisplayId = builder.Configuration["program-led-display"] ?? "scoreboard-ad";
    // Scene identities are sample configuration, not library dependencies.
    foreach (var (id, name) in new[] {
        ("cam-ue-main", "Main"), ("cam-ue-wide", "Wide"), ("cam-ue-close", "Close"),
        ("cam-ue-baseline", "Baseline"), ("cam-ue-top", "Overhead"), ("cam-ue-sideline", "Sideline") })
        options.Cameras.Add(new() { CameraId = id, SourceId = id, Name = name });
    options.Displays.AddRange([
        new("cube-led", "Four-face display", 1024, 841, "Four faces share one canvas"),
        new("court-sign", "Perimeter display", 4096, 46, "Horizontal wrap"),
        new("scoreboard-ad", "Program display", 1024, 1024, "Square Program target"),
        new("sign-transparent", "Transparent strip", 672, 94, "RGBA canvas"),
        new("led-upper-ring", "Upper ring", 4096, 140, "Horizontal wrap"),
        new("board-ad-a1", "Transparent 1", 672, 660, "RGBA canvas"),
        new("board-ad-a2", "Transparent 2", 672, 660, "RGBA canvas"),
        new("board-ad-a3", "Transparent 3", 672, 660, "RGBA canvas"),
        new("board-ad-a4", "Transparent 4", 672, 660, "RGBA canvas"),
        new("eave-led", "Ribbon A", 4096, 24, "Horizontal wrap"),
        new("eave-plate", "Ribbon B", 4096, 140, "Horizontal wrap")
    ]);
});
var app = builder.Build();
var webRoot = FindWebRoot(builder.Configuration["web-root"]);
if (webRoot is not null)
{
    var files = new PhysicalFileProvider(webRoot);
    app.Lifetime.ApplicationStopped.Register(files.Dispose);
    app.UseDefaultFiles(new DefaultFilesOptions { FileProvider = files });
    app.UseStaticFiles(new StaticFileOptions { FileProvider = files });
    app.Logger.LogInformation("Web console served from {WebRoot}", webRoot);
}
else app.Logger.LogWarning("No web/index.html found. API remains available; supply --web-root <absolute path> to serve the console.");
app.MapSceneBridge();
app.MapGet("/health", () => new { status = "ready", service = "unreal-scene-bridge" });
// Read-only compatibility for the source plugin. These are deliberately not a game engine.
// Revision zero keeps the plugin's authored visual settings unchanged.
app.MapGet("/api/v1/arena/visual-settings", () => new {
    revision = 0, ledBrightness = 100, lightBrightnessScale = 1.0, courtThemeId = "", courtTextureUrl = ""
});
app.MapGet("/api/v1/arena/display-state", () => new {
    revision = 0, isRunning = false, isShotClockRunning = false, isFinal = false,
    period = 1, gameClockMilliseconds = 0, shotClockMilliseconds = 0, shotClockAvailable = false,
    scoresAvailable = false, isTrackingReplay = false, shotClockReset = 24,
    homeScore = 0, awayScore = 0, timelineTicks = 0, serverTimeUtcMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(), lastEventId = ""
});
await app.RunAsync();

static string? FindWebRoot(string? configured)
{
    if (!string.IsNullOrWhiteSpace(configured))
    {
        var path = Path.GetFullPath(configured);
        if (!File.Exists(Path.Combine(path, "index.html"))) throw new DirectoryNotFoundException("--web-root must contain index.html.");
        return path;
    }
    foreach (var start in new[] { Environment.CurrentDirectory, AppContext.BaseDirectory })
    {
        for (DirectoryInfo? directory = new(start); directory is not null; directory = directory.Parent)
        {
            var path = Path.Combine(directory.FullName, "web");
            if (File.Exists(Path.Combine(path, "index.html"))) return path;
        }
    }
    return null;
}
