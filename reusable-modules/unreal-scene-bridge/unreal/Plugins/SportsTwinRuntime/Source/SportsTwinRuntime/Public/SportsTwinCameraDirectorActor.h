#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "SportsTwinCameraDirectorActor.generated.h"

class ACameraActor;
class IPixelStreaming2Streamer;
class USceneCaptureComponent2D;
class UTextureRenderTarget2D;
class ASportsTwinScoreboardDisplay;
namespace UE::PixelStreaming2Servers
{
    class IServer;
}

USTRUCT()
struct FSportsTwinCameraRuntimeBinding
{
    GENERATED_BODY()

    UPROPERTY(Transient)
    FString CameraId;

    UPROPERTY(Transient)
    FString DisplayName;

    UPROPERTY(Transient)
    FString Lens;

    UPROPERTY(Transient)
    TObjectPtr<ACameraActor> Camera = nullptr;

    UPROPERTY(Transient)
    TObjectPtr<USceneCaptureComponent2D> Capture = nullptr;

    UPROPERTY(Transient)
    TObjectPtr<UTextureRenderTarget2D> RenderTarget = nullptr;

    FTransform InitialTransform;
    float InitialFocalLengthMm = 0.0f;
    float InitialFieldOfView = 90.0f;

    bool bUploadInFlight = false;
    int64 LastFrameUtcMs = 0;
    double LastLatencyMs = 0.0;
};

/**
 * Bridges SportsTwin web director state to UE camera actors and publishes
 * lightweight live monitor frames. Camera actors can be authored in the map by
 * assigning one of the stable camera-id Actor Tags. Missing cameras are created
 * at runtime with useful basketball-court defaults.
 */
UCLASS(BlueprintType)
class SPORTSTWINRUNTIME_API ASportsTwinCameraDirectorActor final : public AActor
{
    GENERATED_BODY()

public:
    ASportsTwinCameraDirectorActor();

    virtual void BeginPlay() override;
    virtual void EndPlay(const EEndPlayReason::Type EndPlayReason) override;
    virtual void Tick(float DeltaSeconds) override;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Director")
    FString ServerUrl = TEXT("http://127.0.0.1:9999");

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Director", meta = (ClampMin = "0.10"))
    float DirectorPollIntervalSeconds = 0.25f;

    /** Seconds between low-rate JPEG fallback uploads; WebRTC uses MultiviewStreamFps. */
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Director", meta = (ClampMin = "0.20"))
    float CameraFrameIntervalSeconds = 0.5f;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Director", meta = (ClampMin = "320", ClampMax = "1920"))
    int32 MonitorWidth = 640;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Director", meta = (ClampMin = "180", ClampMax = "1080"))
    int32 MonitorHeight = 360;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Director")
    bool bCreateMissingCameras = true;

    /** Browser/player WebSocket port. LAN clients connect to this port. */
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Pixel Streaming", meta = (ClampMin = "1024", ClampMax = "65535"))
    int32 PixelStreamingPlayerPort = 8889;

    /** Local UE streamer WebSocket port. */
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Pixel Streaming", meta = (ClampMin = "1024", ClampMax = "65535"))
    int32 PixelStreamingStreamerPort = 8888;

    /** Independent Media Fabric signalling endpoint. */
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Pixel Streaming")
    FString PixelStreamingSignallingUrl = TEXT("ws://127.0.0.1:8888");

    /** Development fallback. Disable when an independently deployed Media Fabric is running. */
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Pixel Streaming")
    bool bLaunchEmbeddedSignallingServer = true;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Pixel Streaming", meta = (ClampMin = "1", ClampMax = "60"))
    int32 ProgramStreamFps = 60;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Pixel Streaming", meta = (ClampMin = "1", ClampMax = "30"))
    int32 MultiviewStreamFps = 30;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Program", meta = (ClampMin = "640", ClampMax = "3840"))
    int32 ProgramWidth = 1920;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Program", meta = (ClampMin = "360", ClampMax = "2160"))
    int32 ProgramHeight = 1080;

    /** Logical display id supplied by the host's program-led route. */
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Scene Bridge|Program LED")
    FString ProgramLedTargetDisplayId = TEXT("scoreboard-ad");

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Scene Bridge|Program LED", meta = (ClampMin = "16", ClampMax = "4096"))
    int32 ProgramLedWidth = 1024;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Scene Bridge|Program LED", meta = (ClampMin = "16", ClampMax = "4096"))
    int32 ProgramLedHeight = 1024;

