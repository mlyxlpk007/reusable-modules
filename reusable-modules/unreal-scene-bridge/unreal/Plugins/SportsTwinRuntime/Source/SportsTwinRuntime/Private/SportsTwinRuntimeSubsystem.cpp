#include "SportsTwinRuntimeSubsystem.h"

#include "Dom/JsonObject.h"
#include "Engine/Texture2D.h"
#include "Engine/TextureRenderTarget2D.h"
#include "GenericPlatform/GenericPlatformHttp.h"
#include "HttpModule.h"
#include "IImageWrapper.h"
#include "IImageWrapperModule.h"
#include "Interfaces/IHttpRequest.h"
#include "Interfaces/IHttpResponse.h"
#include "Modules/ModuleManager.h"
#include "RHI.h"
#include "RHICommandList.h"
#include "RHIResources.h"
#include "RenderingThread.h"
#include "Serialization/JsonReader.h"
#include "Serialization/JsonSerializer.h"
#include "TextureResource.h"

DEFINE_LOG_CATEGORY_STATIC(LogSportsTwinSubsystem, Log, All);

namespace SportsTwinJson
{
    static bool ReadVector(const TSharedPtr<FJsonObject>& Object, const TCHAR* Field, FVector& OutVector)
    {
        const TSharedPtr<FJsonObject>* VectorObject = nullptr;
        if (!Object.IsValid() || !Object->TryGetObjectField(Field, VectorObject) || !VectorObject || !VectorObject->IsValid())
        {
            return false;
        }

        double X = 0.0;
        double Y = 0.0;
        double Z = 0.0;
        if (!(*VectorObject)->TryGetNumberField(TEXT("x"), X) ||
            !(*VectorObject)->TryGetNumberField(TEXT("y"), Y) ||
            !(*VectorObject)->TryGetNumberField(TEXT("z"), Z))
        {
            return false;
        }

        OutVector = FVector(X, Y, Z);
        return true;
    }

    static bool ReadVector2D(const TSharedPtr<FJsonObject>& Object, const TCHAR* Field, FVector2D& OutVector)
    {
        const TSharedPtr<FJsonObject>* VectorObject = nullptr;
        if (!Object.IsValid() || !Object->TryGetObjectField(Field, VectorObject) || !VectorObject || !VectorObject->IsValid())
        {
            return false;
        }

        double U = 0.0;
        double V = 0.0;
        if (!(*VectorObject)->TryGetNumberField(TEXT("u"), U) || !(*VectorObject)->TryGetNumberField(TEXT("v"), V))
        {
            return false;
        }

        OutVector = FVector2D(U, V);
        return true;
    }
}

void USportsTwinRuntimeSubsystem::Initialize(FSubsystemCollectionBase& Collection)
{
    Super::Initialize(Collection);
    TimeUntilNextPoll = 0.0f;

    CanvasRenderTarget = NewObject<UTextureRenderTarget2D>(this, TEXT("SportsTwinCanvas"));
    CanvasRenderTarget->InitCustomFormat(CanvasWidth, CanvasHeight, PF_B8G8R8A8, false);
    CanvasRenderTarget->bAutoGenerateMips = true;
    CanvasRenderTarget->AddressX = TextureAddress::TA_Clamp;
    CanvasRenderTarget->AddressY = TextureAddress::TA_Clamp;
    CanvasRenderTarget->MipsAddressU = TextureAddress::TA_Clamp;
    CanvasRenderTarget->MipsAddressV = TextureAddress::TA_Clamp;
    CanvasRenderTarget->MipsSamplerFilter = TextureFilter::TF_Bilinear;
    CanvasRenderTarget->Filter = TextureFilter::TF_Trilinear;
    CanvasRenderTarget->UpdateResourceImmediate(true);

    UpdateCanvas(GameState);

    UE_LOG(LogSportsTwinSubsystem, Display, TEXT("SPORTSTWIN_RUNTIME_INIT server=%s"), *ServerUrl);
}

