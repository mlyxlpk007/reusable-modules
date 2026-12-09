#include "SportsTwinScoreboardDisplay.h"

#include "CanvasItem.h"
#include "CanvasTypes.h"
#include "Components/StaticMeshComponent.h"
#include "Engine/Engine.h"
#include "Engine/Font.h"
#include "Engine/GameInstance.h"
#include "Engine/StaticMeshActor.h"
#include "Engine/StaticMesh.h"
#include "Engine/TextureRenderTarget2D.h"
#include "EngineUtils.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "Materials/MaterialInterface.h"
#include "Rendering/PositionVertexBuffer.h"
#include "Rendering/StaticMeshVertexBuffer.h"
#include "StaticMeshResources.h"
#include "SportsTwinRuntimeSubsystem.h"
#include "TextureResource.h"

DEFINE_LOG_CATEGORY_STATIC(LogSportsTwinScoreboard, Log, All);

namespace
{
    constexpr int32 TransparentBoardCanvasWidth = 672;
    constexpr int32 TransparentBoardCanvasHeight = 660;
    constexpr int32 ClockCubeCanvasSize = 1024;

    constexpr float ReferenceLedBrightnessNits = 3000.0f;
    constexpr float ReferenceMaterialEmissive = 8.0f;
    constexpr float ClockCubeIntensityMultiplier = 4.0f;
    constexpr float WebFrameGamma = 1.0f;
    constexpr float DesiredFarFieldFillRatio = 1.0f;
    constexpr const TCHAR* ClockCubeLedMaterialPath =
        TEXT("/Game/Venue/Displays/M_SportsTwin_Clock_Direct.M_SportsTwin_Clock_Direct");

    float ResolveLedMaterialIntensity(const float BrightnessNits)
    {
        return
            FMath::Clamp(BrightnessNits / ReferenceLedBrightnessNits, 0.0f, 2.0f) *
            ReferenceMaterialEmissive;
    }

    float ResolveFarFieldFillRatio(const float FillRatio)
    {
        return FillRatio <= 0.38f ? DesiredFarFieldFillRatio : FillRatio;
    }

    void DisableEmissiveReflections(UPrimitiveComponent* Component)
    {
        if (Component == nullptr)
        {
            return;
        }

        Component->SetVisibleInRayTracing(false);
        Component->bVisibleInReflections = false;
        Component->bVisibleInReflectionCaptures = false;
        Component->bVisibleInRealTimeSkyCaptures = false;
        Component->MarkRenderStateDirty();
    }

    bool IsTransparentBoardPanel(const FString& DisplayId)
    {
        return DisplayId.Equals(TEXT("board-ad-a1"), ESearchCase::IgnoreCase) ||
            DisplayId.Equals(TEXT("board-ad-a2"), ESearchCase::IgnoreCase) ||
            DisplayId.Equals(TEXT("board-ad-a3"), ESearchCase::IgnoreCase) ||
            DisplayId.Equals(TEXT("board-ad-a4"), ESearchCase::IgnoreCase);
    }

    bool IsClockCubeDisplay(const FString& DisplayId)
    {
        return DisplayId.Equals(TEXT("shot-clock-cube"), ESearchCase::IgnoreCase) ||
            DisplayId.Equals(TEXT("game-clock-cube"), ESearchCase::IgnoreCase);
    }

    bool IsMarqueeDisplay(const FString& DisplayId)
    {
        return DisplayId.Equals(TEXT("court-sign"), ESearchCase::IgnoreCase) ||
            DisplayId.Equals(TEXT("led-upper-ring"), ESearchCase::IgnoreCase) ||
            DisplayId.Equals(TEXT("eave-led"), ESearchCase::IgnoreCase) ||
            DisplayId.Equals(TEXT("eave-plate"), ESearchCase::IgnoreCase);
    }

    void ConfigureCanvasRenderTarget(
        UTextureRenderTarget2D* RenderTarget,
        const int32 Width,
        const int32 Height,
        const bool bWrapHorizontal,
        const bool bGenerateMips)
    {
        if (RenderTarget == nullptr)
        {
            return;
        }

        if (RenderTarget->SizeX != Width || RenderTarget->SizeY != Height)
        {
            RenderTarget->InitCustomFormat(Width, Height, PF_B8G8R8A8, false);
        }

        RenderTarget->bAutoGenerateMips = bGenerateMips;
        RenderTarget->AddressX = bWrapHorizontal ? TextureAddress::TA_Wrap : TextureAddress::TA_Clamp;
        RenderTarget->AddressY = TextureAddress::TA_Clamp;
        RenderTarget->MipsAddressU = bWrapHorizontal ? TextureAddress::TA_Wrap : TextureAddress::TA_Clamp;
        RenderTarget->MipsAddressV = TextureAddress::TA_Clamp;
        RenderTarget->MipsSamplerFilter = bGenerateMips ? TextureFilter::TF_Bilinear : TextureFilter::TF_Nearest;
        RenderTarget->Filter = bGenerateMips ? TextureFilter::TF_Trilinear : TextureFilter::TF_Bilinear;
        RenderTarget->UpdateResourceImmediate(true);
    }
}

ASportsTwinScoreboardDisplay::ASportsTwinScoreboardDisplay()
{
    PrimaryActorTick.bCanEverTick = true;
    PrimaryActorTick.TickGroup = TG_DuringPhysics;
}

