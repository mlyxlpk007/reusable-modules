#pragma once

#include "CoreMinimal.h"
#include "SportsTwinTypes.generated.h"

class UTexture2D;

USTRUCT(BlueprintType)
struct SPORTSTWINRUNTIME_API FSportsTwinGameState
{
    GENERATED_BODY()

    UPROPERTY(BlueprintReadOnly, Category = "Sports Twin")
    int64 Revision = 0;

    UPROPERTY(BlueprintReadOnly, Category = "Sports Twin")
    bool bIsRunning = false;

    UPROPERTY(BlueprintReadOnly, Category = "Sports Twin")
    bool bIsShotClockRunning = false;

    UPROPERTY(BlueprintReadOnly, Category = "Sports Twin")
    bool bIsFinal = false;

    UPROPERTY(BlueprintReadOnly, Category = "Sports Twin")
    int32 Period = 0;

    UPROPERTY(BlueprintReadOnly, Category = "Sports Twin")
    int64 GameClockMilliseconds = 0;

    UPROPERTY(BlueprintReadOnly, Category = "Sports Twin")
    int64 ShotClockMilliseconds = 24000;

    UPROPERTY(BlueprintReadOnly, Category = "Sports Twin")
    bool bShotClockAvailable = true;

    UPROPERTY(BlueprintReadOnly, Category = "Sports Twin")
    bool bScoresAvailable = true;

    UPROPERTY(BlueprintReadOnly, Category = "Sports Twin")
    bool bIsTrackingReplay = false;

    UPROPERTY(BlueprintReadOnly, Category = "Sports Twin")
    int32 ShotClockReset = 24;

    UPROPERTY(BlueprintReadOnly, Category = "Sports Twin")
    int32 HomeScore = 0;

    UPROPERTY(BlueprintReadOnly, Category = "Sports Twin")
    int32 AwayScore = 0;

    UPROPERTY(BlueprintReadOnly, Category = "Sports Twin")
    int64 TimelineTicks = 0;

    // Authoritative server time (UTC ms) at which this state was projected.
    // Clocks must extrapolate against this base, never against a local countdown.
    UPROPERTY(BlueprintReadOnly, Category = "Sports Twin")
    int64 ServerTimeUtcMs = 0;

    UPROPERTY(BlueprintReadOnly, Category = "Sports Twin")
    FString LastEventId;
};

USTRUCT(BlueprintType)
struct SPORTSTWINRUNTIME_API FSportsTwinPixelMapping
{
    GENERATED_BODY()

    UPROPERTY(BlueprintReadOnly, Category = "Sports Twin")
    FString DisplayId;

    UPROPERTY(BlueprintReadOnly, Category = "Sports Twin")
    int32 LogicalColumn = 0;

    UPROPERTY(BlueprintReadOnly, Category = "Sports Twin")
    int32 LogicalRow = 0;

    UPROPERTY(BlueprintReadOnly, Category = "Sports Twin")
    FVector2D CanvasPixel = FVector2D::ZeroVector;

    UPROPERTY(BlueprintReadOnly, Category = "Sports Twin")
    FVector2D CanvasUv = FVector2D::ZeroVector;

    UPROPERTY(BlueprintReadOnly, Category = "Sports Twin")
    FVector UnrealPosition = FVector::ZeroVector;

    UPROPERTY(BlueprintReadOnly, Category = "Sports Twin")
    FVector UnrealNormal = FVector::UpVector;

    UPROPERTY(BlueprintReadOnly, Category = "Sports Twin")
    int32 SurfaceTriangleIndex = INDEX_NONE;
};

USTRUCT(BlueprintType)
struct SPORTSTWINRUNTIME_API FSportsTwinLedOptics
{
    GENERATED_BODY()

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|LED", meta = (ClampMin = "0.0001"))
    double PixelPitchMeters = 0.01;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|LED", meta = (ClampMin = "0.0001"))
    double PackageDiameterMeters = 0.006;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|LED", meta = (ClampMin = "0.0", ClampMax = "0.5"))
    double SubpixelSpreadRatio = 0.22;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|LED", meta = (ClampMin = "1.0"))
    double BrightnessNits = 627.2;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|LED", meta = (ClampMin = "0.1"))
    double Gamma = 2.2;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|LED", meta = (ClampMin = "0.0", ClampMax = "0.99"))
    double BlackMatrixRatio = 0.35;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|LED", meta = (ClampMin = "0.01"))
    double AntiAliasStart = 0.35;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|LED", meta = (ClampMin = "0.01"))
    double AntiAliasEnd = 1.05;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|LED", meta = (ClampMin = "0.0", ClampMax = "1.0"))
    double FarFieldFillRatio = 1.0;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|LED")
    FLinearColor WhiteBalance = FLinearColor(1.0f, 0.96f, 0.91f, 1.0f);
};

USTRUCT(BlueprintType)
struct SPORTSTWINRUNTIME_API FSportsTwinVisualSettings
{
    GENERATED_BODY()

    UPROPERTY(BlueprintReadOnly, Category = "Sports Twin|Visual Settings")
    int64 Revision = 0;

    UPROPERTY(BlueprintReadOnly, Category = "Sports Twin|Visual Settings")
    float LedBrightness = 3000.0f;

    UPROPERTY(BlueprintReadOnly, Category = "Sports Twin|Visual Settings")
    float LightBrightnessScale = 1.0f;

    UPROPERTY(BlueprintReadOnly, Category = "Sports Twin|Visual Settings")
    FString CourtThemeId = TEXT("classic-wood");

    UPROPERTY(BlueprintReadOnly, Category = "Sports Twin|Visual Settings")
    FString CourtTextureUrl = TEXT("/assets/courts/classic-wood.jpg");
};

DECLARE_DYNAMIC_MULTICAST_DELEGATE_OneParam(
    FSportsTwinGameStateUpdated,
    const FSportsTwinGameState&,
    State);

DECLARE_DYNAMIC_MULTICAST_DELEGATE_OneParam(
    FSportsTwinPixelMappingReceived,
    const FSportsTwinPixelMapping&,
    Mapping);

DECLARE_DYNAMIC_MULTICAST_DELEGATE_OneParam(
    FSportsTwinConnectionChanged,
    bool,
    bConnected);

DECLARE_DYNAMIC_MULTICAST_DELEGATE_TwoParams(
    FSportsTwinCanvasFrameReceived,
    const FString&,
    DisplayId,
    int64,
    Revision);

DECLARE_DYNAMIC_MULTICAST_DELEGATE_OneParam(
    FSportsTwinVisualSettingsUpdated,
    const FSportsTwinVisualSettings&,
    Settings);

DECLARE_DYNAMIC_MULTICAST_DELEGATE_OneParam(
    FSportsTwinCourtTextureUpdated,
    UTexture2D*,
    Texture);