void USportsTwinRuntimeSubsystem::Deinitialize()
{
    bGameStateRequestInFlight = false;
    bVisualSettingsRequestInFlight = false;
    bCourtTextureRequestInFlight = false;
    SetConnected(false);
    Super::Deinitialize();
}

void USportsTwinRuntimeSubsystem::Tick(const float DeltaTime)
{
    TimeUntilNextPoll -= DeltaTime;
    if (TimeUntilNextPoll <= 0.0f)
    {
        TimeUntilNextPoll = PollIntervalSeconds;
        PollGameState();
    }

    TimeUntilNextCanvasFramePoll -= DeltaTime;
    if (TimeUntilNextCanvasFramePoll <= 0.0f)
    {
        TimeUntilNextCanvasFramePoll = CanvasFramePollIntervalSeconds;
        PollCanvasFrames();
    }

    TimeUntilNextVisualSettingsPoll -= DeltaTime;
    if (TimeUntilNextVisualSettingsPoll <= 0.0f)
    {
        TimeUntilNextVisualSettingsPoll = 0.5f;
        PollVisualSettings();
    }
}

TStatId USportsTwinRuntimeSubsystem::GetStatId() const
{
    RETURN_QUICK_DECLARE_CYCLE_STAT(USportsTwinRuntimeSubsystem, STATGROUP_Tickables);
}

UWorld* USportsTwinRuntimeSubsystem::GetTickableGameObjectWorld() const
{
    return GetGameInstance() ? GetGameInstance()->GetWorld() : nullptr;
}

void USportsTwinRuntimeSubsystem::SetServerUrl(const FString& InServerUrl)
{
    ServerUrl = InServerUrl;
    ServerUrl.RemoveFromEnd(TEXT("/"));
    TimeUntilNextPoll = 0.0f;
    TimeUntilNextVisualSettingsPoll = 0.0f;
}

void USportsTwinRuntimeSubsystem::PollVisualSettings()
{
    if (bVisualSettingsRequestInFlight || ServerUrl.IsEmpty())
    {
        return;
    }

    bVisualSettingsRequestInFlight = true;
    const TSharedRef<IHttpRequest, ESPMode::ThreadSafe> Request = FHttpModule::Get().CreateRequest();
    Request->SetURL(BuildUrl(TEXT("/api/v1/arena/visual-settings")));
    Request->SetVerb(TEXT("GET"));
    Request->SetHeader(TEXT("Accept"), TEXT("application/json"));

    const TWeakObjectPtr<USportsTwinRuntimeSubsystem> WeakThis(this);
    Request->OnProcessRequestComplete().BindLambda(
        [WeakThis](FHttpRequestPtr, const FHttpResponsePtr Response, const bool bSucceeded)
        {
            if (!WeakThis.IsValid())
            {
                return;
            }

            USportsTwinRuntimeSubsystem* Self = WeakThis.Get();
            Self->bVisualSettingsRequestInFlight = false;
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

            FSportsTwinVisualSettings NewSettings;
            double Number = 0.0;
            if (Json->TryGetNumberField(TEXT("revision"), Number))
            {
                NewSettings.Revision = static_cast<int64>(Number);
            }
            if (Json->TryGetNumberField(TEXT("ledBrightness"), Number))
            {
                NewSettings.LedBrightness = FMath::Clamp(static_cast<float>(Number), 0.0f, 6000.0f);
            }
            if (Json->TryGetNumberField(TEXT("lightBrightnessScale"), Number))
            {
                NewSettings.LightBrightnessScale = FMath::Clamp(static_cast<float>(Number), 0.0f, 2.0f);
            }
            Json->TryGetStringField(TEXT("courtThemeId"), NewSettings.CourtThemeId);
            Json->TryGetStringField(TEXT("courtTextureUrl"), NewSettings.CourtTextureUrl);

            if (NewSettings.Revision != Self->VisualSettings.Revision)
            {
                Self->VisualSettings = NewSettings;
                Self->OnVisualSettingsUpdated.Broadcast(Self->VisualSettings);
                Self->RequestCourtTexture(NewSettings.CourtTextureUrl);
                UE_LOG(
                    LogSportsTwinSubsystem,
                    Display,
                    TEXT("SPORTSTWIN_VISUAL_SETTINGS revision=%lld led=%.1f lights=%.2f court=%s"),
                    NewSettings.Revision,
                    NewSettings.LedBrightness,
                    NewSettings.LightBrightnessScale,
                    *NewSettings.CourtThemeId);
            }
        });

    if (!Request->ProcessRequest())
    {
        bVisualSettingsRequestInFlight = false;
    }
}