void ASportsTwinScoreboardDisplay::BeginPlay()
{
    Super::BeginPlay();

    // Marquee is a property of these physical strip displays. Older saved maps
    // predate bScrollMarquee and deserialize it as false, so derive the value
    // from the stable display id at runtime instead of requiring a map rebuild.
    bScrollMarquee = bScrollMarquee || IsMarqueeDisplay(DisplayId);

    if (IsTransparentBoardPanel(DisplayId))
    {
        CanvasWidth = TransparentBoardCanvasWidth;
        CanvasHeight = TransparentBoardCanvasHeight;
        LogicalResolution = FIntPoint(CanvasWidth, CanvasHeight);
    }
    else if (IsClockCubeDisplay(DisplayId))
    {
        CanvasWidth = ClockCubeCanvasSize;
        CanvasHeight = ClockCubeCanvasSize;
    }

    UGameInstance* GameInstance = GetGameInstance();
    RuntimeSubsystem = GameInstance ? GameInstance->GetSubsystem<USportsTwinRuntimeSubsystem>() : nullptr;
    if (RuntimeSubsystem)
    {
        RuntimeSubsystem->OnGameStateUpdated.AddDynamic(this, &ASportsTwinScoreboardDisplay::HandleGameStateUpdated);
        RuntimeSubsystem->OnConnectionChanged.AddDynamic(this, &ASportsTwinScoreboardDisplay::HandleConnectionChanged);
        RuntimeSubsystem->OnCanvasFrameReceived.AddDynamic(this, &ASportsTwinScoreboardDisplay::HandleCanvasFrameReceived);
        RuntimeSubsystem->OnVisualSettingsUpdated.AddDynamic(this, &ASportsTwinScoreboardDisplay::HandleVisualSettingsUpdated);
        // Clock cube displays follow MatchState only and never subscribe to the
        // LED program library, so they must not register for canvas frame polling.
        if (!bIgnoreCanvasFrames && !IsClockCubeDisplay(DisplayId))
        {
            RuntimeSubsystem->RegisterLedDisplay(DisplayId, CanvasWidth, CanvasHeight);
            for (const FString& PanelDisplayId : PanelDisplayIds)
            {
                if (!PanelDisplayId.IsEmpty() && PanelDisplayId != DisplayId)
                {
                    RuntimeSubsystem->RegisterLedDisplay(PanelDisplayId, CanvasWidth, CanvasHeight);
                }
            }
        }
        CurrentState = RuntimeSubsystem->GetGameState();
        bCoreConnected = RuntimeSubsystem->IsConnected();
        SetLedIntensityScale(RuntimeSubsystem->GetVisualSettings().LedBrightness);
    }

    CreateRenderTargetIfNeeded();
    ResolveTargetMesh();

    if (TargetMesh && IsClockCubeDisplay(DisplayId))
    {
        CreateClockCubeInnerCabinet();
    }

    if (TargetMesh)
    {
        if (BaseLedMaterial)
        {
            for (int32 Slot = 0; Slot < TargetMesh->GetNumMaterials(); ++Slot)
                TargetMesh->SetMaterial(Slot, BaseLedMaterial);
        }
        else if (IsClockCubeDisplay(DisplayId))
        {
            if (UMaterialInterface* ClockLedMaterial = LoadObject<UMaterialInterface>(nullptr, ClockCubeLedMaterialPath))
            {
                const int32 MaterialCount = FMath::Max(TargetMesh->GetNumMaterials(), 1);
                for (int32 Slot = 0; Slot < MaterialCount; ++Slot)
                {
                    TargetMesh->SetMaterial(Slot, ClockLedMaterial);
                }
                UE_LOG(
                    LogSportsTwinScoreboard,
                    Display,
                    TEXT("SPORTSTWIN_CLOCK_CUBE_UNLIT_MATERIAL display=%s material=%s slots=%d"),
                    *DisplayId,
                    *ClockLedMaterial->GetName(),
                    MaterialCount);
            }
            else
            {
                UE_LOG(
                    LogSportsTwinScoreboard,
                    Error,
                    TEXT("SPORTSTWIN_CLOCK_CUBE_MATERIAL_MISSING display=%s path=%s"),
                    *DisplayId,
                    ClockCubeLedMaterialPath);
            }
        }

        DisableEmissiveReflections(TargetMesh);
        if (UStaticMeshComponent* StaticMeshTarget = Cast<UStaticMeshComponent>(TargetMesh))
        {
            StaticMeshTarget->SetReverseCulling(bReverseTargetMeshCulling);
        }

        const int32 MaterialCount = TargetMesh->GetNumMaterials();
        for (int32 Slot = 0; Slot < MaterialCount; ++Slot)
        {
            if (UMaterialInstanceDynamic* DynamicInstance = TargetMesh->CreateDynamicMaterialInstance(Slot))
            {
                DynamicMaterials.Add(DynamicInstance);
            }
        }
        ApplyLedMaterialParameters();
    }

    bScoreboardReady = true;
    DrawScoreboard();

    // Web-driven LED surfaces animate in the material and receive frames through
    // delegates, so only clock/scoreboard fallback displays need an actor tick.
    SetActorTickEnabled(bDrawScoreboardFallback);

    UE_LOG(
        LogSportsTwinScoreboard,
        Display,
        TEXT("SPORTSTWIN_SCOREBOARD_READY display=%s targetMesh=%s connected=%s"),
        *DisplayId,
        TargetMesh ? *TargetMesh->GetName() : TEXT("none"),
        bCoreConnected ? TEXT("true") : TEXT("false"));
}

void ASportsTwinScoreboardDisplay::EndPlay(const EEndPlayReason::Type EndPlayReason)
{
    if (RuntimeSubsystem)
    {
        RuntimeSubsystem->OnGameStateUpdated.RemoveDynamic(this, &ASportsTwinScoreboardDisplay::HandleGameStateUpdated);
        RuntimeSubsystem->OnConnectionChanged.RemoveDynamic(this, &ASportsTwinScoreboardDisplay::HandleConnectionChanged);
        RuntimeSubsystem->OnCanvasFrameReceived.RemoveDynamic(this, &ASportsTwinScoreboardDisplay::HandleCanvasFrameReceived);
        RuntimeSubsystem->OnVisualSettingsUpdated.RemoveDynamic(this, &ASportsTwinScoreboardDisplay::HandleVisualSettingsUpdated);
        if (!bIgnoreCanvasFrames && !IsClockCubeDisplay(DisplayId))
        {
            RuntimeSubsystem->UnregisterLedDisplay(DisplayId);
            for (const FString& PanelDisplayId : PanelDisplayIds)
            {
                if (!PanelDisplayId.IsEmpty() && PanelDisplayId != DisplayId)
                {
                    RuntimeSubsystem->UnregisterLedDisplay(PanelDisplayId);
                }
            }
        }
    }
    RuntimeSubsystem = nullptr;
    DynamicMaterials.Reset();
    Super::EndPlay(EndPlayReason);
}

void ASportsTwinScoreboardDisplay::HandleVisualSettingsUpdated(const FSportsTwinVisualSettings& Settings)
{
    SetLedIntensityScale(Settings.LedBrightness);
}

void ASportsTwinScoreboardDisplay::SetLedIntensityScale(const float IntensityScale)
{
    const float ClampedIntensity = FMath::Clamp(IntensityScale, 0.0f, 6000.0f);
    LedIntensityScaleConnected = ClampedIntensity;
    LedIntensityScaleOffline = ClampedIntensity;
    ApplyLedMaterialParameters();
}

void ASportsTwinScoreboardDisplay::Tick(float DeltaSeconds)
{
    Super::Tick(DeltaSeconds);

    ScoreAnimationTime = FMath::Max(0.0f, ScoreAnimationTime - DeltaSeconds);
    TimeSinceLastDraw += DeltaSeconds;

    // A posted program is a persistent still, not a three-second stream.
    // 304 responses deliberately do not upload the same frame again.
    const bool bWebFrameActive = LastWebFrameSeconds > 0.0;
    if (bWebFrameActive)
    {
        bWebFrameWasActive = true;
        return;
    }
    if (bWebFrameWasActive)
    {
        bWebFrameWasActive = false;
        if (bDrawScoreboardFallback)
        {
            DrawScoreboard();
        }
        return;
    }

    if (!bDrawScoreboardFallback)
    {
        return;
    }

    const bool bClockActive = ClockDisplayMode == ESportsTwinClockDisplayMode::ShotClock
        ? CurrentState.bIsShotClockRunning && !CurrentState.bIsFinal
        : ClockDisplayMode == ESportsTwinClockDisplayMode::CubeClock
            ? (CurrentState.bIsRunning || CurrentState.bIsShotClockRunning) && !CurrentState.bIsFinal
            : CurrentState.bIsRunning && !CurrentState.bIsFinal;
    const bool bAnimationActive = ScoreAnimationTime > 0.0f;
    if (bScoreboardReady && (bClockActive || bAnimationActive) && TimeSinceLastDraw >= 1.0f / FMath::Max(RenderRate, 1.0f))
    {
        TimeSinceLastDraw = 0.0f;
        DrawScoreboard();
    }
}

