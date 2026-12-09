#include "SportsTwinCameraDirectorActor.h"
#include "SportsTwinScoreboardDisplay.h"
#include "SportsTwinRuntimeSubsystem.h"

#include "Camera/CameraActor.h"
#include "Camera/CameraComponent.h"
#include "CineCameraActor.h"
#include "CineCameraComponent.h"
#include "Components/SceneCaptureComponent2D.h"
#include "Dom/JsonObject.h"
#include "Engine/TextureRenderTarget2D.h"
#include "Engine/Canvas.h"
#include "Kismet/KismetRenderingLibrary.h"
#include "Engine/World.h"
#include "Engine/GameInstance.h"
#include "EngineUtils.h"
#include "Camera/PlayerCameraManager.h"
#include "GameFramework/PlayerController.h"
#include "GenericPlatform/GenericPlatformHttp.h"
#include "HttpModule.h"
#include "IImageWrapper.h"
#include "IImageWrapperModule.h"
#include "Interfaces/IHttpRequest.h"
#include "Interfaces/IHttpResponse.h"
#include "IPixelStreaming2Module.h"
#include "IPixelStreaming2Streamer.h"
#include "Misc/DateTime.h"
#include "Misc/Timespan.h"
#include "Modules/ModuleManager.h"
#include "PixelStreaming2Servers.h"
#include "PixelStreaming2VideoProducers.h"
#include "RHICommandList.h"
#include "Serialization/JsonSerializer.h"
#include "Serialization/JsonWriter.h"
#include "UnrealClient.h"

DEFINE_LOG_CATEGORY_STATIC(LogSportsTwinDirector, Log, All);

namespace SportsTwinDirectorDefaults
{
    static const FString MainCameraId = TEXT("cam-ue-main");
    static constexpr int32 MultiviewColumns = 2;
    static constexpr int32 MultiviewRows = 3;
    static constexpr int32 MultiviewInputCount = MultiviewColumns * MultiviewRows;
    // 15% more capture brightness, expressed as exposure value: log2(1.15).
    // This is applied only to SceneCapture outputs, leaving the player viewport
    // and the lighting authored in the level unchanged.
    static constexpr float CameraCaptureExposureCompensationEv = 0.20163386f;

    struct FCameraPreset
    {
        const TCHAR* Id;
        const TCHAR* Name;
        const TCHAR* Lens;
        FVector Location;
        FVector LookAt;
        float FocalLengthMm;
    };

    static const FCameraPreset Cameras[] =
    {
        {TEXT("cam-ue-wide"), TEXT("UE5 广角"), TEXT("24mm"), FVector(0.0, -1900.0, 950.0), FVector::ZeroVector, 24.0f},
        {TEXT("cam-ue-close"), TEXT("UE5 近景"), TEXT("85mm"), FVector(-800.0, -1050.0, 320.0), FVector(-250.0, 0.0, 140.0), 50.0f},
        {TEXT("cam-ue-baseline"), TEXT("UE5 底线"), TEXT("35mm"), FVector(-1900.0, 0.0, 520.0), FVector::ZeroVector, 35.0f},
        {TEXT("cam-ue-top"), TEXT("UE5 俯视"), TEXT("16mm"), FVector(0.0, 0.0, 3000.0), FVector::ZeroVector, 16.0f},
        {TEXT("cam-ue-sideline"), TEXT("UE5 对侧边线"), TEXT("35mm"), FVector(0.0, 1900.0, 760.0), FVector::ZeroVector, 35.0f}
    };

    void ConfigureCapture(USceneCaptureComponent2D* Capture)
    {
        if (!Capture)
        {
            return;
        }

        Capture->bCaptureEveryFrame = false;
        Capture->bCaptureOnMovement = false;
        Capture->bAlwaysPersistRenderingState = true;
        Capture->CaptureSource = ESceneCaptureSource::SCS_FinalColorLDR;
    }

    void ApplyCameraPostProcess(USceneCaptureComponent2D* Capture, const UCameraComponent* Camera)
    {
        if (!Capture)
        {
            return;
        }

        Capture->PostProcessSettings = Camera
            ? Camera->PostProcessSettings
            : FPostProcessSettings();
        Capture->PostProcessSettings.bOverride_AutoExposureBias = true;
        Capture->PostProcessSettings.AutoExposureBias += CameraCaptureExposureCompensationEv;
        Capture->PostProcessBlendWeight = 1.0f;
    }
}

ASportsTwinCameraDirectorActor::ASportsTwinCameraDirectorActor()
{
    PrimaryActorTick.bCanEverTick = true;
    PrimaryActorTick.TickInterval = 0.0f;
}

void ASportsTwinCameraDirectorActor::BeginPlay()
{
    Super::BeginPlay();
    ServerUrl.RemoveFromEnd(TEXT("/"));
    // One host endpoint for camera commands, display frames and scene state.
    if (UGameInstance* Instance = GetGameInstance())
        if (USportsTwinRuntimeSubsystem* Bridge = Instance->GetSubsystem<USportsTwinRuntimeSubsystem>())
            Bridge->SetServerUrl(ServerUrl);
    ProgramLedWidth = FMath::Clamp(ProgramLedWidth, 16, 4096);
    ProgramLedHeight = FMath::Clamp(ProgramLedHeight, 16, 4096);
    // Migrate actors saved with the former per-tile default. Explicit custom sizes remain untouched.
    if (MonitorWidth == 480 && MonitorHeight == 270)
    {
        MonitorWidth = 640;
        MonitorHeight = 360;
    }
    MonitorWidth = FMath::Clamp(MonitorWidth, 320, 1920);
    MonitorHeight = FMath::Clamp(MonitorHeight, 180, 1080);
    ProgramWidth = FMath::Clamp(ProgramWidth, 640, 3840);
    ProgramHeight = FMath::Clamp(ProgramHeight, 360, 2160);
    SetupCameras();
    SetupProgramOutput();
    RegisterMainCamera();
    CurrentProgramCameraId = SportsTwinDirectorDefaults::MainCameraId;
    StartPixelStreaming();
    UE_LOG(LogSportsTwinDirector, Display, TEXT("SPORTSTWIN_DIRECTOR_BRIDGE_READY cameras=%d server=%s"), CameraBindings.Num(), *ServerUrl);
}

void ASportsTwinCameraDirectorActor::EndPlay(const EEndPlayReason::Type EndPlayReason)
{
    bDirectorRequestInFlight = false;
    bProgramLedRequestInFlight = false;
    ApplyProgramLed(false);
    StopPixelStreaming();
    CameraBindings.Reset();
    Super::EndPlay(EndPlayReason);
}

