#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "SportsTwinTypes.h"
#include "SportsTwinScoreboardDisplay.generated.h"

class UPrimitiveComponent;
class UStaticMeshComponent;
class UTextureRenderTarget2D;
class UMaterialInstanceDynamic;
class UMaterialInterface;
class USportsTwinRuntimeSubsystem;

UENUM(BlueprintType)
enum class ESportsTwinClockDisplayMode : uint8
{
    Scoreboard,
    GameClock,
    ShotClock,
    CubeClock
};

UCLASS(BlueprintType, Blueprintable)
class SPORTSTWINRUNTIME_API ASportsTwinScoreboardDisplay final : public AActor
{
    GENERATED_BODY()

public:
    ASportsTwinScoreboardDisplay();

    virtual void BeginPlay() override;
    virtual void EndPlay(const EEndPlayReason::Type EndPlayReason) override;
    virtual void Tick(float DeltaSeconds) override;

    UFUNCTION(BlueprintCallable, Category = "Sports Twin|Scoreboard")
    void SetLedIntensityScale(float IntensityScale);

    // Director live feed overrides the displayed texture only. The normal
    // program continues to update underneath and reappears on release.
    void SetProgramTexture(UTextureRenderTarget2D* Texture);

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Scoreboard")
    TObjectPtr<UPrimitiveComponent> TargetMesh;

    /** Host-provided LED parent material; at minimum exposes CanvasTexture. */
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Scene Bridge|Display")
    TObjectPtr<UMaterialInterface> BaseLedMaterial;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Scoreboard")
    int32 MaterialIndex = 0;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Scoreboard")
    TObjectPtr<UTextureRenderTarget2D> ScoreboardRenderTarget;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Scoreboard")
    TArray<TObjectPtr<UTextureRenderTarget2D>> PanelRenderTargets;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Scoreboard")
    TArray<FString> PanelDisplayIds;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Scoreboard")
    bool bSplitPanelDisplay = false;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Scoreboard")
    bool bUseWorldHorizontalMapping = false;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Scoreboard")
    bool bUseCylindricalMapping = false;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Scoreboard")
    bool bUseCubeFaceMapping = false;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Scoreboard")
    bool bRotateDisplayUv180 = false;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Scoreboard")
    bool bMirrorDisplayUvHorizontal = false;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Scoreboard")
    FString DisplayId = TEXT("scoreboard-main");

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Scoreboard")
    FString TargetMeshLabel = TEXT("Basketball_Arena_360_led");

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Scoreboard")
    float RenderRate = 60.0f;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Scoreboard")
    int32 CanvasWidth = 960;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Scoreboard")
    int32 CanvasHeight = 960;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Scoreboard")
    FIntPoint LogicalResolution = FIntPoint(960, 960);

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Scoreboard")
    bool bDrawScoreboardFallback = true;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Scoreboard")
    ESportsTwinClockDisplayMode ClockDisplayMode = ESportsTwinClockDisplayMode::Scoreboard;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Scoreboard")
    bool bIgnoreCanvasFrames = false;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Scoreboard")
    bool bScrollMarquee = false;

    // Horizontal marquee velocity in logical LED pixels per second.
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Scoreboard", meta = (EditCondition = "bScrollMarquee", ClampMin = "1.0"))
    float MarqueeSpeed = 245.76f;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Scoreboard")
    bool bReverseTargetMeshCulling = false;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Scoreboard")
    float LedIntensityScaleConnected = 3000.0f;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Scoreboard")
    float LedIntensityScaleOffline = 3000.0f;

    /** Renderer-side luminance calibration. It does not alter program colors, gamma or white balance. */
    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Scoreboard", meta = (ClampMin = "0.25", ClampMax = "4.0"))
    float LedLuminanceCalibration = 1.5f;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Scoreboard")
    float PixelGroupSize = 2.0f;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Scoreboard")
    float AntiAliasStart = 0.35f;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Scoreboard")
    float AntiAliasEnd = 1.05f;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Scoreboard")
    float FarFieldFillRatio = 1.0f;

private:
    UFUNCTION()
    void HandleGameStateUpdated(const FSportsTwinGameState& State);

    UFUNCTION()
    void HandleConnectionChanged(bool bConnected);

    UFUNCTION()
    void HandleCanvasFrameReceived(const FString& ReceivedDisplayId, int64 Revision);

    UFUNCTION()
    void HandleVisualSettingsUpdated(const FSportsTwinVisualSettings& Settings);

    void CreateRenderTargetIfNeeded();
    void ResolveTargetMesh();
    void CreateClockCubeInnerCabinet();
    void ApplyLedMaterialParameters();
    void DrawScoreboard();
    void UploadCanvasFrame(const FString& ReceivedDisplayId);
    UTextureRenderTarget2D* ResolveRenderTarget(const FString& ReceivedDisplayId) const;
    double ServerNowMs() const;
    double GetDisplayClockMilliseconds() const;
    double GetDisplayShotClockMilliseconds() const;
    FString FormatClock(double ClockMilliseconds) const;
    void DrawSevenSegmentText(
        class FCanvas& Canvas,
        const FString& Text,
        float CenterX,
        float TopY,
        float DigitWidth,
        float DigitHeight,
        float SegmentThickness,
        const FLinearColor& Color);

    UPROPERTY(Transient)
    TObjectPtr<UStaticMeshComponent> ClockCubeInnerCabinet;
    void DrawTextCentered(
        class FCanvas& Canvas,
        const FString& Text,
        class UFont* Font,
        float Scale,
        float X,
        float Y,
        const FLinearColor& Color);

    UPROPERTY(Transient)
    TObjectPtr<USportsTwinRuntimeSubsystem> RuntimeSubsystem;

    UPROPERTY(Transient)
    TArray<TObjectPtr<UMaterialInstanceDynamic>> DynamicMaterials;

    UPROPERTY(Transient)
    TObjectPtr<UTextureRenderTarget2D> ProgramTexture = nullptr;

    FSportsTwinGameState CurrentState;
    int64 LastAppliedRevision = -1;
    int32 PreviousHomeScore = 0;
    int32 PreviousAwayScore = 0;
    float ScoreAnimationTime = 0.0f;
    bool bHomeScored = false;
    bool bAwayScored = false;
    double StateReceivedMonotonicSeconds = 0.0;
    double ServerClockOffsetMs = 0.0;
    float TimeSinceLastDraw = 0.0f;
    double LastWebFrameSeconds = 0.0;
    bool bWebFrameWasActive = false;
    bool bCoreConnected = false;
    bool bScoreboardReady = false;
};