void ASportsTwinScoreboardDisplay::HandleGameStateUpdated(const FSportsTwinGameState& State)
{
    if (State.Revision <= LastAppliedRevision)
    {
        UE_LOG(
            LogSportsTwinScoreboard,
            Verbose,
            TEXT("SPORTSTWIN_SCOREBOARD_STALE revision=%lld (last=%lld)"),
            State.Revision,
            LastAppliedRevision);
        return;
    }

    PreviousHomeScore = CurrentState.HomeScore;
    PreviousAwayScore = CurrentState.AwayScore;
    bHomeScored = State.HomeScore > PreviousHomeScore;
    bAwayScored = State.AwayScore > PreviousAwayScore;
    if (bHomeScored || bAwayScored)
    {
        ScoreAnimationTime = 0.8f;
    }

    LastAppliedRevision = State.Revision;
    StateReceivedMonotonicSeconds = FPlatformTime::Seconds();
    if (State.ServerTimeUtcMs > 0)
    {
        ServerClockOffsetMs =
            static_cast<double>(State.ServerTimeUtcMs) - FPlatformTime::Seconds() * 1000.0;
    }
    CurrentState = State;
    DrawScoreboard();

    UE_LOG(
        LogSportsTwinScoreboard,
        Display,
        TEXT("SPORTSTWIN_SCOREBOARD_STATE revision=%lld home=%d away=%d period=%d clockMs=%lld running=%s"),
        State.Revision,
        State.HomeScore,
        State.AwayScore,
        State.Period,
        State.GameClockMilliseconds,
        State.bIsRunning ? TEXT("true") : TEXT("false"));
}

void ASportsTwinScoreboardDisplay::HandleConnectionChanged(bool bConnected)
{
    bCoreConnected = bConnected;
    ApplyLedMaterialParameters();
    DrawScoreboard();
    UE_LOG(
        LogSportsTwinScoreboard,
        Display,
        TEXT("SPORTSTWIN_SCOREBOARD_CONNECTION %s"),
        bConnected ? TEXT("CONNECTED") : TEXT("OFFLINE"));
}

void ASportsTwinScoreboardDisplay::HandleCanvasFrameReceived(const FString& ReceivedDisplayId, int64 Revision)
{
    if (bIgnoreCanvasFrames)
    {
        return;
    }

    if (ReceivedDisplayId != DisplayId && !PanelDisplayIds.Contains(ReceivedDisplayId))
    {
        return;
    }

    LastWebFrameSeconds = FPlatformTime::Seconds();
    UploadCanvasFrame(ReceivedDisplayId);
    UE_LOG(
        LogSportsTwinScoreboard,
        Verbose,
        TEXT("SPORTSTWIN_SCOREBOARD_CANVAS_FRAME display=%s revision=%lld"),
        *DisplayId,
        Revision);
}

UTextureRenderTarget2D* ASportsTwinScoreboardDisplay::ResolveRenderTarget(const FString& ReceivedDisplayId) const
{
    if (bSplitPanelDisplay && PanelDisplayIds.Num() == PanelRenderTargets.Num())
    {
        const int32 PanelIndex = PanelDisplayIds.IndexOfByKey(ReceivedDisplayId);
        if (PanelIndex != INDEX_NONE)
        {
            return PanelRenderTargets[PanelIndex];
        }
    }
    return ScoreboardRenderTarget;
}

void ASportsTwinScoreboardDisplay::UploadCanvasFrame(const FString& ReceivedDisplayId)
{
    UTextureRenderTarget2D* RenderTarget = ResolveRenderTarget(ReceivedDisplayId);
    if (RuntimeSubsystem == nullptr || RenderTarget == nullptr)
    {
        return;
    }

    const TArray<uint8>* Pixels = RuntimeSubsystem->GetCanvasFramePixels(ReceivedDisplayId);
    if (Pixels == nullptr)
    {
        return;
    }

    const int32 Width = RuntimeSubsystem->GetCanvasFrameWidth(ReceivedDisplayId);
    const int32 Height = RuntimeSubsystem->GetCanvasFrameHeight(ReceivedDisplayId);
    if (Pixels->Num() != Width * Height * 4)
    {
        return;
    }

    const int32 TargetWidth = RenderTarget->SizeX;
    const int32 TargetHeight = RenderTarget->SizeY;
    TArray<uint8> UploadPixels;
    UploadPixels.SetNumUninitialized(TargetWidth * TargetHeight * 4);
    const uint8* Source = Pixels->GetData();
    for (int32 Y = 0; Y < TargetHeight; ++Y)
    {
        const int32 SourceY = FMath::Clamp(
            FMath::FloorToInt((static_cast<float>(Y) + 0.5f) * Height / TargetHeight),
            0,
            Height - 1);
        for (int32 X = 0; X < TargetWidth; ++X)
        {
            const int32 SourceX = FMath::Clamp(
                FMath::FloorToInt((static_cast<float>(X) + 0.5f) * Width / TargetWidth),
                0,
                Width - 1);
            const uint8* SourcePixel = Source + (SourceY * Width + SourceX) * 4;
            uint8* TargetPixel = UploadPixels.GetData() + (Y * TargetWidth + X) * 4;

            // HTTP frames are RGBA8; PF_B8G8R8A8 expects BGRA byte order in memory.
            TargetPixel[0] = SourcePixel[2];
            TargetPixel[1] = SourcePixel[1];
            TargetPixel[2] = SourcePixel[0];
            TargetPixel[3] = SourcePixel[3];
        }
    }
    FTextureRenderTargetResource* RenderTargetResource = RenderTarget->GameThread_GetRenderTargetResource();
    const bool bGenerateMips = RenderTarget->bAutoGenerateMips;
    ENQUEUE_RENDER_COMMAND(SportsTwinUploadCanvasFrame)(
        [RenderTargetResource, UploadPixels = MoveTemp(UploadPixels), TargetWidth, TargetHeight](FRHICommandListImmediate& RHICmdList)
        {
            if (RenderTargetResource == nullptr)
            {
                return;
            }
            FRHITexture* CanvasTextureRHI = RenderTargetResource->GetTexture2DRHI();
            const FUpdateTextureRegion2D Region(0, 0, 0, 0, TargetWidth, TargetHeight);
            RHICmdList.UpdateTexture2D(
                CanvasTextureRHI,
                0,
                Region,
                TargetWidth * 4u,
                UploadPixels.GetData());
        });
    if (bGenerateMips)
    {
        RenderTarget->UpdateResourceImmediate(false);
    }
}

void ASportsTwinScoreboardDisplay::CreateRenderTargetIfNeeded()
{
    if (bSplitPanelDisplay && PanelRenderTargets.Num() > 0)
    {
        for (int32 Index = 0; Index < PanelRenderTargets.Num(); ++Index)
        {
            if (PanelRenderTargets[Index])
            {
                ConfigureCanvasRenderTarget(PanelRenderTargets[Index], CanvasWidth, CanvasHeight, false, true);
                continue;
            }

            PanelRenderTargets[Index] = NewObject<UTextureRenderTarget2D>(
                this,
                *FString::Printf(TEXT("PanelRenderTarget_%d"), Index));
            ConfigureCanvasRenderTarget(PanelRenderTargets[Index], CanvasWidth, CanvasHeight, false, true);
        }
        if (ScoreboardRenderTarget == nullptr)
        {
            ScoreboardRenderTarget = PanelRenderTargets[0];
        }
        return;
    }

    if (ScoreboardRenderTarget)
    {
        ConfigureCanvasRenderTarget(
            ScoreboardRenderTarget,
            CanvasWidth,
            CanvasHeight,
            bScrollMarquee,
            !IsClockCubeDisplay(DisplayId));
        return;
    }

    ScoreboardRenderTarget = NewObject<UTextureRenderTarget2D>(this, TEXT("ScoreboardRenderTarget"));
    ConfigureCanvasRenderTarget(
        ScoreboardRenderTarget,
        CanvasWidth,
        CanvasHeight,
        bScrollMarquee,
        !IsClockCubeDisplay(DisplayId));
}