void ASportsTwinCameraDirectorActor::Tick(const float DeltaSeconds)
{
    Super::Tick(DeltaSeconds);

    if (!bPixelStreamingStarted)
    {
        TimeUntilPixelStreamingRetry -= DeltaSeconds;
        if (TimeUntilPixelStreamingRetry <= 0.0f)
        {
            TimeUntilPixelStreamingRetry = 1.0f;
            StartPixelStreaming();
        }
    }

    TimeUntilCameraStreamCapture -= DeltaSeconds;
    if (bPixelStreamingStarted && TimeUntilCameraStreamCapture <= 0.0f)
    {
        TimeUntilCameraStreamCapture = 1.0f / FMath::Max(MultiviewStreamFps, 1);
        for (FSportsTwinCameraRuntimeBinding& Binding : CameraBindings)
        {
            if (Binding.Capture)
            {
                Binding.Capture->CaptureScene();
            }
        }
        UpdateMainPreviewCapture();
        UpdateMultiviewCapture();
    }

    TimeUntilProgramCapture -= DeltaSeconds;
    if (TimeUntilProgramCapture <= 0.0f)
    {
        TimeUntilProgramCapture = 1.0f / FMath::Max(ProgramStreamFps, 1);
        UpdateProgramCapture();
        if (bProgramLedEnabled) UpdateProgramLedTexture();
    }

    TimeUntilDirectorPoll -= DeltaSeconds;
    if (TimeUntilDirectorPoll <= 0.0f)
    {
        TimeUntilDirectorPoll = DirectorPollIntervalSeconds;
        PollDirector();
        PollProgramLed();
    }

    TimeUntilPtzPoll -= DeltaSeconds;
    if (TimeUntilPtzPoll <= 0.0f)
    {
        TimeUntilPtzPoll = 0.05f;
        PollPtzCommands();
    }

    TimeUntilNextCapture -= DeltaSeconds;
    if (TimeUntilNextCapture <= 0.0f && CameraBindings.Num() > 0)
    {
        TimeUntilNextCapture = CameraFrameIntervalSeconds / (CameraBindings.Num() + 1);
        CaptureNextCamera();
    }

    TimeUntilStatusPublish -= DeltaSeconds;
    if (TimeUntilStatusPublish <= 0.0f)
    {
        TimeUntilStatusPublish = 1.0f;
        PublishCameraStatuses();
    }
}

void ASportsTwinCameraDirectorActor::SetupProgramOutput()
{
    ProgramCapture = NewObject<USceneCaptureComponent2D>(this, TEXT("SportsTwinProgramCapture"));
    SportsTwinDirectorDefaults::ConfigureCapture(ProgramCapture);
    ProgramCapture->RegisterComponent();

    ProgramRenderTarget = NewObject<UTextureRenderTarget2D>(ProgramCapture, TEXT("SportsTwinProgramRT"));
    ProgramRenderTarget->RenderTargetFormat = ETextureRenderTargetFormat::RTF_RGBA8;
    ProgramRenderTarget->ClearColor = FLinearColor::Black;
    ProgramRenderTarget->bAutoGenerateMips = false;
    ProgramRenderTarget->InitAutoFormat(ProgramWidth, ProgramHeight);
    ProgramRenderTarget->UpdateResourceImmediate(true);
    ProgramCapture->TextureTarget = ProgramRenderTarget;

    MainPreviewCapture = NewObject<USceneCaptureComponent2D>(this, TEXT("SportsTwinMainPreviewCapture"));
    SportsTwinDirectorDefaults::ConfigureCapture(MainPreviewCapture);
    MainPreviewCapture->RegisterComponent();

    MainPreviewRenderTarget = NewObject<UTextureRenderTarget2D>(MainPreviewCapture, TEXT("SportsTwinMainPreviewRT"));
    MainPreviewRenderTarget->RenderTargetFormat = ETextureRenderTargetFormat::RTF_RGBA8;
    MainPreviewRenderTarget->ClearColor = FLinearColor::Black;
    MainPreviewRenderTarget->bAutoGenerateMips = false;
    MainPreviewRenderTarget->InitAutoFormat(MonitorWidth, MonitorHeight);
    MainPreviewRenderTarget->UpdateResourceImmediate(true);
    MainPreviewCapture->TextureTarget = MainPreviewRenderTarget;

    MultiviewRenderTarget = NewObject<UTextureRenderTarget2D>(this, TEXT("SportsTwinMultiviewRT"));
    MultiviewRenderTarget->RenderTargetFormat = ETextureRenderTargetFormat::RTF_RGBA8;
    MultiviewRenderTarget->ClearColor = FLinearColor::Black;
    MultiviewRenderTarget->bAutoGenerateMips = false;
    MultiviewRenderTarget->InitAutoFormat(
        MonitorWidth * SportsTwinDirectorDefaults::MultiviewColumns,
        MonitorHeight * SportsTwinDirectorDefaults::MultiviewRows);
    MultiviewRenderTarget->UpdateResourceImmediate(true);

    UpdateMainPreviewCapture();
    UpdateProgramCapture();
    UpdateMultiviewCapture();
}

void ASportsTwinCameraDirectorActor::SetupCameras()
{
    for (const SportsTwinDirectorDefaults::FCameraPreset& Preset : SportsTwinDirectorDefaults::Cameras)
    {
        ACameraActor* Camera = FindOrCreateCamera(
            Preset.Id,
            Preset.Location,
            Preset.LookAt,
            Preset.FocalLengthMm);
        if (!Camera)
        {
            UE_LOG(LogSportsTwinDirector, Warning, TEXT("SPORTSTWIN_CAMERA_MISSING id=%s"), Preset.Id);
            continue;
        }

        FSportsTwinCameraRuntimeBinding& Binding = CameraBindings.AddDefaulted_GetRef();
        Binding.CameraId = Preset.Id;
        Binding.DisplayName = Preset.Name;
        Binding.Lens = Preset.Lens;
        Binding.Camera = Camera;
        Binding.InitialTransform = Camera->GetActorTransform();
        Binding.InitialFieldOfView = Camera->GetCameraComponent()->FieldOfView;
        if (const ACineCameraActor* CineCamera = Cast<ACineCameraActor>(Camera))
        {
            Binding.InitialFocalLengthMm = CineCamera->GetCineCameraComponent()->CurrentFocalLength;
        }

        const FName CaptureName(*FString::Printf(TEXT("SportsTwinCapture_%s"), Preset.Id));
        Binding.Capture = NewObject<USceneCaptureComponent2D>(Camera, CaptureName);
        Binding.Capture->SetupAttachment(Camera->GetRootComponent());
        Binding.Capture->SetRelativeTransform(FTransform::Identity);
        SportsTwinDirectorDefaults::ConfigureCapture(Binding.Capture);
        SportsTwinDirectorDefaults::ApplyCameraPostProcess(Binding.Capture, Camera->GetCameraComponent());
        Binding.Capture->FOVAngle = Camera->GetCameraComponent()->FieldOfView;
        Binding.Capture->RegisterComponent();

        Binding.RenderTarget = NewObject<UTextureRenderTarget2D>(Binding.Capture, *FString::Printf(TEXT("SportsTwinRT_%s"), Preset.Id));
        Binding.RenderTarget->RenderTargetFormat = ETextureRenderTargetFormat::RTF_RGBA8;
        Binding.RenderTarget->ClearColor = FLinearColor::Black;
        Binding.RenderTarget->bAutoGenerateMips = false;
        Binding.RenderTarget->InitAutoFormat(MonitorWidth, MonitorHeight);
        Binding.RenderTarget->UpdateResourceImmediate(true);
        Binding.Capture->TextureTarget = Binding.RenderTarget;

        RegisterCamera(Binding);
    }
}