void USportsTwinRuntimeSubsystem::RequestCourtTexture(const FString& TextureUrl)
{
    if (TextureUrl.IsEmpty() || ServerUrl.IsEmpty())
    {
        return;
    }

    PendingCourtTextureUrl = TextureUrl;
    if (bCourtTextureRequestInFlight || LoadedCourtTextureUrl == TextureUrl)
    {
        return;
    }

    bCourtTextureRequestInFlight = true;
    const FString RequestedTextureUrl = TextureUrl;
    const FString RequestUrl = TextureUrl.StartsWith(TEXT("http://")) || TextureUrl.StartsWith(TEXT("https://"))
        ? TextureUrl
        : BuildUrl(TextureUrl.StartsWith(TEXT("/")) ? TextureUrl : TEXT("/") + TextureUrl);
    const TSharedRef<IHttpRequest, ESPMode::ThreadSafe> Request = FHttpModule::Get().CreateRequest();
    Request->SetURL(RequestUrl);
    Request->SetVerb(TEXT("GET"));
    Request->SetHeader(TEXT("Accept"), TEXT("image/jpeg,image/png,image/*"));

    const TWeakObjectPtr<USportsTwinRuntimeSubsystem> WeakThis(this);
    Request->OnProcessRequestComplete().BindLambda(
        [WeakThis, RequestedTextureUrl](FHttpRequestPtr, const FHttpResponsePtr Response, const bool bSucceeded)
        {
            if (!WeakThis.IsValid())
            {
                return;
            }

            USportsTwinRuntimeSubsystem* Self = WeakThis.Get();
            Self->bCourtTextureRequestInFlight = false;
            const bool bStillCurrent = Self->PendingCourtTextureUrl == RequestedTextureUrl;
            if (bStillCurrent && bSucceeded && Response.IsValid() && EHttpResponseCodes::IsOk(Response->GetResponseCode()))
            {
                const TArray<uint8>& Compressed = Response->GetContent();
                IImageWrapperModule& ImageWrapperModule = FModuleManager::LoadModuleChecked<IImageWrapperModule>(TEXT("ImageWrapper"));
                const EImageFormat Format = ImageWrapperModule.DetectImageFormat(Compressed.GetData(), Compressed.Num());
                const TSharedPtr<IImageWrapper> ImageWrapper = ImageWrapperModule.CreateImageWrapper(Format, *RequestedTextureUrl);
                if (ImageWrapper.IsValid() &&
                    ImageWrapper->SetCompressed(Compressed.GetData(), Compressed.Num()))
                {
                    TArray64<uint8> RawPixels;
                    const int64 Width = ImageWrapper->GetWidth();
                    const int64 Height = ImageWrapper->GetHeight();
                    if (Width > 0 && Width <= 4096 && Height > 0 && Height <= 4096 &&
                        ImageWrapper->GetRaw(ERGBFormat::BGRA, 8, RawPixels) &&
                        RawPixels.Num() == Width * Height * 4)
                    {
                        UTexture2D* Texture = UTexture2D::CreateTransient(
                            static_cast<int32>(Width),
                            static_cast<int32>(Height),
                            PF_B8G8R8A8,
                            NAME_None);
                        if (Texture && Texture->GetPlatformData() && !Texture->GetPlatformData()->Mips.IsEmpty())
                        {
                            Texture->SRGB = true;
                            Texture->Filter = TextureFilter::TF_Trilinear;
                            FTexture2DMipMap& Mip = Texture->GetPlatformData()->Mips[0];
                            void* Destination = Mip.BulkData.Lock(LOCK_READ_WRITE);
                            FMemory::Memcpy(Destination, RawPixels.GetData(), RawPixels.Num());
                            Mip.BulkData.Unlock();
                            Texture->UpdateResource();
                            Self->CourtTexture = Texture;
                            Self->LoadedCourtTextureUrl = RequestedTextureUrl;
                            Self->OnCourtTextureUpdated.Broadcast(Texture);
                            UE_LOG(
                                LogSportsTwinSubsystem,
                                Display,
                                TEXT("SPORTSTWIN_COURT_TEXTURE theme=%s size=%lldx%lld"),
                                *Self->VisualSettings.CourtThemeId,
                                Width,
                                Height);
                        }
                    }
                }
            }

            if (Self->PendingCourtTextureUrl != RequestedTextureUrl)
            {
                Self->RequestCourtTexture(Self->PendingCourtTextureUrl);
            }
        });

    if (!Request->ProcessRequest())
    {
        bCourtTextureRequestInFlight = false;
    }
}