void ASportsTwinScoreboardDisplay::ResolveTargetMesh()
{
    if (TargetMesh || TargetMeshLabel.IsEmpty())
    {
        return;
    }

    UWorld* World = GetWorld();
    if (World == nullptr)
    {
        return;
    }

    for (TActorIterator<AStaticMeshActor> ActorIt(World); ActorIt; ++ActorIt)
    {
        AStaticMeshActor* Actor = *ActorIt;
        if (Actor && Actor->GetActorLabel() == TargetMeshLabel)
        {
            TargetMesh = Actor->GetStaticMeshComponent();
            return;
        }
    }
}

void ASportsTwinScoreboardDisplay::CreateClockCubeInnerCabinet()
{
    if (ClockCubeInnerCabinet != nullptr)
    {
        return;
    }

    UStaticMeshComponent* SourceMesh = Cast<UStaticMeshComponent>(TargetMesh);
    UStaticMesh* CubeMesh = LoadObject<UStaticMesh>(nullptr, TEXT("/Engine/BasicShapes/Cube.Cube"));
    UMaterialInterface* CabinetMaterial = LoadObject<UMaterialInterface>(
        nullptr,
        TEXT("/Game/Venue/Displays/M_SportsTwin_LED_Backplate.M_SportsTwin_LED_Backplate"));
    if (SourceMesh == nullptr || SourceMesh->GetStaticMesh() == nullptr ||
        CubeMesh == nullptr || CabinetMaterial == nullptr)
    {
        UE_LOG(
            LogSportsTwinScoreboard,
            Error,
            TEXT("SPORTSTWIN_CLOCK_CABINET_FAILED display=%s source=%s cube=%s material=%s"),
            *DisplayId,
            SourceMesh ? TEXT("ok") : TEXT("missing"),
            CubeMesh ? TEXT("ok") : TEXT("missing"),
            CabinetMaterial ? TEXT("ok") : TEXT("missing"));
        return;
    }

    const FBoxSphereBounds LocalBounds = SourceMesh->GetStaticMesh()->GetBounds();
    const FTransform SourceTransform = SourceMesh->GetComponentTransform();
    const FVector InnerLocalSize = LocalBounds.BoxExtent * 2.0f * 0.96f;
    const FVector InnerWorldScale =
        SourceTransform.GetScale3D() * (InnerLocalSize / 100.0f);

    UStaticMeshComponent* Cabinet = NewObject<UStaticMeshComponent>(
        this,
        *FString::Printf(TEXT("ClockCubeInnerCabinet_%s"), *DisplayId));
    AddInstanceComponent(Cabinet);
    Cabinet->SetStaticMesh(CubeMesh);
    Cabinet->SetMaterial(0, CabinetMaterial);
    // The cabinet is solid to the basketball, without changing spectator/player navigation.
    Cabinet->SetCollisionObjectType(ECC_WorldDynamic);
    Cabinet->SetCollisionResponseToAllChannels(ECR_Ignore);
    Cabinet->SetCollisionResponseToChannel(ECC_PhysicsBody, ECR_Block);
    Cabinet->SetCollisionEnabled(ECollisionEnabled::QueryOnly);
    Cabinet->SetCastShadow(true);
    Cabinet->SetMobility(EComponentMobility::Movable);
    Cabinet->SetWorldTransform(FTransform(
        SourceTransform.GetRotation(),
        SourceTransform.TransformPosition(LocalBounds.Origin),
        InnerWorldScale));
    DisableEmissiveReflections(Cabinet);
    Cabinet->RegisterComponent();
    ClockCubeInnerCabinet = Cabinet;

    UE_LOG(
        LogSportsTwinScoreboard,
        Display,
        TEXT("SPORTSTWIN_CLOCK_CABINET_READY display=%s size=(%.1f,%.1f,%.1f)"),
        *DisplayId,
        InnerLocalSize.X,
        InnerLocalSize.Y,
        InnerLocalSize.Z);
}

void ASportsTwinScoreboardDisplay::SetProgramTexture(UTextureRenderTarget2D* Texture)
{
    if (ProgramTexture == Texture) return;
    ProgramTexture = Texture;
    ApplyLedMaterialParameters();
}