ACameraActor* ASportsTwinCameraDirectorActor::FindOrCreateCamera(
    const FString& CameraId,
    const FVector& Location,
    const FVector& LookAt,
    const float FocalLengthMm)
{
    UWorld* World = GetWorld();
    if (!World)
    {
        return nullptr;
    }

    const FName CameraTag(*CameraId);
    for (TActorIterator<ACameraActor> It(World); It; ++It)
    {
        if (It->ActorHasTag(CameraTag) || It->GetName().Contains(CameraId))
        {
            return *It;
        }
    }

    if (!bCreateMissingCameras)
    {
        return nullptr;
    }

    const FRotator Rotation = (LookAt - Location).Rotation();
    FActorSpawnParameters SpawnParameters;
    SpawnParameters.Name = FName(*FString::Printf(TEXT("SportsTwin_%s"), *CameraId));
    SpawnParameters.SpawnCollisionHandlingOverride = ESpawnActorCollisionHandlingMethod::AlwaysSpawn;
    ACineCameraActor* Camera = World->SpawnActor<ACineCameraActor>(Location, Rotation, SpawnParameters);
    if (Camera)
    {
        Camera->Tags.AddUnique(CameraTag);
        Camera->GetCineCameraComponent()->SetCurrentFocalLength(FocalLengthMm);
    }
    return Camera;
}

void ASportsTwinCameraDirectorActor::RegisterCamera(const FSportsTwinCameraRuntimeBinding& Binding)
{
    const TSharedRef<FJsonObject> Json = MakeShared<FJsonObject>();
    Json->SetStringField(TEXT("cameraId"), Binding.CameraId);
    Json->SetStringField(TEXT("name"), Binding.DisplayName);
    Json->SetStringField(TEXT("cameraType"), TEXT("Unreal"));
    Json->SetStringField(TEXT("sourceId"), Binding.CameraId);
    Json->SetStringField(TEXT("lens"), Binding.Lens);
    Json->SetStringField(TEXT("timecodeSource"), TEXT("ue-runtime"));
    Json->SetStringField(TEXT("tallyState"), TEXT("Off"));
    Json->SetBoolField(TEXT("isOnline"), true);
    Json->SetNumberField(TEXT("schemaVersion"), 1);

    const FVector Location = Binding.Camera ? Binding.Camera->GetActorLocation() : FVector::ZeroVector;
    const FRotator Rotation = Binding.Camera ? Binding.Camera->GetActorRotation() : FRotator::ZeroRotator;
    const TSharedRef<FJsonObject> Transform = MakeShared<FJsonObject>();
    Transform->SetNumberField(TEXT("x"), Location.X);
    Transform->SetNumberField(TEXT("y"), Location.Y);
    Transform->SetNumberField(TEXT("z"), Location.Z);
    Transform->SetNumberField(TEXT("pitch"), Rotation.Pitch);
    Transform->SetNumberField(TEXT("yaw"), Rotation.Yaw);
    Transform->SetNumberField(TEXT("roll"), Rotation.Roll);
    Json->SetObjectField(TEXT("transform"), Transform);

    TArray<TSharedPtr<FJsonValue>> Capabilities;
    Capabilities.Add(MakeShared<FJsonValueString>(TEXT("program-switch")));
    Capabilities.Add(MakeShared<FJsonValueString>(TEXT("webrtc-program")));
    Capabilities.Add(MakeShared<FJsonValueString>(TEXT("webrtc-preview")));
    Capabilities.Add(MakeShared<FJsonValueString>(TEXT("monitor-frame")));
    Json->SetArrayField(TEXT("capabilities"), Capabilities);
    PostJson(TEXT("/api/v1/cameras"), Json);
}

void ASportsTwinCameraDirectorActor::RegisterMainCamera()
{
    const TSharedRef<FJsonObject> Json = MakeShared<FJsonObject>();
    Json->SetStringField(TEXT("cameraId"), SportsTwinDirectorDefaults::MainCameraId);
    Json->SetStringField(TEXT("name"), TEXT("UE5 主相机"));
    Json->SetStringField(TEXT("cameraType"), TEXT("Unreal"));
    Json->SetStringField(TEXT("sourceId"), SportsTwinDirectorDefaults::MainCameraId);
    Json->SetStringField(TEXT("lens"), TEXT("Player View"));
    Json->SetStringField(TEXT("timecodeSource"), TEXT("ue-runtime"));
    Json->SetStringField(TEXT("tallyState"), TEXT("Off"));
    Json->SetBoolField(TEXT("isOnline"), true);
    Json->SetNumberField(TEXT("schemaVersion"), 1);

    FVector Location = FVector::ZeroVector;
    FRotator Rotation = FRotator::ZeroRotator;
    if (UWorld* World = GetWorld())
    {
        if (const APlayerController* PlayerController = World->GetFirstPlayerController())
        {
            if (const APlayerCameraManager* CameraManager = PlayerController->PlayerCameraManager)
            {
                Location = CameraManager->GetCameraLocation();
                Rotation = CameraManager->GetCameraRotation();
            }
        }
    }
    const TSharedRef<FJsonObject> Transform = MakeShared<FJsonObject>();
    Transform->SetNumberField(TEXT("x"), Location.X);
    Transform->SetNumberField(TEXT("y"), Location.Y);
    Transform->SetNumberField(TEXT("z"), Location.Z);
    Transform->SetNumberField(TEXT("pitch"), Rotation.Pitch);
    Transform->SetNumberField(TEXT("yaw"), Rotation.Yaw);
    Transform->SetNumberField(TEXT("roll"), Rotation.Roll);
    Json->SetObjectField(TEXT("transform"), Transform);

    TArray<TSharedPtr<FJsonValue>> Capabilities;
    Capabilities.Add(MakeShared<FJsonValueString>(TEXT("program-switch")));
    Capabilities.Add(MakeShared<FJsonValueString>(TEXT("webrtc-preview")));
    Capabilities.Add(MakeShared<FJsonValueString>(TEXT("player-controlled")));
    Json->SetArrayField(TEXT("capabilities"), Capabilities);
    PostJson(TEXT("/api/v1/cameras"), Json);
}

void ASportsTwinCameraDirectorActor::PollDirector()
{
    if (bDirectorRequestInFlight || ServerUrl.IsEmpty())
    {
        return;
    }

    bDirectorRequestInFlight = true;
    const TSharedRef<IHttpRequest, ESPMode::ThreadSafe> Request = FHttpModule::Get().CreateRequest();
    Request->SetURL(BuildUrl(TEXT("/api/v1/media/director")));
    Request->SetVerb(TEXT("GET"));
    Request->SetHeader(TEXT("Accept"), TEXT("application/json"));

    const TWeakObjectPtr<ASportsTwinCameraDirectorActor> WeakThis(this);
    Request->OnProcessRequestComplete().BindLambda(
        [WeakThis](FHttpRequestPtr, const FHttpResponsePtr Response, const bool bSucceeded)
        {
            if (!WeakThis.IsValid())
            {
                return;
            }

            ASportsTwinCameraDirectorActor* Self = WeakThis.Get();
            Self->bDirectorRequestInFlight = false;
            if (!bSucceeded || !Response.IsValid() || !EHttpResponseCodes::IsOk(Response->GetResponseCode()))
            {
                return;
            }

            TSharedPtr<FJsonObject> Json;
            const TSharedRef<TJsonReader<>> Reader = TJsonReaderFactory<>::Create(Response->GetContentAsString());
            if (!FJsonSerializer::Deserialize(Reader, Json) || !Json.IsValid())
            {
                return;
            }

            double RevisionValue = 0.0;
            Json->TryGetNumberField(TEXT("revision"), RevisionValue);
            const int64 Revision = static_cast<int64>(RevisionValue);
            if (Revision == Self->LastDirectorRevision)
            {
                return;
            }

            FString Program;
            FString Preview;
            FString TransitionKind = TEXT("cut");
            double DurationValue = 0.0;
            Json->TryGetStringField(TEXT("currentProgram"), Program);
            Json->TryGetStringField(TEXT("currentPreview"), Preview);
            Json->TryGetStringField(TEXT("transitionKind"), TransitionKind);
            Json->TryGetNumberField(TEXT("transitionDurationMs"), DurationValue);

            Self->LastDirectorRevision = Revision;
            Self->ApplyPreviewCamera(Preview);
            Self->ApplyProgramCamera(Program, TransitionKind, static_cast<int64>(DurationValue));
        });

    if (!Request->ProcessRequest())
    {
        bDirectorRequestInFlight = false;
    }
}