FVector USportsTwinRuntimeSubsystem::MetersRightHandedToUnreal(const FVector& PositionMeters)
{
    return FVector(PositionMeters.X * 100.0, -PositionMeters.Y * 100.0, PositionMeters.Z * 100.0);
}

FVector USportsTwinRuntimeSubsystem::DirectionRightHandedToUnreal(const FVector& Direction)
{
    return FVector(Direction.X, -Direction.Y, Direction.Z).GetSafeNormal();
}

void USportsTwinRuntimeSubsystem::PollGameState()
{
    if (bGameStateRequestInFlight || ServerUrl.IsEmpty())
    {
        return;
    }

    bGameStateRequestInFlight = true;
    const TSharedRef<IHttpRequest, ESPMode::ThreadSafe> Request = FHttpModule::Get().CreateRequest();
    Request->SetURL(BuildUrl(TEXT("/api/v1/arena/display-state")));
    Request->SetVerb(TEXT("GET"));
    Request->SetHeader(TEXT("Accept"), TEXT("application/json"));

    const TWeakObjectPtr<USportsTwinRuntimeSubsystem> WeakThis(this);
    Request->OnProcessRequestComplete().BindLambda(
        [WeakThis](FHttpRequestPtr, const FHttpResponsePtr Response, const bool bSucceeded)
        {
            if (!WeakThis.IsValid())
            {
                return;
            }

            USportsTwinRuntimeSubsystem* Self = WeakThis.Get();
            Self->bGameStateRequestInFlight = false;
            if (!bSucceeded || !Response.IsValid() || !EHttpResponseCodes::IsOk(Response->GetResponseCode()))
            {
                Self->SetConnected(false);
                return;
            }

            TSharedPtr<FJsonObject> Json;
            const TSharedRef<TJsonReader<>> Reader = TJsonReaderFactory<>::Create(Response->GetContentAsString());
            if (!FJsonSerializer::Deserialize(Reader, Json) || !Json.IsValid())
            {
                Self->SetConnected(false);
                return;
            }

            FSportsTwinGameState NewState;
            double Number = 0.0;
            if (Json->TryGetNumberField(TEXT("revision"), Number)) NewState.Revision = static_cast<int64>(Number);
            Json->TryGetBoolField(TEXT("isRunning"), NewState.bIsRunning);
            Json->TryGetBoolField(TEXT("isShotClockRunning"), NewState.bIsShotClockRunning);
            Json->TryGetBoolField(TEXT("isFinal"), NewState.bIsFinal);
            if (Json->TryGetNumberField(TEXT("period"), Number)) NewState.Period = static_cast<int32>(Number);
            if (Json->TryGetNumberField(TEXT("gameClockMilliseconds"), Number)) NewState.GameClockMilliseconds = static_cast<int64>(Number);
            if (Json->TryGetNumberField(TEXT("shotClockMilliseconds"), Number)) NewState.ShotClockMilliseconds = static_cast<int64>(Number);
            Json->TryGetBoolField(TEXT("shotClockAvailable"), NewState.bShotClockAvailable);
            Json->TryGetBoolField(TEXT("scoresAvailable"), NewState.bScoresAvailable);
            Json->TryGetBoolField(TEXT("isTrackingReplay"), NewState.bIsTrackingReplay);
            if (Json->TryGetNumberField(TEXT("shotClockReset"), Number)) NewState.ShotClockReset = static_cast<int32>(Number);
            if (Json->TryGetNumberField(TEXT("homeScore"), Number)) NewState.HomeScore = static_cast<int32>(Number);
            if (Json->TryGetNumberField(TEXT("awayScore"), Number)) NewState.AwayScore = static_cast<int32>(Number);
            if (Json->TryGetNumberField(TEXT("timelineTicks"), Number)) NewState.TimelineTicks = static_cast<int64>(Number);
            if (Json->TryGetNumberField(TEXT("serverTimeUtcMs"), Number)) NewState.ServerTimeUtcMs = static_cast<int64>(Number);
            Json->TryGetStringField(TEXT("lastEventId"), NewState.LastEventId);

            // Display revisions are local and monotonic even if the host restarts.
            // Each response may contain a newer sampled replay clock without a
            // corresponding official match-state event.
            NewState.Revision = Self->GameState.Revision + 1;
            const bool bChanged = true;
            Self->GameState = NewState;
            Self->SetConnected(true);
            if (bChanged)
            {
                Self->UpdateCanvas(NewState);
                UE_LOG(
                    LogSportsTwinSubsystem,
                    Verbose,
                    TEXT("SPORTSTWIN_GAME_STATE revision=%lld home=%d away=%d period=%d clockMs=%lld"),
                    NewState.Revision,
                    NewState.HomeScore,
                    NewState.AwayScore,
                    NewState.Period,
                    NewState.GameClockMilliseconds);
                Self->OnGameStateUpdated.Broadcast(Self->GameState);
            }
        });

    if (!Request->ProcessRequest())
    {
        bGameStateRequestInFlight = false;
        SetConnected(false);
    }
}

