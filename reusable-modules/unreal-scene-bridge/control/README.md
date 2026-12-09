# Scene Bridge control plane

Extracted ASP.NET Core control and static-frame host for the Unreal Scene Bridge plugin. .NET 8, C# 12 and the ASP.NET Core shared framework are the only dependencies. No database, message bus, Google.Protobuf package, game rules or proprietary arena assets are needed to build this slice.

## Run the sample

From the module directory:

```powershell
dotnet build control/SceneBridge.sln -c Release -m:1
dotnet run --project control/SceneBridge.Checks -c Release --no-build
dotnet run --project control/SceneBridge.Sample -c Release --no-build
```

The sample listens on `http://127.0.0.1:10009`. It searches ancestors of the working directory and assembly directory for `web/index.html` and serves that directory at `/`, on the same origin as the API. For a deployed layout, pass the path explicitly:

```powershell
dotnet run --project control/SceneBridge.Sample -- --urls http://127.0.0.1:10009 --web-root C:/modules/unreal-scene-bridge/web
```

`--program-led-display <id>` selects another display from the sample's configured definitions. Camera/display IDs in `SceneBridge.Sample/Program.cs` match the plugin example, and are ordinary configuration. The sample does not start a WebRTC signaling/media server; follow the root and web READMEs for the separate compressed-video path.

`GET /health` confirms the HTTP host. Two sample-only read adapters, `/api/v1/arena/display-state` and `/api/v1/arena/visual-settings`, return inactive revision-zero defaults for the extracted plugin's original read contract. They do not implement a scorekeeper or overwrite authored lighting.

## Embed in an existing host

Reference `SceneBridge.Control/SceneBridge.Control.csproj`, then:

```csharp
using UnrealSceneBridge.Control;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddSceneBridge(options =>
{
    options.ProgramLedDisplayId = "lobby-screen";
    options.InitialProgramSourceId = "camera-a";
    options.InitialPreviewSourceId = "camera-b";
    options.Cameras.Add(new() { CameraId = "camera-a", SourceId = "camera-a", Name = "Wide" });
    options.Cameras.Add(new() { CameraId = "camera-b", SourceId = "camera-b", Name = "Close" });
    options.Displays.Add(new("lobby-screen", "Lobby", 1024, 1024, "Program target"));
});
var app = builder.Build();
app.MapSceneBridge();
app.Run();
```

Public entry points are `IServiceCollection AddSceneBridge(this IServiceCollection, Action<SceneBridgeOptions>)` and `RouteGroupBuilder MapSceneBridge(this IEndpointRouteBuilder)`. The route group can use the host's `RequireAuthorization(...)` policy. Register an `IMediaStore` or `ICameraStore` singleton before `AddSceneBridge` to replace the default in-memory adapter. Director operations are serialized; the adapter must implement atomic `ReplaceRoutesAsync` to preserve that contract.

The sample binds loopback without authentication. A shared deployment must supply its own authentication, authorization, TLS/reverse proxy and request limits; the module does not create users or silently expose all interfaces. The original UE polling client must then be configured/adapted to send the host's credentials. Current in-memory state, frame revisions and pending PTZ commands reset on restart; these stores are not a replicated or durable control system.

## HTTP contracts

JSON uses camelCase fields and string enum names (`Unreal`, `Off`, `Preview`, `Program`, etc.). Timestamps ending in `UtcMs` are Unix UTC milliseconds. Camera transforms use UE centimeters/degrees, PTZ uses delta degrees and lens millimeters. All routes below are relative to `/api/v1`.

| Method/path | Request | Response / behavior |
| --- | --- | --- |
| GET `media/director` | — | `{currentProgram,currentPreview,transitionKind,transitionDurationMs,revision,updatedUtcMs}` |
| POST `media/director/preview` | `{sourceId}` | Select Preview; `{status:"preview",sourceId}` |
| POST `media/director/cut` | `{sourceId}` | Switch Program; previous Program becomes Preview; `{status:"cut",sourceId}` |
| POST `media/director/auto` | `{sourceId,durationMs:1000}` | Integer duration 0–2000 ms; updates transition metadata, waits, then switches. The UE renderer owns the visual blend. |
| GET/PUT `media/director/program-led` | PUT `{enabled:true}` | `{enabled,displayId,revision}`; target comes from options |
| GET `media/sources[/{sourceId}]`, `media/destinations`, `media/routes` | — | Configured/current matrix records |
| GET/POST `cameras` | POST `CameraDefinition` | List or register/upsert camera and its media source; `cameraId` must equal nonempty `sourceId` |
| GET/POST `cameras/status` | POST `CameraStatus` | Heartbeat/status, not a measurement of decoded WebRTC FPS; last frame older than 5 s is offline |
| POST `cameras/{id}/ptz` | `{panDeltaDegrees,tiltDeltaDegrees,zoomDeltaMm,reset}` | Revisioned command; finite deltas clamped to ±15°, ±15°, ±25 mm |
| GET `cameras/ptz/commands?afterRevision=0&epoch=...` | Optional epoch | Array of commands after cursor; `X-Command-Epoch` detects host restart |
| POST/GET `cameras/{id}/frame` | POST JPEG/PNG bytes, MIME type | Latest debug/fallback image; maximum 4 MiB; no image decode/transcode |
| GET `led/definitions` | — | `[{id,name,width,height,description}]` |
| GET `led` | — | Definition + revision, last dimensions, metadata and `consumerOnline` (polled within 3 s) |
| POST `led/{id}/frame[?manual=true]` | Raw RGBA8 with `X-Canvas-Width`, `X-Canvas-Height` | Stores a static frame; returns displayId/revision/width/height/receivedBytes |
| GET `led/{id}/frame` | Optional known-epoch/revision headers | Raw RGBA8, or 304 unchanged, or 404 until a frame exists; always registers consumer heartbeat |