void ASportsTwinCameraDirectorActor::PollProgramLed()
{
    if (bProgramLedRequestInFlight) return;
    bProgramLedRequestInFlight = true;
    const TSharedRef<IHttpRequest, ESPMode::ThreadSafe> Request = FHttpModule::Get().CreateRequest();
    Request->SetURL(BuildUrl(TEXT("/api/v1/media/director/program-led")));
    Request->SetVerb(TEXT("GET"));
    Request->SetHeader(TEXT("Accept"), TEXT("application/json"));
    const TWeakObjectPtr<ASportsTwinCameraDirectorActor> WeakThis(this);
    Request->OnProcessRequestComplete().BindLambda([WeakThis](FHttpRequestPtr, const FHttpResponsePtr Response, bool bSucceeded)
    {
        if (!WeakThis.IsValid()) return;
        auto* Self = WeakThis.Get();
        Self->bProgramLedRequestInFlight = false;
        if (!bSucceeded || !Response.IsValid() || !EHttpResponseCodes::IsOk(Response->GetResponseCode())) return;
        TSharedPtr<FJsonObject> Json;
        const auto Reader = TJsonReaderFactory<>::Create(Response->GetContentAsString());
        if (!FJsonSerializer::Deserialize(Reader, Json) || !Json.IsValid()) return;
        bool bEnabled = false;
        FString DisplayId;
        if (Json->TryGetBoolField(TEXT("enabled"), bEnabled) && Json->TryGetStringField(TEXT("displayId"), DisplayId)
            && DisplayId.Equals(Self->ProgramLedTargetDisplayId, ESearchCase::IgnoreCase))
            Self->ApplyProgramLed(bEnabled);
    });
    if (!Request->ProcessRequest()) bProgramLedRequestInFlight = false;
}

void ASportsTwinCameraDirectorActor::ApplyProgramLed(bool bEnabled)
{
    if (!bEnabled)
    {
        if (auto* Display = ProgramLedDisplay.Get())
        {
            Display->SetProgramTexture(nullptr);
            if (bProgramLedOwnsHiddenComponent && ProgramCapture && Display->TargetMesh)
                ProgramCapture->HiddenComponents.Remove(Display->TargetMesh.Get());
        }
        ProgramLedDisplay.Reset();
        bProgramLedEnabled = false;
        bProgramLedOwnsHiddenComponent = false;
        return;
    }
    if (!ProgramLedDisplay.IsValid())
    {
        for (TActorIterator<ASportsTwinScoreboardDisplay> It(GetWorld()); It; ++It)
            if (It->DisplayId.Equals(ProgramLedTargetDisplayId, ESearchCase::IgnoreCase))
            { ProgramLedDisplay = *It; break; }
    }
    auto* Display = ProgramLedDisplay.Get();
    if (!Display || !ProgramRenderTarget || !ProgramCapture) return;
    if (!ProgramLedRenderTarget)
    {
        ProgramLedRenderTarget = NewObject<UTextureRenderTarget2D>(this, TEXT("SportsTwinProgramLedRT"));
        ProgramLedRenderTarget->RenderTargetFormat = ETextureRenderTargetFormat::RTF_RGBA8;
        ProgramLedRenderTarget->ClearColor = FLinearColor::Black;
        ProgramLedRenderTarget->bAutoGenerateMips = false;
        ProgramLedRenderTarget->InitAutoFormat(ProgramLedWidth, ProgramLedHeight);
        ProgramLedRenderTarget->UpdateResourceImmediate(true);
    }
    // Do not let the screen display feed back into the Program capture.
    if (Display->TargetMesh && !ProgramCapture->HiddenComponents.Contains(Display->TargetMesh.Get()))
    {
        ProgramCapture->HideComponent(Display->TargetMesh.Get());
        bProgramLedOwnsHiddenComponent = true;
    }
    Display->SetProgramTexture(ProgramLedRenderTarget);
    bProgramLedEnabled = true;
}

void ASportsTwinCameraDirectorActor::UpdateProgramLedTexture()
{
    if (!ProgramLedRenderTarget || !ProgramRenderTarget) return;
    // Draw the GPU texture into a square LED canvas. Preserve aspect ratio
    // with black bars; no pixel readback or browser decoding is involved.
    UKismetRenderingLibrary::ClearRenderTarget2D(this, ProgramLedRenderTarget, FLinearColor::Black);
    UCanvas* Canvas = nullptr;
    FVector2D Size;
    FDrawToRenderTargetContext Context;
    UKismetRenderingLibrary::BeginDrawCanvasToRenderTarget(this, ProgramLedRenderTarget, Canvas, Size, Context);
    if (Canvas && ProgramWidth > 0 && ProgramHeight > 0)
    {
        const float Scale = FMath::Min(Size.X / ProgramWidth, Size.Y / ProgramHeight);
        const FVector2D ImageSize(ProgramWidth * Scale, ProgramHeight * Scale);
        Canvas->K2_DrawTexture(ProgramRenderTarget, (Size - ImageSize) * .5f, ImageSize,
            FVector2D::ZeroVector, FVector2D::UnitVector, FLinearColor::White, BLEND_Opaque);
    }
    UKismetRenderingLibrary::EndDrawCanvasToRenderTarget(this, Context);
}

void ASportsTwinCameraDirectorActor::ApplyPreviewCamera(const FString& CameraId)
{
    if (CameraId == CurrentPreviewCameraId)
    {
        return;
    }

    CurrentPreviewCameraId = CameraId;
}