void USportsTwinRuntimeSubsystem::RequestPixelMapping(
    const FString& DisplayId,
    const int32 LogicalColumn,
    const int32 LogicalRow)
{
    const FString EncodedDisplay = FGenericPlatformHttp::UrlEncode(DisplayId);
    const FString Path = FString::Printf(
        TEXT("/api/v1/displays/%s/pixels/%d/%d"),
        *EncodedDisplay,
        LogicalColumn,
        LogicalRow);

    const TSharedRef<IHttpRequest, ESPMode::ThreadSafe> Request = FHttpModule::Get().CreateRequest();
    Request->SetURL(BuildUrl(Path));
    Request->SetVerb(TEXT("GET"));
    Request->SetHeader(TEXT("Accept"), TEXT("application/json"));

    const TWeakObjectPtr<USportsTwinRuntimeSubsystem> WeakThis(this);
    Request->OnProcessRequestComplete().BindLambda(
        [WeakThis](FHttpRequestPtr, const FHttpResponsePtr Response, const bool bSucceeded)
        {
            if (!WeakThis.IsValid() || !bSucceeded || !Response.IsValid() ||
                !EHttpResponseCodes::IsOk(Response->GetResponseCode()))
            {
                return;
            }

            TSharedPtr<FJsonObject> Json;
            const TSharedRef<TJsonReader<>> Reader = TJsonReaderFactory<>::Create(Response->GetContentAsString());
            if (!FJsonSerializer::Deserialize(Reader, Json) || !Json.IsValid())
            {
                return;
            }

            FSportsTwinPixelMapping Mapping;
            Json->TryGetStringField(TEXT("displayId"), Mapping.DisplayId);
            double Number = 0.0;
            if (Json->TryGetNumberField(TEXT("logicalColumn"), Number)) Mapping.LogicalColumn = static_cast<int32>(Number);
            if (Json->TryGetNumberField(TEXT("logicalRow"), Number)) Mapping.LogicalRow = static_cast<int32>(Number);
            if (Json->TryGetNumberField(TEXT("surfaceTriangleIndex"), Number)) Mapping.SurfaceTriangleIndex = static_cast<int32>(Number);
            SportsTwinJson::ReadVector2D(Json, TEXT("canvasPixel"), Mapping.CanvasPixel);
            SportsTwinJson::ReadVector2D(Json, TEXT("canvasUv"), Mapping.CanvasUv);

            FVector MeterPosition;
            FVector RightHandedNormal;
            if (SportsTwinJson::ReadVector(Json, TEXT("positionMeters"), MeterPosition))
            {
                Mapping.UnrealPosition = MetersRightHandedToUnreal(MeterPosition);
            }
            if (SportsTwinJson::ReadVector(Json, TEXT("surfaceNormal"), RightHandedNormal))
            {
                Mapping.UnrealNormal = DirectionRightHandedToUnreal(RightHandedNormal);
            }

            WeakThis->OnPixelMappingReceived.Broadcast(Mapping);
        });
    Request->ProcessRequest();
}