void ASportsTwinScoreboardDisplay::ApplyLedMaterialParameters()
{
    if (DynamicMaterials.Num() == 0)
    {
        return;
    }

    for (UMaterialInstanceDynamic* DynamicMaterial : DynamicMaterials)
    {
        if (DynamicMaterial == nullptr)
        {
            continue;
        }

        DynamicMaterial->SetVectorParameterValue(
            TEXT("LogicalResolution"),
            FLinearColor(LogicalResolution.X, LogicalResolution.Y, 0.0f, 0.0f));
        DynamicMaterial->SetVectorParameterValue(
            TEXT("CanvasRegionUv"),
            FLinearColor(0.0f, 0.0f, 1.0f, 1.0f));
        DynamicMaterial->SetScalarParameterValue(TEXT("CanvasRegionUvMaxY"), 1.0f);
        DynamicMaterial->SetScalarParameterValue(TEXT("PanelSplitEnabled"), bSplitPanelDisplay ? 1.0f : 0.0f);
        DynamicMaterial->SetScalarParameterValue(TEXT("PanelAxis"), 0.0f);
        DynamicMaterial->SetScalarParameterValue(TEXT("PanelAxisMin"), 0.0f);
        DynamicMaterial->SetScalarParameterValue(TEXT("PanelAxisSize"), 1.0f);
        DynamicMaterial->SetVectorParameterValue(
            TEXT("DisplayUvBounds"),
            FLinearColor(0.0f, 0.0f, 0.0f, 0.0f));
        DynamicMaterial->SetVectorParameterValue(
            TEXT("DisplayUvSize"),
            FLinearColor(1.0f, 1.0f, 0.0f, 0.0f));
        DynamicMaterial->SetScalarParameterValue(
            TEXT("UseWorldDisplayUv"),
            bUseWorldHorizontalMapping ? 1.0f : 0.0f);
        DynamicMaterial->SetScalarParameterValue(TEXT("WorldDisplayAxis"), 0.0f);
        DynamicMaterial->SetScalarParameterValue(TEXT("WorldDisplayAxisMin"), 0.0f);
        DynamicMaterial->SetScalarParameterValue(TEXT("WorldDisplayAxisSize"), 1.0f);
        DynamicMaterial->SetVectorParameterValue(TEXT("WorldDisplayXYMin"), FLinearColor::Black);
        DynamicMaterial->SetScalarParameterValue(TEXT("WorldDisplayVMin"), 0.0f);
        DynamicMaterial->SetScalarParameterValue(TEXT("WorldDisplayVSize"), 1.0f);
        DynamicMaterial->SetScalarParameterValue(
            TEXT("UseCylindricalDisplayUv"),
            bUseCylindricalMapping ? 1.0f : 0.0f);
        DynamicMaterial->SetVectorParameterValue(TEXT("CylindricalCenter"), FLinearColor::Black);
        DynamicMaterial->SetScalarParameterValue(TEXT("UseCubeFaceUv"), bUseCubeFaceMapping ? 1.0f : 0.0f);
        DynamicMaterial->SetScalarParameterValue(TEXT("RotateDisplayUv180"), bRotateDisplayUv180 ? 1.0f : 0.0f);
        const bool bEffectiveMirrorHorizontal =
            bMirrorDisplayUvHorizontal ||
            DisplayId.Equals(TEXT("cube-led"), ESearchCase::IgnoreCase) ||
            DisplayId.Equals(TEXT("shot-clock-cube"), ESearchCase::IgnoreCase);
        DynamicMaterial->SetScalarParameterValue(
            TEXT("MirrorDisplayUvHorizontal"),
            bEffectiveMirrorHorizontal ? 1.0f : 0.0f);
        DynamicMaterial->SetVectorParameterValue(
            TEXT("CubeFaceAxisBounds"),
            FLinearColor(0.0f, 1.0f, 0.0f, 1.0f));
        DynamicMaterial->SetScalarParameterValue(TEXT("CubeFaceYSize"), 1.0f);
        DynamicMaterial->SetVectorParameterValue(
            TEXT("CubeFaceVerticalBounds"),
            FLinearColor(0.0f, 1.0f, 0.0f, 0.0f));

        if (UStaticMeshComponent* StaticMeshTarget = Cast<UStaticMeshComponent>(TargetMesh))
        {
            const FBoxSphereBounds ComponentBounds = StaticMeshTarget->Bounds;
            if (bUseWorldHorizontalMapping || bUseCylindricalMapping)
            {
                DynamicMaterial->SetScalarParameterValue(
                    TEXT("WorldDisplayVMin"),
                    ComponentBounds.Origin.Z - ComponentBounds.BoxExtent.Z);
                DynamicMaterial->SetScalarParameterValue(
                    TEXT("WorldDisplayVSize"),
                    FMath::Max(ComponentBounds.BoxExtent.Z * 2.0f, 1.0f));
            }
            if (bUseCylindricalMapping)
            {
                DynamicMaterial->SetVectorParameterValue(
                    TEXT("CylindricalCenter"),
                    FLinearColor(ComponentBounds.Origin.X, ComponentBounds.Origin.Y, 0.0f, 0.0f));
            }

            if (UStaticMesh* StaticMesh = StaticMeshTarget->GetStaticMesh())
            {
                if (FStaticMeshRenderData* RenderData = StaticMesh->GetRenderData();
                    RenderData != nullptr && RenderData->LODResources.Num() > 0)
                {
                    const FStaticMeshVertexBuffer& VertexBuffer =
                        RenderData->LODResources[0].VertexBuffers.StaticMeshVertexBuffer;
                    const int32 NumVertices = VertexBuffer.GetNumVertices();
                    FVector2D UvMin(FLT_MAX, FLT_MAX);
                    FVector2D UvMax(-FLT_MAX, -FLT_MAX);
                    for (int32 VertexIndex = 0; VertexIndex < NumVertices; ++VertexIndex)
                    {
                        const FVector2D Uv(VertexBuffer.GetVertexUV(VertexIndex, 0));
                        UvMin.X = FMath::Min(UvMin.X, Uv.X);
                        UvMin.Y = FMath::Min(UvMin.Y, Uv.Y);
                        UvMax.X = FMath::Max(UvMax.X, Uv.X);
                        UvMax.Y = FMath::Max(UvMax.Y, Uv.Y);
                    }

                    const FVector2D UvSize = UvMax - UvMin;
                    if (UvMin.X != FLT_MAX && UvMin.Y != FLT_MAX &&
                        UvSize.X > KINDA_SMALL_NUMBER && UvSize.Y > KINDA_SMALL_NUMBER)
                    {
                        DynamicMaterial->SetVectorParameterValue(
                            TEXT("DisplayUvBounds"),
                            FLinearColor(UvMin.X, UvMin.Y, 0.0f, 0.0f));
                        DynamicMaterial->SetVectorParameterValue(
                            TEXT("DisplayUvSize"),
                            FLinearColor(UvSize.X, UvSize.Y, 0.0f, 0.0f));
                    }

                    if (bUseCubeFaceMapping)
                    {
                        const FPositionVertexBuffer& PositionBuffer =
                            RenderData->LODResources[0].VertexBuffers.PositionVertexBuffer;
                        const FRawStaticIndexBuffer& IndexBuffer = RenderData->LODResources[0].IndexBuffer;
                        const FTransform ComponentTransform = StaticMeshTarget->GetComponentTransform();
                        FBox XNormalFaceBounds(EForceInit::ForceInit);
                        FBox YNormalFaceBounds(EForceInit::ForceInit);

                        for (int32 Index = 0; Index + 2 < IndexBuffer.GetNumIndices(); Index += 3)
                        {
                            const FVector P0 = ComponentTransform.TransformPosition(
                                FVector(PositionBuffer.VertexPosition(IndexBuffer.GetIndex(Index))));
                            const FVector P1 = ComponentTransform.TransformPosition(
                                FVector(PositionBuffer.VertexPosition(IndexBuffer.GetIndex(Index + 1))));
                            const FVector P2 = ComponentTransform.TransformPosition(
                                FVector(PositionBuffer.VertexPosition(IndexBuffer.GetIndex(Index + 2))));
                            const FVector FaceNormal = FVector::CrossProduct(P1 - P0, P2 - P0).GetSafeNormal();
                            const FVector AbsNormal = FaceNormal.GetAbs();
                            if (AbsNormal.Z >= FMath::Max(AbsNormal.X, AbsNormal.Y))
                            {
                                continue;
                            }

                            FBox& FaceBounds = AbsNormal.X >= AbsNormal.Y
                                ? XNormalFaceBounds
                                : YNormalFaceBounds;
                            FaceBounds += P0;
                            FaceBounds += P1;
                            FaceBounds += P2;
                        }

                        const FVector ComponentMin = ComponentBounds.Origin - ComponentBounds.BoxExtent;
                        const FVector ComponentSize = ComponentBounds.BoxExtent * 2.0;
                        const bool bHasXNormalFaces = XNormalFaceBounds.IsValid != 0;
                        const bool bHasYNormalFaces = YNormalFaceBounds.IsValid != 0;
                        const float XMin = bHasYNormalFaces ? YNormalFaceBounds.Min.X : ComponentMin.X;
                        const float XSize = bHasYNormalFaces ? YNormalFaceBounds.GetSize().X : ComponentSize.X;
                        const float YMin = bHasXNormalFaces ? XNormalFaceBounds.Min.Y : ComponentMin.Y;
                        const float YSize = bHasXNormalFaces ? XNormalFaceBounds.GetSize().Y : ComponentSize.Y;
                        float ZMin = ComponentMin.Z;
                        float ZMax = ComponentMin.Z + ComponentSize.Z;
                        if (bHasXNormalFaces || bHasYNormalFaces)
                        {
                            ZMin = FLT_MAX;
                            ZMax = -FLT_MAX;
                            if (bHasXNormalFaces)
                            {
                                ZMin = FMath::Min(ZMin, XNormalFaceBounds.Min.Z);
                                ZMax = FMath::Max(ZMax, XNormalFaceBounds.Max.Z);
                            }
                            if (bHasYNormalFaces)
                            {
                                ZMin = FMath::Min(ZMin, YNormalFaceBounds.Min.Z);
                                ZMax = FMath::Max(ZMax, YNormalFaceBounds.Max.Z);
                            }
                        }

                        DynamicMaterial->SetVectorParameterValue(
                            TEXT("CubeFaceAxisBounds"),
                            FLinearColor(
                                XMin,
                                FMath::Max(XSize, 1.0f),
                                YMin,
                                FMath::Max(YSize, 1.0f)));
                        DynamicMaterial->SetScalarParameterValue(
                            TEXT("CubeFaceYSize"),
                            FMath::Max(YSize, 1.0f));
                        DynamicMaterial->SetVectorParameterValue(
                            TEXT("CubeFaceVerticalBounds"),
                            FLinearColor(ZMin, FMath::Max(ZMax - ZMin, 1.0f), 0.0f, 0.0f));
                    }
                }
            }

            if (bUseWorldHorizontalMapping)
            {
                const FBoxSphereBounds Bounds = ComponentBounds;
                const bool bUseYAxis = Bounds.BoxExtent.Y > Bounds.BoxExtent.X;
                const float AxisMin = bUseYAxis
                    ? Bounds.Origin.Y - Bounds.BoxExtent.Y
                    : Bounds.Origin.X - Bounds.BoxExtent.X;
                const float AxisSize = bUseYAxis
                    ? Bounds.BoxExtent.Y * 2.0f
                    : Bounds.BoxExtent.X * 2.0f;
                DynamicMaterial->SetScalarParameterValue(TEXT("WorldDisplayAxis"), bUseYAxis ? 1.0f : 0.0f);
                DynamicMaterial->SetScalarParameterValue(TEXT("WorldDisplayAxisMin"), AxisMin);
                DynamicMaterial->SetScalarParameterValue(TEXT("WorldDisplayAxisSize"), FMath::Max(AxisSize, 1.0f));
                DynamicMaterial->SetVectorParameterValue(
                    TEXT("WorldDisplayXYMin"),
                    FLinearColor(
                        Bounds.Origin.X - Bounds.BoxExtent.X,
                        Bounds.Origin.Y - Bounds.BoxExtent.Y,
                        0.0f,
                        0.0f));
                DynamicMaterial->SetScalarParameterValue(
                    TEXT("WorldDisplayVMin"),
                    Bounds.Origin.Z - Bounds.BoxExtent.Z);
                DynamicMaterial->SetScalarParameterValue(
                    TEXT("WorldDisplayVSize"),
                    FMath::Max(Bounds.BoxExtent.Z * 2.0f, 1.0f));
            }
        }

        DynamicMaterial->SetVectorParameterValue(
            TEXT("WhiteBalance"),
            FLinearColor(1.0f, 0.96f, 0.91f, 1.0f));
        // The BGRA render targets are sampled in linear space; applying 2.2 again
        // crushes mid-tones and makes an emissive LED wall look like printed vinyl.
        DynamicMaterial->SetScalarParameterValue(TEXT("LedGamma"), WebFrameGamma);
        DynamicMaterial->SetScalarParameterValue(TEXT("EmitterRadius"), 0.4f);
        DynamicMaterial->SetScalarParameterValue(TEXT("SubpixelSpread"), 0.08f);
        float MaterialIntensity = ResolveLedMaterialIntensity(
            bCoreConnected ? LedIntensityScaleConnected : LedIntensityScaleOffline);
        MaterialIntensity *= FMath::Clamp(LedLuminanceCalibration, 0.25f, 4.0f);
        if (IsClockCubeDisplay(DisplayId))
        {
            MaterialIntensity *= ClockCubeIntensityMultiplier;
        }
        DynamicMaterial->SetScalarParameterValue(TEXT("IntensityScale"), MaterialIntensity);
        DynamicMaterial->SetScalarParameterValue(TEXT("PixelGroupSize"), PixelGroupSize);
        DynamicMaterial->SetScalarParameterValue(TEXT("AntiAliasStart"), AntiAliasStart);
        DynamicMaterial->SetScalarParameterValue(TEXT("AntiAliasEnd"), AntiAliasEnd);
        DynamicMaterial->SetScalarParameterValue(TEXT("FarFieldFillRatio"), ResolveFarFieldFillRatio(FarFieldFillRatio));
        DynamicMaterial->SetScalarParameterValue(TEXT("MarqueeEnabled"), bScrollMarquee ? 1.0f : 0.0f);
        const float MarqueeUvPerSecond = MarqueeSpeed / FMath::Max(LogicalResolution.X, 1);
        DynamicMaterial->SetScalarParameterValue(TEXT("MarqueeSpeed"), MarqueeUvPerSecond);

        if (ScoreboardRenderTarget)
        {
            DynamicMaterial->SetTextureParameterValue(TEXT("CanvasTexture"), ProgramTexture ? ProgramTexture.Get() : ScoreboardRenderTarget.Get());
        }

        if (bSplitPanelDisplay && PanelRenderTargets.Num() >= 4)
        {
            DynamicMaterial->SetTextureParameterValue(TEXT("CanvasTextureA1"), PanelRenderTargets[0]);
            DynamicMaterial->SetTextureParameterValue(TEXT("CanvasTextureA2"), PanelRenderTargets[1]);
            DynamicMaterial->SetTextureParameterValue(TEXT("CanvasTextureA3"), PanelRenderTargets[2]);
            DynamicMaterial->SetTextureParameterValue(TEXT("CanvasTextureA4"), PanelRenderTargets[3]);

            if (TargetMesh)
            {
                const FBoxSphereBounds Bounds = TargetMesh->Bounds;
                const bool bUseYAxis = Bounds.BoxExtent.Y > Bounds.BoxExtent.X;
                const float AxisMin = bUseYAxis
                    ? Bounds.Origin.Y - Bounds.BoxExtent.Y
                    : Bounds.Origin.X - Bounds.BoxExtent.X;
                const float AxisSize = bUseYAxis
                    ? Bounds.BoxExtent.Y * 2.0f
                    : Bounds.BoxExtent.X * 2.0f;
                DynamicMaterial->SetScalarParameterValue(TEXT("PanelAxis"), bUseYAxis ? 1.0f : 0.0f);
                DynamicMaterial->SetScalarParameterValue(TEXT("PanelAxisMin"), AxisMin);
                DynamicMaterial->SetScalarParameterValue(TEXT("PanelAxisSize"), FMath::Max(AxisSize, 1.0f));
            }
        }
    }
}