void ASportsTwinCameraDirectorActor::PollPtzCommands()
{
    if (bPtzRequestInFlight || ServerUrl.IsEmpty())
    {
        return;
    }

    bPtzRequestInFlight = true;
    const TSharedRef<IHttpRequest, ESPMode::ThreadSafe> Request = FHttpModule::Get().CreateRequest();
    Request->SetURL(BuildUrl(FString::Printf(
        TEXT("/api/v1/cameras/ptz/commands?afterRevision=%lld"),
        LastPtzRevision)));
    Request->SetVerb(TEXT("GET"));
    Request->SetHeader(TEXT("Accept"), TEXT("application/json"));

    const TWeakObjectPtr<ASportsTwinCameraDirectorActor> WeakThis(this);
    Request->OnProcessRequestComplete().BindLambda(
        [WeakThis](FHttpRequestPtr, const FHttpResponsePtr Response, const bool bSucceeded)
        {
            if (!WeakThis.IsValid())
            {
                return;
            }
            ASportsTwinCameraDirectorActor* Self = WeakThis.Get();
            Self->bPtzRequestInFlight = false;
            if (!bSucceeded || !Response.IsValid() || !EHttpResponseCodes::IsOk(Response->GetResponseCode()))
            {
                return;
            }

            TArray<TSharedPtr<FJsonValue>> Commands;
            const TSharedRef<TJsonReader<>> Reader = TJsonReaderFactory<>::Create(Response->GetContentAsString());
            if (!FJsonSerializer::Deserialize(Reader, Commands))
            {
                return;
            }

            for (const TSharedPtr<FJsonValue>& Value : Commands)
            {
                const TSharedPtr<FJsonObject> Json = Value.IsValid() ? Value->AsObject() : nullptr;
                if (!Json.IsValid())
                {
                    continue;
                }
                double Revision = 0.0;
                double Pan = 0.0;
                double Tilt = 0.0;
                double Zoom = 0.0;
                bool bReset = false;
                FString CameraId;
                Json->TryGetNumberField(TEXT("revision"), Revision);
                Json->TryGetStringField(TEXT("cameraId"), CameraId);
                Json->TryGetNumberField(TEXT("panDeltaDegrees"), Pan);
                Json->TryGetNumberField(TEXT("tiltDeltaDegrees"), Tilt);
                Json->TryGetNumberField(TEXT("zoomDeltaMm"), Zoom);
                Json->TryGetBoolField(TEXT("reset"), bReset);
                Self->LastPtzRevision = FMath::Max(Self->LastPtzRevision, static_cast<int64>(Revision));
                Self->ApplyPtzCommand(CameraId, Pan, Tilt, Zoom, bReset);
            }
        });

    if (!Request->ProcessRequest())
    {
        bPtzRequestInFlight = false;
    }
}

void ASportsTwinCameraDirectorActor::ApplyPtzCommand(
    const FString& CameraId,
    const double PanDeltaDegrees,
    const double TiltDeltaDegrees,
    const double ZoomDeltaMm,
    const bool bReset)
{
    FSportsTwinCameraRuntimeBinding* Binding = FindBinding(CameraId);
    if (!Binding || !Binding->Camera)
    {
        return;
    }

    if (bReset)
    {
        Binding->Camera->SetActorTransform(Binding->InitialTransform);
        if (ACineCameraActor* CineCamera = Cast<ACineCameraActor>(Binding->Camera))
        {
            CineCamera->GetCineCameraComponent()->SetCurrentFocalLength(Binding->InitialFocalLengthMm);
        }
        else
        {
            Binding->Camera->GetCameraComponent()->SetFieldOfView(Binding->InitialFieldOfView);
        }
        return;
    }

    FRotator Rotation = Binding->Camera->GetActorRotation();
    Rotation.Yaw = FRotator::NormalizeAxis(Rotation.Yaw + static_cast<float>(PanDeltaDegrees));
    Rotation.Pitch = FMath::Clamp(
        FRotator::NormalizeAxis(Rotation.Pitch + static_cast<float>(TiltDeltaDegrees)),
        -89.0f,
        89.0f);
    Binding->Camera->SetActorRotation(Rotation);

    if (!FMath::IsNearlyZero(ZoomDeltaMm))
    {
        if (ACineCameraActor* CineCamera = Cast<ACineCameraActor>(Binding->Camera))
        {
            UCineCameraComponent* CineComponent = CineCamera->GetCineCameraComponent();
            CineComponent->SetCurrentFocalLength(FMath::Clamp(
                CineComponent->CurrentFocalLength + static_cast<float>(ZoomDeltaMm),
                12.0f,
                200.0f));
        }
        else
        {
            UCameraComponent* CameraComponent = Binding->Camera->GetCameraComponent();
            CameraComponent->SetFieldOfView(FMath::Clamp(
                CameraComponent->FieldOfView - static_cast<float>(ZoomDeltaMm) * 0.75f,
                10.0f,
                120.0f));
        }
    }
}

void ASportsTwinCameraDirectorActor::StartPixelStreaming()
{
    if (bPixelStreamingStarted || CameraBindings.IsEmpty())
    {
        return;
    }

    IPixelStreaming2Module& Module = IPixelStreaming2Module::Get();
    if (!Module.IsReady())
    {
        return;
    }

    if (bLaunchEmbeddedSignallingServer)
    {
        PixelStreamingServer = UE::PixelStreaming2Servers::MakeSignallingServer();
        if (!PixelStreamingServer.IsValid())
        {
            UE_LOG(LogSportsTwinDirector, Error, TEXT("SPORTSTWIN_PIXEL_STREAMING_SERVER_CREATE_FAILED"));
            return;
        }

        UE::PixelStreaming2Servers::FLaunchArgs LaunchArgs;
        LaunchArgs.ProcessArgs = FString::Printf(
            TEXT("--HttpPort=%d --StreamerPort=%d --SFUPort=%d --AllowedOrigins=*"),
            PixelStreamingPlayerPort,
            PixelStreamingStreamerPort,
            PixelStreamingPlayerPort + 1);
        if (!PixelStreamingServer->Launch(LaunchArgs))
        {
            UE_LOG(LogSportsTwinDirector, Error, TEXT("SPORTSTWIN_PIXEL_STREAMING_SERVER_LAUNCH_FAILED playerPort=%d streamerPort=%d"), PixelStreamingPlayerPort, PixelStreamingStreamerPort);
            PixelStreamingServer.Reset();
            return;
        }
    }

    ProgramStreamer = Module.CreateStreamer(TEXT("sports-program"));
    if (!ProgramStreamer.IsValid())
    {
        UE_LOG(LogSportsTwinDirector, Error, TEXT("SPORTSTWIN_PIXEL_STREAMING_STREAMER_CREATE_FAILED"));
        StopPixelStreaming();
        return;
    }

    const FString StreamerUrl = PixelStreamingSignallingUrl.IsEmpty()
        ? FString::Printf(TEXT("ws://127.0.0.1:%d"), PixelStreamingStreamerPort)
        : PixelStreamingSignallingUrl;
    ProgramStreamer->SetConnectionURL(StreamerUrl);
    ProgramStreamer->SetStreamFPS(FMath::Clamp(ProgramStreamFps, 1, 60));
    ProgramStreamer->SetCoupleFramerate(true);
    ProgramStreamer->SetVideoProducer(
        UE::PixelStreaming2::CreateVideoProducerRenderTarget(ProgramRenderTarget));
    ProgramStreamer->StartStreaming();

    MultiviewStreamer = Module.CreateStreamer(TEXT("sports-multiview"));
    if (MultiviewStreamer.IsValid())
    {
        MultiviewStreamer->SetConnectionURL(StreamerUrl);
        MultiviewStreamer->SetStreamFPS(FMath::Clamp(MultiviewStreamFps, 1, 30));
        MultiviewStreamer->SetCoupleFramerate(true);
        MultiviewStreamer->SetVideoProducer(
            UE::PixelStreaming2::CreateVideoProducerRenderTarget(MultiviewRenderTarget));
        UpdateMultiviewCapture();
        MultiviewStreamer->StartStreaming();
    }
    else
    {
        UE_LOG(LogSportsTwinDirector, Warning, TEXT("SPORTSTWIN_MULTIVIEW_STREAM_CREATE_FAILED"));
    }
    bPixelStreamingStarted = true;
    UE_LOG(
        LogSportsTwinDirector,
        Display,
        TEXT("SPORTSTWIN_PIXEL_STREAMING_READY player=ws://0.0.0.0:%d program=sports-program@%dfps/%dx%d multiview=sports-multiview@%dfps/%dx%d"),
        PixelStreamingPlayerPort,
        FMath::Clamp(ProgramStreamFps, 1, 60),
        ProgramWidth,
        ProgramHeight,
        FMath::Clamp(MultiviewStreamFps, 1, 30),
        MonitorWidth * SportsTwinDirectorDefaults::MultiviewColumns,
        MonitorHeight * SportsTwinDirectorDefaults::MultiviewRows);
}