void USportsTwinRuntimeSubsystem::RegisterLedDisplay(const FString& DisplayId, int32 Width, int32 Height)
{
    if (DisplayId.IsEmpty())
    {
        return;
    }
    int32& RegistrationCount = DisplayRegistrationCounts.FindOrAdd(DisplayId);
    ++RegistrationCount;
    RegisteredDisplays.Add(DisplayId, FIntPoint(Width, Height));
    TimeUntilNextCanvasFramePoll = 0.0f;
    UE_LOG(
        LogSportsTwinSubsystem,
        Display,
        TEXT("SPORTSTWIN_LED_DISPLAY_REGISTERED display=%s resolution=%dx%d"),
        *DisplayId,
        Width,
        Height);
}

void USportsTwinRuntimeSubsystem::UnregisterLedDisplay(const FString& DisplayId)
{
    int32* RegistrationCount = DisplayRegistrationCounts.Find(DisplayId);
    if (!RegistrationCount)
    {
        return;
    }
    if (--*RegistrationCount > 0)
    {
        return;
    }
    DisplayRegistrationCounts.Remove(DisplayId);
    RegisteredDisplays.Remove(DisplayId);
    CanvasFrames.Remove(DisplayId);
}

int64 USportsTwinRuntimeSubsystem::GetCanvasFrameRevision(const FString& DisplayId) const
{
    const FSportsTwinCanvasFrame* Frame = CanvasFrames.Find(DisplayId);
    return Frame ? Frame->Revision : 0;
}

int32 USportsTwinRuntimeSubsystem::GetCanvasFrameWidth(const FString& DisplayId) const
{
    const FSportsTwinCanvasFrame* Frame = CanvasFrames.Find(DisplayId);
    return Frame ? Frame->Width : 0;
}

int32 USportsTwinRuntimeSubsystem::GetCanvasFrameHeight(const FString& DisplayId) const
{
    const FSportsTwinCanvasFrame* Frame = CanvasFrames.Find(DisplayId);
    return Frame ? Frame->Height : 0;
}

const TArray<uint8>* USportsTwinRuntimeSubsystem::GetCanvasFramePixels(const FString& DisplayId) const
{
    const FSportsTwinCanvasFrame* Frame = CanvasFrames.Find(DisplayId);
    return Frame ? &Frame->Pixels : nullptr;
}