Director calls return 400 for an unknown/empty source or invalid AUTO duration. Dynamic camera registration makes the source available to the director. PTZ for an unknown camera returns 404. A successful control response means accepted into the host's state/queue, not an acknowledgment of a UE-rendered frame. The PTZ queue retains the latest 512 commands and has one global revision; consumers must poll fast enough and persist the cursor only together with its epoch. Older clients omitting epoch remain compatible but must reset their cursor after a host restart.

LED publication accepts only configured display IDs; source frame dimensions may differ from the physical canvas and the UE material maps them. Dimensions must be positive, fit `MaximumFramePixels` (8,388,608 by default), and body length must be exactly `width * height * 4`. Malformed dimensions/short bodies return 400, oversized bodies 413 and unknown displays 404. The body is bounded while reading, before allocation of the final frame. Camera fallback is for debugging and low-frequency snapshots; send continuous video through the separate GPU capture/encoder and WebRTC path.

LED GET response headers: `X-Frame-Epoch`, `X-Frame-Revision`, `X-Frame-Width`, `X-Frame-Height`. A consumer sends `X-Known-Epoch` plus `X-Known-Revision` to obtain 304 only if both still match. Server restart produces a new epoch even when revision numbers repeat. Optional scheduling metadata uses `X-Playback-Id`, `X-Playback-Event-Type`, `X-Playback-Program-Id`, `X-Playback-Triggered-Utc-Ms`, `X-Playback-Display-At-Utc-Ms`, `X-Playback-Duration-Ms`; publishers can supply it through the C# `ProgramLedRouteState.PublishFrame`/`LedFrameStore` API.

## Program versus static LED priority

Enabling the Program route makes the plugin use the Program render target on the configured display. Ordinary static uploads continue staging the latest image while Program owns the display. `POST .../frame?manual=true` disables Program **only after a valid frame has been successfully stored for that target display**. Invalid uploads or successful uploads to other displays do not take control. Frame storage and takeover are serialized against route changes. Applications integrating their own playlist/manual-play service should call `ProgramLedRouteState.PublishFrame(..., manualTakeover: true)` after rendering the intended frame; don't disable Program before rendering succeeds.

`LedFrameStore.StoreIfRevision` supports compare-and-swap for delayed renderers. Stored input buffers are copied. Snapshot buffers are read-only by convention and must not be mutated. Store batches retain the source implementation's sequential semantics; they are not rollback transactions.

## Extraction and compatibility

`source-provenance.json` records original source paths and hashes. The director, matrix, PTZ queue, JPEG cache, RGBA store and takeover state were extracted from the working project's implementations, with configuration/validation adapters around them. `Contracts.cs` is an explicitly reduced **JSON wire-compatible record model**, not generated Protobuf types and not a binary Protobuf replacement. Code consuming the original protobuf CLR types must map them or keep its own generated contracts/adapter. Database, NATS, match/scoring rules, playlists, AI, avatar animation, asset management and venue-specific texture generation stay outside this module.

The standalone checks run actual HTTP requests against a temporary loopback Kestrel listener and validate routing, input rejection, dynamic camera registration, PTZ ordering/epoch, frame bytes/epoch/heartbeat and manual LED priority. They do not prove UE rendering, browser decoding, WAN connectivity or a particular video frame rate; those require the root integration walkthrough.

Validation on 2026-12-08: .NET SDK 8.0.425, Release build of all three projects completed with zero warnings/errors; the console completed `PASS: 41 control checks`, exit 0. No new package or system dependency was installed. The checks needed access to local loopback sockets when run inside the development sandbox.