void ASportsTwinCameraDirectorActor::StopPixelStreaming()
{
    if (ProgramStreamer.IsValid())
    {
        ProgramStreamer->StopStreaming();
    }
    if (MultiviewStreamer.IsValid())
    {
        MultiviewStreamer->StopStreaming();
    }

    if (IPixelStreaming2Module::IsAvailable())
    {
        IPixelStreaming2Module& Module = IPixelStreaming2Module::Get();
        if (ProgramStreamer.IsValid())
        {
            Module.DeleteStreamer(ProgramStreamer);
        }
        if (MultiviewStreamer.IsValid())
        {
            Module.DeleteStreamer(MultiviewStreamer);
        }
    }
    ProgramStreamer.Reset();
    MultiviewStreamer.Reset();

    if (PixelStreamingServer.IsValid())
    {
        PixelStreamingServer->Stop();
        PixelStreamingServer.Reset();
    }
    bPixelStreamingStarted = false;
}

void ASportsTwinCameraDirectorActor::ApplyProgramCamera(
    const FString& CameraId,
    const FString& TransitionKind,
    const int64 DurationMs)
{
    if (CameraId == CurrentProgramCameraId)
    {
        return;
    }

    if (CameraId.IsEmpty())
    {
        CurrentProgramCameraId.Reset();
        return;
    }

    FSportsTwinCameraRuntimeBinding* Binding = FindBinding(CameraId);
    if (CameraId != SportsTwinDirectorDefaults::MainCameraId && (!Binding || !Binding->Camera))
    {
        UE_LOG(LogSportsTwinDirector, Warning, TEXT("SPORTSTWIN_PROGRAM_CAMERA_UNKNOWN id=%s"), *CameraId);
        return;
    }

    CurrentProgramCameraId = CameraId;
    UpdateProgramCapture();
    if (ProgramStreamer.IsValid())
    {
        ProgramStreamer->ForceKeyFrame();
    }
    UE_LOG(LogSportsTwinDirector, Display, TEXT("SPORTSTWIN_PROGRAM_CAMERA id=%s transition=%s durationMs=%lld"), *CameraId, *TransitionKind, DurationMs);
}

void ASportsTwinCameraDirectorActor::UpdateProgramCapture()
{
    if (!ProgramCapture || !ProgramRenderTarget)
    {
        return;
    }

    const FString SourceId = CurrentProgramCameraId.IsEmpty()
        ? SportsTwinDirectorDefaults::MainCameraId
        : CurrentProgramCameraId;

    if (SourceId == SportsTwinDirectorDefaults::MainCameraId)
    {
        UWorld* World = GetWorld();
        APlayerController* PlayerController = World ? World->GetFirstPlayerController() : nullptr;
        APlayerCameraManager* CameraManager = PlayerController ? PlayerController->PlayerCameraManager : nullptr;
        if (!CameraManager)
        {
            return;
        }
        ProgramCapture->SetWorldLocationAndRotation(
            CameraManager->GetCameraLocation(),
            CameraManager->GetCameraRotation());
        ProgramCapture->FOVAngle = CameraManager->GetFOVAngle();
        AActor* ViewTarget = CameraManager->GetViewTarget();
        SportsTwinDirectorDefaults::ApplyCameraPostProcess(
            ProgramCapture,
            ViewTarget ? ViewTarget->FindComponentByClass<UCameraComponent>() : nullptr);
    }
    else
    {
        FSportsTwinCameraRuntimeBinding* Binding = FindBinding(SourceId);
        if (!Binding || !Binding->Camera)
        {
            return;
        }
        ProgramCapture->SetWorldLocationAndRotation(
            Binding->Camera->GetActorLocation(),
            Binding->Camera->GetActorRotation());
        ProgramCapture->FOVAngle = Binding->Camera->GetCameraComponent()->FieldOfView;
        SportsTwinDirectorDefaults::ApplyCameraPostProcess(
            ProgramCapture,
            Binding->Camera->GetCameraComponent());
    }

    ProgramCapture->CaptureScene();
}

void ASportsTwinCameraDirectorActor::UpdateMainPreviewCapture()
{
    if (!MainPreviewCapture || !MainPreviewRenderTarget)
    {
        return;
    }

    UWorld* World = GetWorld();
    APlayerController* PlayerController = World ? World->GetFirstPlayerController() : nullptr;
    APlayerCameraManager* CameraManager = PlayerController ? PlayerController->PlayerCameraManager : nullptr;
    if (!CameraManager)
    {
        return;
    }

    MainPreviewCapture->SetWorldLocationAndRotation(
        CameraManager->GetCameraLocation(),
        CameraManager->GetCameraRotation());
    MainPreviewCapture->FOVAngle = CameraManager->GetFOVAngle();
    AActor* ViewTarget = CameraManager->GetViewTarget();
    SportsTwinDirectorDefaults::ApplyCameraPostProcess(
        MainPreviewCapture,
        ViewTarget ? ViewTarget->FindComponentByClass<UCameraComponent>() : nullptr);
    MainPreviewCapture->CaptureScene();
}