void USportsTwinRuntimeSubsystem::PollCanvasFrames()
{
    if (ServerUrl.IsEmpty())
    {
        return;
    }

    for (const TPair<FString, FIntPoint>& Display : RegisteredDisplays)
    {
        const FString DisplayId = Display.Key;
        if (CanvasFrameRequestsInFlight.Contains(DisplayId))
        {
            continue;
        }
        CanvasFrameRequestsInFlight.Add(DisplayId);

        const FString EncodedDisplay = FGenericPlatformHttp::UrlEncode(DisplayId);
        const TSharedRef<IHttpRequest, ESPMode::ThreadSafe> Request = FHttpModule::Get().CreateRequest();
        Request->SetURL(BuildUrl(TEXT("/api/v1/led/") + EncodedDisplay + TEXT("/frame")));
        Request->SetVerb(TEXT("GET"));
        Request->SetHeader(TEXT("Accept"), TEXT("application/octet-stream"));
        Request->SetHeader(TEXT("X-Known-Revision"), LexToString(GetCanvasFrameRevision(DisplayId)));
        if (const FSportsTwinCanvasFrame* KnownFrame = CanvasFrames.Find(DisplayId))
        {
            Request->SetHeader(TEXT("X-Known-Epoch"), KnownFrame->Epoch);
        }

        const TWeakObjectPtr<USportsTwinRuntimeSubsystem> WeakThis(this);
        Request->OnProcessRequestComplete().BindLambda(
            [WeakThis, DisplayId](FHttpRequestPtr, const FHttpResponsePtr Response, const bool bSucceeded)
            {
                if (!WeakThis.IsValid())
                {
                    return;
                }

                USportsTwinRuntimeSubsystem* Self = WeakThis.Get();
                Self->CanvasFrameRequestsInFlight.Remove(DisplayId);
                if (!Self->RegisteredDisplays.Contains(DisplayId) || !bSucceeded || !Response.IsValid())
                {
                    return;
                }

                const int32 ResponseCode = Response->GetResponseCode();
                if (ResponseCode == EHttpResponseCodes::NotModified)
                {
                    return;
                }
                if (ResponseCode == EHttpResponseCodes::NotFound)
                {
                    return;
                }
                if (!EHttpResponseCodes::IsOk(ResponseCode))
                {
                    return;
                }

                const int64 Revision = FCString::Atoi64(*Response->GetHeader(TEXT("X-Frame-Revision")));
                const FString Epoch = Response->GetHeader(TEXT("X-Frame-Epoch"));
                const FSportsTwinCanvasFrame* Existing = Self->CanvasFrames.Find(DisplayId);
                if (Existing && Existing->Epoch == Epoch && Revision <= Existing->Revision)
                {
                    return;
                }

                int32 Width = FCString::Atoi(*Response->GetHeader(TEXT("X-Frame-Width")));
                int32 Height = FCString::Atoi(*Response->GetHeader(TEXT("X-Frame-Height")));
                if (Width <= 0 || Height <= 0)
                {
                    return;
                }

                const TArray<uint8>& Content = Response->GetContent();
                const int64 PixelCount = static_cast<int64>(Width) * Height;
                if (PixelCount > MAX_int32 / 4 || Content.Num() != PixelCount * 4)
                {
                    UE_LOG(
                        LogSportsTwinSubsystem,
                        Warning,
                        TEXT("SPORTSTWIN_CANVAS_FRAME_BAD_SIZE display=%s width=%d height=%d received=%d"),
                        *DisplayId,
                        Width,
                        Height,
                        Content.Num());
                    return;
                }

                FSportsTwinCanvasFrame& Frame = Self->CanvasFrames.FindOrAdd(DisplayId);
                Frame.Pixels = Content;
                Frame.Epoch = Epoch;
                Frame.Revision = Revision;
                Frame.Width = Width;
                Frame.Height = Height;
                Frame.ReceivedSeconds = FPlatformTime::Seconds();
                Self->OnCanvasFrameReceived.Broadcast(DisplayId, Revision);

                UE_LOG(
                    LogSportsTwinSubsystem,
                    Verbose,
                    TEXT("SPORTSTWIN_CANVAS_FRAME display=%s revision=%lld width=%d height=%d"),
                    *DisplayId,
                    Revision,
                    Width,
                    Height);
            });

        if (!Request->ProcessRequest())
        {
            CanvasFrameRequestsInFlight.Remove(DisplayId);
        }
    }
}