double ASportsTwinScoreboardDisplay::ServerNowMs() const
{
    return FPlatformTime::Seconds() * 1000.0 + ServerClockOffsetMs;
}

double ASportsTwinScoreboardDisplay::GetDisplayClockMilliseconds() const
{
    if (CurrentState.bIsFinal)
    {
        return 0.0;
    }
    if (CurrentState.bIsRunning)
    {
        const double ServerNow = ServerNowMs();
        const double ElapsedMs = FMath::Max(
            0.0,
            ServerNow - static_cast<double>(CurrentState.ServerTimeUtcMs));
        return FMath::Max(0.0, static_cast<double>(CurrentState.GameClockMilliseconds) - ElapsedMs);
    }
    return static_cast<double>(CurrentState.GameClockMilliseconds);
}

double ASportsTwinScoreboardDisplay::GetDisplayShotClockMilliseconds() const
{
    if (CurrentState.bIsFinal)
    {
        return 0.0;
    }
    if (CurrentState.bIsShotClockRunning)
    {
        const double ServerNow = ServerNowMs();
        const double ElapsedMs = FMath::Max(
            0.0,
            ServerNow - static_cast<double>(CurrentState.ServerTimeUtcMs));
        return FMath::Max(0.0, static_cast<double>(CurrentState.ShotClockMilliseconds) - ElapsedMs);
    }
    return static_cast<double>(CurrentState.ShotClockMilliseconds);
}