    /** Unified Program output texture for LED materials, recorders and external encoders. */
    UFUNCTION(BlueprintPure, Category = "Sports Twin|Program")
    UTextureRenderTarget2D* GetProgramRenderTarget() const { return ProgramRenderTarget; }

    /** GPU-composited 2x3 camera wall. It is encoded once regardless of browser count. */
    UFUNCTION(BlueprintPure, Category = "Sports Twin|Program")
    UTextureRenderTarget2D* GetMultiviewRenderTarget() const { return MultiviewRenderTarget; }

private:
    void SetupCameras();
    void SetupProgramOutput();
    ACameraActor* FindOrCreateCamera(
        const FString& CameraId,
        const FVector& Location,
        const FVector& LookAt,
        float FocalLengthMm);
    void RegisterCamera(const FSportsTwinCameraRuntimeBinding& Binding);
    void RegisterMainCamera();
    void PollDirector();
    void PollProgramLed();
    void ApplyProgramLed(bool bEnabled);
    void UpdateProgramLedTexture();
    void PollPtzCommands();
    void ApplyPtzCommand(const FString& CameraId, double PanDeltaDegrees, double TiltDeltaDegrees, double ZoomDeltaMm, bool bReset);
    void ApplyProgramCamera(const FString& CameraId, const FString& TransitionKind, int64 DurationMs);
    void ApplyPreviewCamera(const FString& CameraId);
    void StartPixelStreaming();
    void StopPixelStreaming();
    void UpdateProgramCapture();
    void UpdateMainPreviewCapture();
    void UpdateMultiviewCapture();
    void CaptureNextCamera();
    void UploadFrame(FSportsTwinCameraRuntimeBinding& Binding);
    void UploadMainFrame();
    void PublishCameraStatuses();
    void PostJson(const FString& RelativePath, const TSharedRef<class FJsonObject>& Json) const;
    FString BuildUrl(const FString& RelativePath) const;
    FSportsTwinCameraRuntimeBinding* FindBinding(const FString& CameraId);
    static int64 UtcNowMilliseconds();

    UPROPERTY(Transient)
    TArray<FSportsTwinCameraRuntimeBinding> CameraBindings;

    FString CurrentProgramCameraId;
    FString CurrentPreviewCameraId;
    int64 LastDirectorRevision = -1;
    int32 NextCaptureIndex = 0;
    float TimeUntilDirectorPoll = 0.0f;
    float TimeUntilPtzPoll = 0.0f;
    float TimeUntilNextCapture = 0.0f;
    float TimeUntilStatusPublish = 0.0f;
    float TimeUntilPixelStreamingRetry = 0.0f;
    float TimeUntilCameraStreamCapture = 0.0f;
    float TimeUntilProgramCapture = 0.0f;
    bool bDirectorRequestInFlight = false;
    bool bProgramLedRequestInFlight = false;
    bool bProgramLedEnabled = false;
    bool bProgramLedOwnsHiddenComponent = false;
    bool bPtzRequestInFlight = false;
    bool bPixelStreamingStarted = false;
    bool bMainUploadInFlight = false;
    int64 LastPtzRevision = 0;
    int64 MainLastFrameUtcMs = 0;
    double MainLastLatencyMs = 0.0;

    UPROPERTY(Transient)
    TObjectPtr<USceneCaptureComponent2D> ProgramCapture = nullptr;

    UPROPERTY(Transient)
    TObjectPtr<UTextureRenderTarget2D> ProgramRenderTarget = nullptr;

    UPROPERTY(Transient)
    TObjectPtr<UTextureRenderTarget2D> ProgramLedRenderTarget = nullptr;

    TWeakObjectPtr<ASportsTwinScoreboardDisplay> ProgramLedDisplay;

    UPROPERTY(Transient)
    TObjectPtr<USceneCaptureComponent2D> MainPreviewCapture = nullptr;

    UPROPERTY(Transient)
    TObjectPtr<UTextureRenderTarget2D> MainPreviewRenderTarget = nullptr;

    UPROPERTY(Transient)
    TObjectPtr<UTextureRenderTarget2D> MultiviewRenderTarget = nullptr;

    TSharedPtr<UE::PixelStreaming2Servers::IServer> PixelStreamingServer;
    TSharedPtr<IPixelStreaming2Streamer> ProgramStreamer;
    TSharedPtr<IPixelStreaming2Streamer> MultiviewStreamer;
};
