using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using UnrealSceneBridge.Control;

var builder = WebApplication.CreateBuilder(args);
builder.WebHost.UseUrls("http://127.0.0.1:0");
builder.Logging.ClearProviders();
builder.Services.AddSceneBridge(options =>
{
    options.MaximumFramePixels = 16;
    options.Displays.Add(new("scoreboard-ad", "Program", 2, 2, "Test"));
    options.Displays.Add(new("ribbon", "Ribbon", 2, 2, "Test"));
    options.Cameras.Add(new() { CameraId = "cam-ue-main", SourceId = "cam-ue-main" });
    options.Cameras.Add(new() { CameraId = "cam-ue-wide", SourceId = "cam-ue-wide" });
});
await using var app = builder.Build();
app.MapSceneBridge();
await app.StartAsync();
using var client = new HttpClient { BaseAddress = new Uri(app.Urls.Single()) };
var assertions = 0;
try
{
    var initial = await Json("/api/v1/media/director");
    Check(initial.GetProperty("currentProgram").GetString() == "cam-ue-main", "Initial Program matches configuration");
    await Expect(await client.PostAsJsonAsync("/api/v1/cameras", new { cameraId = "test-cam", sourceId = "test-cam", cameraType = "Unreal", name = "Dynamic camera" }), HttpStatusCode.OK);
    await Expect(await client.PostAsJsonAsync("/api/v1/cameras", new { cameraId = "bad", sourceId = "other" }), HttpStatusCode.BadRequest);
    await Expect(await client.PostAsJsonAsync("/api/v1/media/director/preview", new { sourceId = "test-cam" }), HttpStatusCode.OK);
    await Expect(await client.PostAsJsonAsync("/api/v1/media/director/cut", new { sourceId = "test-cam" }), HttpStatusCode.OK);
    var cut = await Json("/api/v1/media/director");
    Check(cut.GetProperty("currentProgram").GetString() == "test-cam" && cut.GetProperty("currentPreview").GetString() == "cam-ue-main", "CUT swaps prior Program into Preview");
    await Expect(await client.PostAsJsonAsync("/api/v1/media/director/auto", new { sourceId = "cam-ue-wide", durationMs = 0 }), HttpStatusCode.OK);
    Check((await Json("/api/v1/media/director")).GetProperty("currentProgram").GetString() == "cam-ue-wide", "AUTO completes to target");
    foreach (var duration in new[] { -1, 2001 })
        await Expect(await client.PostAsJsonAsync("/api/v1/media/director/auto", new { sourceId = "cam-ue-main", durationMs = duration }), HttpStatusCode.BadRequest);
    await Expect(await client.PostAsJsonAsync("/api/v1/media/director/auto", new { sourceId = "cam-ue-main", durationMs = 1.5 }), HttpStatusCode.BadRequest);
    await Expect(await client.PostAsJsonAsync("/api/v1/media/director/cut", new { sourceId = "missing" }), HttpStatusCode.BadRequest);
    var routes = await Json("/api/v1/media/routes");
    Check(routes.GetArrayLength() == 2 && routes.EnumerateArray().Any(r => r.GetProperty("destinationId").GetString() == "dest-program" && r.GetProperty("sourceId").GetString() == "cam-ue-wide"), "Routes follow completed director switch");

    await Expect(await client.PutAsJsonAsync("/api/v1/media/director/program-led", new { enabled = true }), HttpStatusCode.OK);
    await Expect(await client.PutAsJsonAsync("/api/v1/media/director/program-led", new { }), HttpStatusCode.BadRequest);
    var pixels = Enumerable.Range(0, 16).Select(i => (byte)i).ToArray();
    await Expect(await Publish("scoreboard-ad", pixels), HttpStatusCode.OK);
    Check((await Json("/api/v1/media/director/program-led")).GetProperty("enabled").GetBoolean(), "Ordinary frame does not steal Program");
    await Expect(await Publish("scoreboard-ad", [1, 2, 3], manual: true), HttpStatusCode.BadRequest);
    Check((await Json("/api/v1/media/director/program-led")).GetProperty("enabled").GetBoolean(), "Failed manual frame does not steal Program");
    await Expect(await Publish("ribbon", pixels, manual: true), HttpStatusCode.OK);
    Check((await Json("/api/v1/media/director/program-led")).GetProperty("enabled").GetBoolean(), "Manual publication to unrelated display preserves Program");
    await Expect(await Publish("scoreboard-ad", pixels, manual: true), HttpStatusCode.OK);
    Check(!(await Json("/api/v1/media/director/program-led")).GetProperty("enabled").GetBoolean(), "Successful target manual frame takes control");
    using var led = await client.GetAsync("/api/v1/led/scoreboard-ad/frame");
    Check(led.StatusCode == HttpStatusCode.OK && (await led.Content.ReadAsByteArrayAsync()).SequenceEqual(pixels), "RGBA payload round trip");
    var epoch = led.Headers.GetValues("X-Frame-Epoch").Single();
    var revision = led.Headers.GetValues("X-Frame-Revision").Single();
    using var unchanged = new HttpRequestMessage(HttpMethod.Get, "/api/v1/led/scoreboard-ad/frame");
    unchanged.Headers.Add("X-Known-Epoch", epoch);
    unchanged.Headers.Add("X-Known-Revision", revision);
    await Expect(await client.SendAsync(unchanged), HttpStatusCode.NotModified);
    using var restarted = new HttpRequestMessage(HttpMethod.Get, "/api/v1/led/scoreboard-ad/frame");
    restarted.Headers.Add("X-Known-Epoch", "previous-host");
    restarted.Headers.Add("X-Known-Revision", revision);
    await Expect(await client.SendAsync(restarted), HttpStatusCode.OK);
    Check((await Json("/api/v1/led")).EnumerateArray().Single(d => d.GetProperty("id").GetString() == "scoreboard-ad").GetProperty("consumerOnline").GetBoolean(), "Frame poll updates LED heartbeat");
    await Expect(await Publish("scoreboard-ad", pixels, width: int.MaxValue, height: int.MaxValue), HttpStatusCode.BadRequest);
    await Expect(await Publish("scoreboard-ad", new byte[17]), HttpStatusCode.RequestEntityTooLarge);
    await Expect(await Publish("missing", pixels), HttpStatusCode.NotFound);

    using var ptz = await client.PostAsJsonAsync("/api/v1/cameras/test-cam/ptz", new { panDeltaDegrees = 100, tiltDeltaDegrees = -100, zoomDeltaMm = 100 });
    Check(ptz.IsSuccessStatusCode, "PTZ command accepted");
    var ptzJson = (await ptz.Content.ReadFromJsonAsync<JsonElement>());
    Check(ptzJson.GetProperty("panDeltaDegrees").GetDouble() == 15 && ptzJson.GetProperty("tiltDeltaDegrees").GetDouble() == -15 && ptzJson.GetProperty("zoomDeltaMm").GetDouble() == 25, "PTZ commands clamp safe deltas");
    await Expect(await client.PostAsJsonAsync("/api/v1/cameras/missing/ptz", new { reset = true }), HttpStatusCode.NotFound);
    using var commandPoll = await client.GetAsync("/api/v1/cameras/ptz/commands?afterRevision=0");
    Check(commandPoll.Headers.Contains("X-Command-Epoch"), "PTZ carries process epoch");
    Check((await Json("/api/v1/cameras/ptz/commands?afterRevision=900&epoch=old")).GetArrayLength() == 1, "Changed PTZ epoch resets cursor");
    var commands = app.Services.GetRequiredService<CameraPtzCommandStore>();
    Parallel.For(0, 600, _ => commands.Submit("test-cam", new(1)));
    var retained = commands.ReadAfter(0);
    Check(retained.Count == 512 && retained.Zip(retained.Skip(1)).All(pair => pair.First.Revision < pair.Second.Revision), "Concurrent PTZ revisions stay ordered with bounded retention");

    using var image = new ByteArrayContent([0xff, 0xd8, 0xff, 0xd9]);
    image.Headers.ContentType = new("image/jpeg");
    await Expect(await client.PostAsync("/api/v1/cameras/test-cam/frame", image), HttpStatusCode.OK);
    using var fallback = await client.GetAsync("/api/v1/cameras/test-cam/frame");
    Check(fallback.Content.Headers.ContentType?.MediaType == "image/jpeg" && (await fallback.Content.ReadAsByteArrayAsync()).SequenceEqual(new byte[] { 0xff, 0xd8, 0xff, 0xd9 }), "JPEG fallback preserves payload and content type");
    await Expect(await client.PostAsync("/api/v1/cameras/test-cam/frame", new StringContent("wrong")), HttpStatusCode.BadRequest);
    await Expect(await client.PostAsJsonAsync("/api/v1/cameras/status", new { cameraId = "test-cam", isOnline = true, lastFrameUtcMs = DateTimeOffset.UtcNow.AddSeconds(-10).ToUnixTimeMilliseconds() }), HttpStatusCode.OK);
    Check(!(await Json("/api/v1/cameras/status")).EnumerateArray().Single(c => c.GetProperty("cameraId").GetString() == "test-cam").GetProperty("isOnline").GetBoolean(), "Stale camera heartbeat reports offline");
    Console.WriteLine($"PASS: {assertions} control checks, including real HTTP validation and concurrent PTZ ordering.");
}
finally { await app.StopAsync(); }

void Check(bool condition, string name)
{
    if (!condition) throw new InvalidOperationException(name);
    assertions++;
}
async Task Expect(HttpResponseMessage response, HttpStatusCode expected)
{
    using (response)
    {
        var detail = await response.Content.ReadAsStringAsync();
        Check(response.StatusCode == expected, $"Expected {(int)expected}, got {(int)response.StatusCode}: {detail}");
    }
}
async Task<JsonElement> Json(string path)
{
    using var response = await client.GetAsync(path);
    response.EnsureSuccessStatusCode();
    return await response.Content.ReadFromJsonAsync<JsonElement>();
}
async Task<HttpResponseMessage> Publish(string display, byte[] data, bool manual = false, int width = 2, int height = 2)
{
    using var request = new HttpRequestMessage(HttpMethod.Post, $"/api/v1/led/{display}/frame?manual={manual.ToString().ToLowerInvariant()}");
    request.Headers.Add("X-Canvas-Width", width.ToString());
    request.Headers.Add("X-Canvas-Height", height.ToString());
    request.Content = new ByteArrayContent(data);
    return await client.SendAsync(request);
}