FString ASportsTwinScoreboardDisplay::FormatClock(double ClockMilliseconds) const
{
    const int64 TotalSeconds = FMath::Max<int64>(0, FMath::RoundToInt64(ClockMilliseconds / 1000.0));
    const int64 Minutes = TotalSeconds / 60;
    const int64 Seconds = TotalSeconds % 60;
    return FString::Printf(TEXT("%02lld:%02lld"), Minutes, Seconds);
}

void ASportsTwinScoreboardDisplay::DrawSevenSegmentText(
    FCanvas& Canvas,
    const FString& Text,
    float CenterX,
    float TopY,
    float DigitWidth,
    float DigitHeight,
    float SegmentThickness,
    const FLinearColor& Color)
{
    const float ColonWidth = DigitWidth * 0.34f;
    const float Spacing = SegmentThickness * 0.9f;
    float TotalWidth = 0.0f;
    for (const TCHAR Character : Text)
    {
        TotalWidth += Character == TEXT(':') ? ColonWidth : DigitWidth;
        TotalWidth += Spacing;
    }
    TotalWidth = FMath::Max(0.0f, TotalWidth - Spacing);

    auto DrawSegment = [&Canvas, &Color](const float X, const float Y, const float Width, const float Height)
    {
        FCanvasTileItem Segment(FVector2D(X, Y), FVector2D(Width, Height), Color);
        Segment.BlendMode = SE_BLEND_Translucent;
        Canvas.DrawItem(Segment);
    };

    auto DrawDigit = [&DrawSegment, DigitWidth, DigitHeight, SegmentThickness](const int32 Digit, const float X, const float Y)
    {
        static constexpr uint8 DigitSegments[] = {
            0x3F, 0x06, 0x5B, 0x4F, 0x66, 0x6D, 0x7D, 0x07, 0x7F, 0x6F
        };
        const uint8 Segments = Digit >= 0 && Digit <= 9 ? DigitSegments[Digit] : 0;
        const float HalfHeight = DigitHeight * 0.5f;
        const float HorizontalWidth = DigitWidth - SegmentThickness * 2.0f;
        const float VerticalHeight = HalfHeight - SegmentThickness * 1.15f;
        const auto DrawIfEnabled = [&DrawSegment, Segments](const uint8 Mask, const float SX, const float SY, const float SW, const float SH)
        {
            if ((Segments & Mask) != 0)
            {
                DrawSegment(SX, SY, SW, SH);
            }
        };

        DrawIfEnabled(0x01, X + SegmentThickness, Y, HorizontalWidth, SegmentThickness);
        DrawIfEnabled(0x02, X + DigitWidth - SegmentThickness, Y + SegmentThickness, SegmentThickness, VerticalHeight);
        DrawIfEnabled(0x04, X + DigitWidth - SegmentThickness, Y + HalfHeight + SegmentThickness * 0.15f, SegmentThickness, VerticalHeight);
        DrawIfEnabled(0x08, X + SegmentThickness, Y + DigitHeight - SegmentThickness, HorizontalWidth, SegmentThickness);
        DrawIfEnabled(0x10, X, Y + HalfHeight + SegmentThickness * 0.15f, SegmentThickness, VerticalHeight);
        DrawIfEnabled(0x20, X, Y + SegmentThickness, SegmentThickness, VerticalHeight);
        DrawIfEnabled(0x40, X + SegmentThickness, Y + HalfHeight - SegmentThickness * 0.5f, HorizontalWidth, SegmentThickness);
    };

    float CursorX = CenterX - TotalWidth * 0.5f;
    for (const TCHAR Character : Text)
    {
        if (Character == TEXT(':'))
        {
            const float DotSize = SegmentThickness * 1.1f;
            const float DotX = CursorX + (ColonWidth - DotSize) * 0.5f;
            DrawSegment(DotX, TopY + DigitHeight * 0.31f, DotSize, DotSize);
            DrawSegment(DotX, TopY + DigitHeight * 0.69f - DotSize, DotSize, DotSize);
            CursorX += ColonWidth + Spacing;
            continue;
        }

        if (Character == TEXT('-'))
        {
            DrawSegment(CursorX + SegmentThickness, TopY + DigitHeight * .5f - SegmentThickness * .5f,
                DigitWidth - SegmentThickness * 2.f, SegmentThickness);
            CursorX += DigitWidth + Spacing;
            continue;
        }

        DrawDigit(FChar::IsDigit(Character) ? Character - TEXT('0') : -1, CursorX, TopY);
        CursorX += DigitWidth + Spacing;
    }
}

void ASportsTwinScoreboardDisplay::DrawTextCentered(
    FCanvas& Canvas,
    const FString& Text,
    UFont* Font,
    float Scale,
    float X,
    float Y,
    const FLinearColor& Color)
{
    if (Font == nullptr)
    {
        return;
    }

    int32 TextWidth = 0;
    int32 TextHeight = 0;
    Font->GetStringHeightAndWidth(Text, TextHeight, TextWidth);

    FCanvasTextItem Item(
        FVector2D(X - TextWidth * Scale * 0.5f, Y),
        FText::FromString(Text),
        Font,
        Color);
    Item.Scale = FVector2D(Scale, Scale);
    Item.FontRenderInfo.bEnableShadow = true;
    Item.EnableShadow(FLinearColor(0.0f, 0.0f, 0.0f, 0.85f), FVector2D(3.0f, 3.0f));
    Canvas.DrawItem(Item);
}

