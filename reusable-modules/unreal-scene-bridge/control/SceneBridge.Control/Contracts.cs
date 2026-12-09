// JSON-compatible subset of contracts/camera.proto and media_control.proto.
// Deliberately not the generated Protobuf binary API; see source-provenance.json.
namespace UnrealSceneBridge.Control;

public enum CameraType { Unspecified, Physical, Unreal, Ai }
public enum TallyState { Unspecified, Off, Preview, Program }
public enum MediaSourceType { Unspecified, Camera, Replay, Graphics, Ue5, External }
public enum MediaDestinationType { Unspecified, Preview, Program, Multiview, Recorder, Led, ExternalSrt }
public enum RouteStatus { Unspecified, Pending, Active, Inactive, Error }
public sealed record Transform
{
    public double X { get; init; }
    public double Y { get; init; }
    public double Z { get; init; }
    public double Pitch { get; init; }
    public double Yaw { get; init; }
    public double Roll { get; init; }
}
public sealed record CameraDefinition
{
    public string CameraId { get; init; } = "";
    public string Name { get; init; } = "";
    public CameraType CameraType { get; init; } = CameraType.Unreal;
    public string SourceId { get; init; } = "";
    public string Lens { get; init; } = "";
    public Transform? Transform { get; init; }
    public string TimecodeSource { get; init; } = "";
    public TallyState TallyState { get; init; } = TallyState.Off;
    public bool IsOnline { get; init; }
    public string[] Capabilities { get; init; } = [];
    public int SchemaVersion { get; init; } = 1;
}
public sealed record CameraStatus
{
    public string CameraId { get; init; } = "";
    public bool IsOnline { get; init; }
    public bool IsRecording { get; init; }
    public TallyState TallyState { get; init; } = TallyState.Off;
    public double FrameRate { get; init; }
    public int ResolutionWidth { get; init; }
    public int ResolutionHeight { get; init; }
    public double DroppedFrames { get; init; }
    public double LatencyMs { get; init; }
    public long LastFrameUtcMs { get; init; }
    public int SchemaVersion { get; init; } = 1;
}
public sealed record MediaSource
{
    public string SourceId { get; init; } = "";
    public string Name { get; init; } = "";
    public MediaSourceType SourceType { get; init; } = MediaSourceType.Ue5;
    public string ConnectionUrl { get; init; } = "";
    public int ResolutionWidth { get; init; }
    public int ResolutionHeight { get; init; }
    public double FrameRate { get; init; }
    public string ColorSpace { get; init; } = "";
    public bool IsOnline { get; init; }
    public int SchemaVersion { get; init; } = 1;
}
public sealed record MediaDestination
{
    public string DestinationId { get; init; } = "";
    public string Name { get; init; } = "";
    public MediaDestinationType DestinationType { get; init; }
    public int SchemaVersion { get; init; } = 1;
}
public sealed record CrosspointRoute
{
    public string RouteId { get; init; } = "";
    public string SourceId { get; init; } = "";
    public string DestinationId { get; init; } = "";
    public RouteStatus Status { get; init; }
    public long EffectiveUtcMs { get; init; }
    public long Revision { get; init; }
    public string VideoTransform { get; init; } = "";
    public string AudioPolicy { get; init; } = "";
    public string ColorSpace { get; init; } = "";
    public string LatencyClass { get; init; } = "";
    public int SchemaVersion { get; init; } = 1;
}