void ASportsTwinCameraDirectorActor::UpdateMultiviewCapture()
{
    if (!MultiviewRenderTarget || !MainPreviewRenderTarget || CameraBindings.Num() < 5)
    {
        return;
    }

    FTextureRenderTargetResource* DestinationResource =
        MultiviewRenderTarget->GameThread_GetRenderTargetResource();
    if (!DestinationResource)
    {
        return;
    }

    const FTextureRHIRef DestinationTexture = DestinationResource->GetRenderTargetTexture();
    TArray<FTextureRHIRef> SourceTextures;
    SourceTextures.Reserve(SportsTwinDirectorDefaults::MultiviewInputCount);

    FTextureRenderTargetResource* MainResource =
        MainPreviewRenderTarget->GameThread_GetRenderTargetResource();
    if (!MainResource)
    {
        return;
    }
    SourceTextures.Add(MainResource->GetRenderTargetTexture());

    for (const FSportsTwinCameraRuntimeBinding& Binding : CameraBindings)
    {
        if (SourceTextures.Num() >= SportsTwinDirectorDefaults::MultiviewInputCount || !Binding.RenderTarget)
        {
            break;
        }
        FTextureRenderTargetResource* SourceResource =
            Binding.RenderTarget->GameThread_GetRenderTargetResource();
        if (!SourceResource)
        {
            return;
        }
        SourceTextures.Add(SourceResource->GetRenderTargetTexture());
    }

    if (!DestinationTexture.IsValid() ||
        SourceTextures.Num() != SportsTwinDirectorDefaults::MultiviewInputCount)
    {
        return;
    }

    const int32 TileWidth = MonitorWidth;
    const int32 TileHeight = MonitorHeight;
    ENQUEUE_RENDER_COMMAND(SportsTwinComposeMultiview)(
        [DestinationTexture, SourceTextures = MoveTemp(SourceTextures), TileWidth, TileHeight]
        (FRHICommandListImmediate& RHICmdList)
        {
            RHICmdList.Transition(FRHITransitionInfo(
                DestinationTexture,
                ERHIAccess::Unknown,
                ERHIAccess::CopyDest));

            for (int32 Index = 0; Index < SourceTextures.Num(); ++Index)
            {
                const FTextureRHIRef& SourceTexture = SourceTextures[Index];
                if (!SourceTexture.IsValid())
                {
                    continue;
                }

                RHICmdList.Transition(FRHITransitionInfo(
                    SourceTexture,
                    ERHIAccess::Unknown,
                    ERHIAccess::CopySrc));

                FRHICopyTextureInfo CopyInfo;
                CopyInfo.DestPosition = FIntVector(
                    (Index % SportsTwinDirectorDefaults::MultiviewColumns) * TileWidth,
                    (Index / SportsTwinDirectorDefaults::MultiviewColumns) * TileHeight,
                    0);
                CopyInfo.Size = FIntVector(TileWidth, TileHeight, 1);
                RHICmdList.CopyTexture(SourceTexture, DestinationTexture, CopyInfo);

                RHICmdList.Transition(FRHITransitionInfo(
                    SourceTexture,
                    ERHIAccess::CopySrc,
                    ERHIAccess::SRVMask));
            }

            RHICmdList.Transition(FRHITransitionInfo(
                DestinationTexture,
                ERHIAccess::CopyDest,
                ERHIAccess::SRVMask));
        });
}

void ASportsTwinCameraDirectorActor::CaptureNextCamera()
{
    const int32 SourceCount = CameraBindings.Num() + (MainPreviewCapture && MainPreviewRenderTarget ? 1 : 0);
    if (SourceCount <= 0)
    {
        return;
    }

    NextCaptureIndex %= SourceCount;
    if (NextCaptureIndex == CameraBindings.Num())
    {
        NextCaptureIndex = (NextCaptureIndex + 1) % SourceCount;
        if (!bMainUploadInFlight)
        {
            UploadMainFrame();
        }
        return;
    }

    FSportsTwinCameraRuntimeBinding& Binding = CameraBindings[NextCaptureIndex];
    NextCaptureIndex = (NextCaptureIndex + 1) % SourceCount;
    if (!Binding.bUploadInFlight)
    {
        UploadFrame(Binding);
    }
}

void ASportsTwinCameraDirectorActor::UploadMainFrame()
{
    if (!MainPreviewCapture || !MainPreviewRenderTarget || ServerUrl.IsEmpty() || bMainUploadInFlight)
    {
        return;
    }

    UpdateMainPreviewCapture();
    FTextureRenderTargetResource* Resource = MainPreviewRenderTarget->GameThread_GetRenderTargetResource();
    if (!Resource)
    {
        return;
    }

    TArray<FColor> Pixels;
    FReadSurfaceDataFlags ReadFlags(RCM_UNorm);
    ReadFlags.SetLinearToGamma(false);
    if (!Resource->ReadPixels(Pixels, ReadFlags) || Pixels.Num() != MonitorWidth * MonitorHeight)
    {
        return;
    }

    IImageWrapperModule& ImageWrapperModule = FModuleManager::LoadModuleChecked<IImageWrapperModule>(TEXT("ImageWrapper"));
    const TSharedPtr<IImageWrapper> ImageWrapper = ImageWrapperModule.CreateImageWrapper(EImageFormat::JPEG);
    if (!ImageWrapper.IsValid() || !ImageWrapper->SetRaw(
            Pixels.GetData(),
            static_cast<int64>(Pixels.Num()) * sizeof(FColor),
            MonitorWidth,
            MonitorHeight,
            ERGBFormat::BGRA,
            8))
    {
        return;
    }

    const TArray64<uint8>& Compressed = ImageWrapper->GetCompressed(80);
    if (Compressed.IsEmpty() || Compressed.Num() > MAX_int32)
    {
        return;
    }

    TArray<uint8> Payload;
    Payload.Append(Compressed.GetData(), static_cast<int32>(Compressed.Num()));
    bMainUploadInFlight = true;
    const double StartedSeconds = FPlatformTime::Seconds();

    const TSharedRef<IHttpRequest, ESPMode::ThreadSafe> Request = FHttpModule::Get().CreateRequest();
    Request->SetURL(BuildUrl(FString::Printf(
        TEXT("/api/v1/cameras/%s/frame"),
        *FGenericPlatformHttp::UrlEncode(SportsTwinDirectorDefaults::MainCameraId))));
    Request->SetVerb(TEXT("POST"));
    Request->SetHeader(TEXT("Content-Type"), TEXT("image/jpeg"));
    Request->SetContent(MoveTemp(Payload));

    const TWeakObjectPtr<ASportsTwinCameraDirectorActor> WeakThis(this);
    Request->OnProcessRequestComplete().BindLambda(
        [WeakThis, StartedSeconds](FHttpRequestPtr, const FHttpResponsePtr Response, const bool bSucceeded)
        {
            if (!WeakThis.IsValid())
            {
                return;
            }
            ASportsTwinCameraDirectorActor* Self = WeakThis.Get();
            Self->bMainUploadInFlight = false;
            if (bSucceeded && Response.IsValid() && EHttpResponseCodes::IsOk(Response->GetResponseCode()))
            {
                Self->MainLastFrameUtcMs = UtcNowMilliseconds();
                Self->MainLastLatencyMs = (FPlatformTime::Seconds() - StartedSeconds) * 1000.0;
            }
        });

    if (!Request->ProcessRequest())
    {
        bMainUploadInFlight = false;
    }
}