void ASportsTwinScoreboardDisplay::DrawScoreboard()
{
    if (!bDrawScoreboardFallback || LastWebFrameSeconds > 0.0)
    {
        return;
    }

    UTextureRenderTarget2D* RenderTarget = ScoreboardRenderTarget;
    if (RenderTarget == nullptr || RenderTarget->GameThread_GetRenderTargetResource() == nullptr)
    {
        return;
    }

    FCanvas Canvas(
        RenderTarget->GameThread_GetRenderTargetResource(),
        nullptr,
        FGameTime(),
        GMaxRHIFeatureLevel);
    Canvas.Clear(FLinearColor::Black);

    UFont* BigFont = GEngine ? GEngine->GetLargeFont() : nullptr;
    UFont* SmallFont = GEngine ? GEngine->GetMediumFont() : nullptr;

    const float W = static_cast<float>(RenderTarget->SizeX);
    const float H = static_cast<float>(RenderTarget->SizeY);

    if (ClockDisplayMode == ESportsTwinClockDisplayMode::CubeClock)
    {
        const double GameClockMs = GetDisplayClockMilliseconds();
        const int64 TotalCentiseconds = FMath::Max<int64>(0, FMath::FloorToInt64(GameClockMs / 10.0));
        const int64 ClockMinutes = (TotalCentiseconds / 6000) % 100;
        const int64 ClockSeconds = (TotalCentiseconds / 100) % 60;
        const int64 ClockCentiseconds = TotalCentiseconds % 100;
        const FString GameClockText = FString::Printf(
            TEXT("%02lld:%02lld:%02lld"), ClockMinutes, ClockSeconds, ClockCentiseconds);
        const int64 ShotSeconds = FMath::Max<int64>(0, FMath::CeilToInt64(GetDisplayShotClockMilliseconds() / 1000.0));
        const bool bShotUrgent = ShotSeconds <= 5 && CurrentState.bIsShotClockRunning;

        DrawSevenSegmentText(
            Canvas,
            GameClockText,
            W * 0.5f,
            H * 0.12f,
            W * 0.075f,
            H * 0.18f,
            FMath::Max(6.0f, H * 0.024f),
            FLinearColor(1.0f, 0.72f, 0.08f));
        DrawSevenSegmentText(
            Canvas,
            CurrentState.bShotClockAvailable ? FString::Printf(TEXT("%02lld"), ShotSeconds) : TEXT("--"),
            W * 0.5f,
            H * 0.39f,
            W * 0.245f,
            H * 0.48f,
            FMath::Max(10.0f, H * 0.035f),
            bShotUrgent ? FLinearColor(1.0f, 0.04f, 0.01f) : FLinearColor(1.0f, 0.12f, 0.02f));
        Canvas.Flush_GameThread();
        return;
    }

    if (ClockDisplayMode != ESportsTwinClockDisplayMode::Scoreboard)
    {
        const bool bShotClock = ClockDisplayMode == ESportsTwinClockDisplayMode::ShotClock;
        const double RemainingMs = bShotClock
            ? GetDisplayShotClockMilliseconds()
            : GetDisplayClockMilliseconds();
        const FString ClockText = bShotClock
            ? (CurrentState.bShotClockAvailable ? FString::Printf(TEXT("%02lld"), FMath::Max<int64>(0, FMath::CeilToInt64(RemainingMs / 1000.0))) : TEXT("--"))
            : FormatClock(RemainingMs);
        const bool bUrgent = bShotClock
            ? RemainingMs <= 5000.0 && CurrentState.bIsShotClockRunning
            : RemainingMs <= 60000.0 && CurrentState.bIsRunning;
        const FLinearColor ClockColor = bUrgent
            ? FLinearColor(1.0f, 0.06f, 0.02f)
            : (bShotClock ? FLinearColor(1.0f, 0.14f, 0.03f) : FLinearColor(1.0f, 0.55f, 0.08f));
        const float Scale = bShotClock
            ? FMath::Max(1.0f, FMath::Min(W, H) / 82.0f)
            : FMath::Max(1.0f, FMath::Min(W / 3.4f, H) / 56.0f);
        DrawTextCentered(Canvas, ClockText, BigFont, Scale, W * 0.5f, H * 0.18f, ClockColor);
        Canvas.Flush_GameThread();
        return;
    }

    FString PeriodText = FString::Printf(TEXT("P%d"), CurrentState.Period);
    DrawTextCentered(Canvas, PeriodText, SmallFont, 2.5f, W * 0.5f, 18.0f, FLinearColor(0.85f, 0.9f, 1.0f));

    FString StatusText;
    FLinearColor StatusColor;
    if (!bCoreConnected)
    {
        StatusText = TEXT("OFFLINE");
        StatusColor = FLinearColor(1.0f, 0.25f, 0.2f);
    }
    else if (CurrentState.bIsTrackingReplay)
    {
        StatusText = TEXT("REPLAY");
        StatusColor = FLinearColor(0.3f, 0.8f, 1.0f);
    }
    else if (CurrentState.bIsFinal)
    {
        StatusText = TEXT("FINAL");
        StatusColor = FLinearColor(1.0f, 0.85f, 0.3f);
    }
    else if (CurrentState.bIsRunning)
    {
        StatusText = TEXT("RUNNING");
        StatusColor = FLinearColor(0.3f, 1.0f, 0.45f);
    }
    else
    {
        StatusText = TEXT("STOPPED");
        StatusColor = FLinearColor(1.0f, 0.55f, 0.2f);
    }
    DrawTextCentered(Canvas, StatusText, SmallFont, 2.0f, W * 0.5f, H - 60.0f, StatusColor);

    const float PulseRatio = ScoreAnimationTime / 0.8f;
    const float PulseScale = 1.0f + 0.35f * PulseRatio;
    const FLinearColor PulseColor = FLinearColor::LerpUsingHSV(
        FLinearColor(1.0f, 0.85f, 0.3f),
        FLinearColor(1.0f, 1.0f, 1.0f),
        PulseRatio);

    DrawTextCentered(Canvas, TEXT("HOME"), SmallFont, 2.5f, W * 0.25f, 90.0f, FLinearColor(0.9f, 0.9f, 0.9f));
    const FLinearColor HomeColor = bHomeScored ? PulseColor : FLinearColor::White;
    const float HomeScale = 7.0f * (bHomeScored ? PulseScale : 1.0f);
    DrawTextCentered(
        Canvas,
        CurrentState.bScoresAvailable ? FString::Printf(TEXT("%d"), CurrentState.HomeScore) : TEXT("--"),
        BigFont,
        HomeScale,
        W * 0.25f,
        200.0f,
        HomeColor);

    DrawTextCentered(Canvas, TEXT("AWAY"), SmallFont, 2.5f, W * 0.75f, 90.0f, FLinearColor(0.9f, 0.9f, 0.9f));
    const FLinearColor AwayColor = bAwayScored ? PulseColor : FLinearColor::White;
    const float AwayScale = 7.0f * (bAwayScored ? PulseScale : 1.0f);
    DrawTextCentered(
        Canvas,
        CurrentState.bScoresAvailable ? FString::Printf(TEXT("%d"), CurrentState.AwayScore) : TEXT("--"),
        BigFont,
        AwayScale,
        W * 0.75f,
        200.0f,
        AwayColor);

    const FLinearColor ClockColor = (GetDisplayClockMilliseconds() <= 10000.0 && CurrentState.bIsRunning)
        ? FLinearColor(1.0f, 0.3f, 0.25f)
        : FLinearColor::White;
    DrawTextCentered(
        Canvas,
        FormatClock(GetDisplayClockMilliseconds()),
        BigFont,
        5.5f,
        W * 0.5f,
        220.0f,
        ClockColor);

    const int64 ShotSeconds = FMath::Max<int64>(0, FMath::CeilToInt64(GetDisplayShotClockMilliseconds() / 1000.0));
    const FLinearColor ShotClockColor = (ShotSeconds <= 5 && CurrentState.bIsRunning && !CurrentState.bIsFinal)
        ? FLinearColor(1.0f, 0.35f, 0.2f)
        : FLinearColor(1.0f, 0.78f, 0.25f);
    DrawTextCentered(
        Canvas,
        CurrentState.bShotClockAvailable ? FString::Printf(TEXT("%02lld"), ShotSeconds) : TEXT("--"),
        BigFont,
        4.0f,
        W * 0.5f,
        420.0f,
        ShotClockColor);

    Canvas.Flush_GameThread();
}