void USportsTwinRuntimeSubsystem::SetConnected(const bool bInConnected){
    if (bConnected != bInConnected)
    {
        bConnected = bInConnected;
        if (bConnected)
        {
            UE_LOG(
                LogSportsTwinSubsystem,
                Display,
                TEXT("SPORTSTWIN_CONNECTION CONNECTED server=%s"),
                *ServerUrl);
        }
        else
        {
            UE_LOG(
                LogSportsTwinSubsystem,
                Warning,
                TEXT("SPORTSTWIN_CONNECTION OFFLINE server=%s"),
                *ServerUrl);
        }
        OnConnectionChanged.Broadcast(bConnected);
    }
}

FString USportsTwinRuntimeSubsystem::BuildUrl(const FString& RelativePath) const
{
    return ServerUrl + RelativePath;
}

void USportsTwinRuntimeSubsystem::UpdateCanvas(const FSportsTwinGameState& State)
{
    CanvasPixels.SetNum(CanvasWidth * CanvasHeight);

    const int32 Home = State.HomeScore;
    const int32 Away = State.AwayScore;
    for (int32 Row = 0; Row < CanvasHeight; ++Row)
    {
        for (int32 Column = 0; Column < CanvasWidth; ++Column)
        {
            const double Wave = (FMath::Sin(Column * 0.105 + Row * 0.23 + Home * 0.2) + 1.0) * 0.5;
            const double Balance = static_cast<double>(Home + 1) / static_cast<double>(Home + Away + 2);
            const int32 Red = FMath::Clamp(FMath::RoundToInt(45 + 165 * Wave * (1.0 - Balance)), 0, 255);
            const int32 Green = FMath::Clamp(FMath::RoundToInt(55 + 165 * (1.0 - Wave) * Balance), 0, 255);
            const int32 Blue = FMath::Clamp(FMath::RoundToInt(70 + 130 * FMath::Abs(0.5 - Wave)), 0, 255);
            CanvasPixels[Row * CanvasWidth + Column] = FColor(
                static_cast<uint8>(Red),
                static_cast<uint8>(Green),
                static_cast<uint8>(Blue),
                255);
        }
    }

    PushCanvasToRenderTarget();
}

void USportsTwinRuntimeSubsystem::PushCanvasToRenderTarget()
{
    UTextureRenderTarget2D* RenderTarget = CanvasRenderTarget;
    if (RenderTarget == nullptr)
    {
        return;
    }

    const int32 Width = CanvasWidth;
    const int32 Height = CanvasHeight;
    TArray<FColor> Pixels = CanvasPixels;

    FTextureRenderTargetResource* RenderTargetResource = RenderTarget->GameThread_GetRenderTargetResource();
    const bool bGenerateMips = RenderTarget->bAutoGenerateMips;
    ENQUEUE_RENDER_COMMAND(SportsTwinUpdateCanvas)(
        [RenderTargetResource, Pixels = MoveTemp(Pixels), Width, Height](FRHICommandListImmediate& RHICmdList)
        {
            if (RenderTargetResource == nullptr)
            {
                return;
            }
            FRHITexture* CanvasTextureRHI = RenderTargetResource->GetTexture2DRHI();
            const FUpdateTextureRegion2D Region(0, 0, 0, 0, Width, Height);
            RHICmdList.UpdateTexture2D(
                CanvasTextureRHI,
                0,
                Region,
                Width * static_cast<uint32>(sizeof(FColor)),
                reinterpret_cast<const uint8*>(Pixels.GetData()));
        });
    if (bGenerateMips)
    {
        RenderTarget->UpdateResourceImmediate(false);
    }
}