void ASportsTwinCameraDirectorActor::UploadFrame(FSportsTwinCameraRuntimeBinding& Binding)
{
    if (!Binding.Capture || !Binding.RenderTarget || ServerUrl.IsEmpty())
    {
        return;
    }

    Binding.Capture->CaptureScene();
    FTextureRenderTargetResource* Resource = Binding.RenderTarget->GameThread_GetRenderTargetResource();
    if (!Resource)
    {
        return;
    }

    TArray<FColor> Pixels;
    FReadSurfaceDataFlags ReadFlags(RCM_UNorm);
    ReadFlags.SetLinearToGamma(false);
    if (!Resource->ReadPixels(Pixels, ReadFlags) || Pixels.Num() != MonitorWidth * MonitorHeight)
    {
        return;
    }

    IImageWrapperModule& ImageWrapperModule = FModuleManager::LoadModuleChecked<IImageWrapperModule>(TEXT("ImageWrapper"));
    const TSharedPtr<IImageWrapper> ImageWrapper = ImageWrapperModule.CreateImageWrapper(EImageFormat::JPEG);
    if (!ImageWrapper.IsValid() || !ImageWrapper->SetRaw(
            Pixels.GetData(),
            static_cast<int64>(Pixels.Num()) * sizeof(FColor),
            MonitorWidth,
            MonitorHeight,
            ERGBFormat::BGRA,
            8))
    {
        return;
    }

    const TArray64<uint8>& Compressed = ImageWrapper->GetCompressed(80);
    if (Compressed.IsEmpty() || Compressed.Num() > MAX_int32)
    {
        return;
    }

    TArray<uint8> Payload;
    Payload.Append(Compressed.GetData(), static_cast<int32>(Compressed.Num()));
    Binding.bUploadInFlight = true;
    const FString CameraId = Binding.CameraId;
    const double StartedSeconds = FPlatformTime::Seconds();

    const TSharedRef<IHttpRequest, ESPMode::ThreadSafe> Request = FHttpModule::Get().CreateRequest();
    Request->SetURL(BuildUrl(FString::Printf(
        TEXT("/api/v1/cameras/%s/frame"),
        *FGenericPlatformHttp::UrlEncode(CameraId))));
    Request->SetVerb(TEXT("POST"));
    Request->SetHeader(TEXT("Content-Type"), TEXT("image/jpeg"));
    Request->SetContent(MoveTemp(Payload));

    const TWeakObjectPtr<ASportsTwinCameraDirectorActor> WeakThis(this);
    Request->OnProcessRequestComplete().BindLambda(
        [WeakThis, CameraId, StartedSeconds](FHttpRequestPtr, const FHttpResponsePtr Response, const bool bSucceeded)
        {
            if (!WeakThis.IsValid())
            {
                return;
            }
            if (FSportsTwinCameraRuntimeBinding* Completed = WeakThis->FindBinding(CameraId))
            {
                Completed->bUploadInFlight = false;
                if (bSucceeded && Response.IsValid() && EHttpResponseCodes::IsOk(Response->GetResponseCode()))
                {
                    Completed->LastFrameUtcMs = UtcNowMilliseconds();
                    Completed->LastLatencyMs = (FPlatformTime::Seconds() - StartedSeconds) * 1000.0;
                }
            }
        });

    if (!Request->ProcessRequest())
    {
        Binding.bUploadInFlight = false;
    }
}

void ASportsTwinCameraDirectorActor::PublishCameraStatuses()
{
    for (const FSportsTwinCameraRuntimeBinding& Binding : CameraBindings)
    {
        const TSharedRef<FJsonObject> Json = MakeShared<FJsonObject>();
        Json->SetStringField(TEXT("cameraId"), Binding.CameraId);
        Json->SetBoolField(TEXT("isOnline"), Binding.LastFrameUtcMs > 0);
        Json->SetBoolField(TEXT("isRecording"), false);
        Json->SetStringField(
            TEXT("tallyState"),
            Binding.CameraId == CurrentProgramCameraId
                ? TEXT("Program")
                : Binding.CameraId == CurrentPreviewCameraId ? TEXT("Preview") : TEXT("Off"));
        // The browser sees this camera through the shared WebRTC multiview.
        // CameraFrameIntervalSeconds only controls the JPEG fallback endpoint.
        Json->SetNumberField(TEXT("frameRate"), FMath::Clamp(MultiviewStreamFps, 1, 30));
        Json->SetNumberField(TEXT("resolutionWidth"), MonitorWidth);
        Json->SetNumberField(TEXT("resolutionHeight"), MonitorHeight);
        Json->SetNumberField(TEXT("droppedFrames"), 0);
        Json->SetNumberField(TEXT("latencyMs"), Binding.LastLatencyMs);
        Json->SetNumberField(TEXT("lastFrameUtcMs"), Binding.LastFrameUtcMs);
        Json->SetNumberField(TEXT("schemaVersion"), 1);
        PostJson(TEXT("/api/v1/cameras/status"), Json);
    }

    UWorld* World = GetWorld();
    APlayerController* PlayerController = World ? World->GetFirstPlayerController() : nullptr;
    APlayerCameraManager* CameraManager = PlayerController ? PlayerController->PlayerCameraManager : nullptr;
    const TSharedRef<FJsonObject> MainJson = MakeShared<FJsonObject>();
    MainJson->SetStringField(TEXT("cameraId"), SportsTwinDirectorDefaults::MainCameraId);
    MainJson->SetBoolField(TEXT("isOnline"), CameraManager != nullptr && MainLastFrameUtcMs > 0);
    MainJson->SetBoolField(TEXT("isRecording"), false);
    MainJson->SetStringField(
        TEXT("tallyState"),
        CurrentProgramCameraId == SportsTwinDirectorDefaults::MainCameraId
            ? TEXT("Program")
            : CurrentPreviewCameraId == SportsTwinDirectorDefaults::MainCameraId ? TEXT("Preview") : TEXT("Off"));
    MainJson->SetNumberField(TEXT("frameRate"), FMath::Clamp(MultiviewStreamFps, 1, 30));
    MainJson->SetNumberField(TEXT("resolutionWidth"), MonitorWidth);
    MainJson->SetNumberField(TEXT("resolutionHeight"), MonitorHeight);
    MainJson->SetNumberField(TEXT("droppedFrames"), 0);
    MainJson->SetNumberField(TEXT("latencyMs"), MainLastLatencyMs);
    MainJson->SetNumberField(TEXT("lastFrameUtcMs"), CameraManager ? MainLastFrameUtcMs : 0);
    MainJson->SetNumberField(TEXT("schemaVersion"), 1);
    PostJson(TEXT("/api/v1/cameras/status"), MainJson);
}

void ASportsTwinCameraDirectorActor::PostJson(
    const FString& RelativePath,
    const TSharedRef<FJsonObject>& Json) const
{
    FString Body;
    const TSharedRef<TJsonWriter<>> Writer = TJsonWriterFactory<>::Create(&Body);
    FJsonSerializer::Serialize(Json, Writer);

    const TSharedRef<IHttpRequest, ESPMode::ThreadSafe> Request = FHttpModule::Get().CreateRequest();
    Request->SetURL(BuildUrl(RelativePath));
    Request->SetVerb(TEXT("POST"));
    Request->SetHeader(TEXT("Content-Type"), TEXT("application/json"));
    Request->SetContentAsString(Body);
    Request->ProcessRequest();
}

FString ASportsTwinCameraDirectorActor::BuildUrl(const FString& RelativePath) const
{
    return RelativePath.StartsWith(TEXT("/")) ? ServerUrl + RelativePath : ServerUrl + TEXT("/") + RelativePath;
}

FSportsTwinCameraRuntimeBinding* ASportsTwinCameraDirectorActor::FindBinding(const FString& CameraId)
{
    return CameraBindings.FindByPredicate(
        [&CameraId](const FSportsTwinCameraRuntimeBinding& Binding)
        {
            return Binding.CameraId == CameraId;
        });
}

int64 ASportsTwinCameraDirectorActor::UtcNowMilliseconds()
{
    static const FDateTime UnixEpoch(1970, 1, 1);
    return (FDateTime::UtcNow() - UnixEpoch).GetTotalMilliseconds();
}
