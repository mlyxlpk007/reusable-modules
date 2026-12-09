#pragma once

#include "CoreMinimal.h"
#include "Subsystems/GameInstanceSubsystem.h"
#include "Tickable.h"
#include "SportsTwinTypes.h"
#include "SportsTwinRuntimeSubsystem.generated.h"

class UTextureRenderTarget2D;
class UTexture2D;

USTRUCT()
struct SPORTSTWINRUNTIME_API FSportsTwinCanvasFrame
{
    GENERATED_BODY()

    TArray<uint8> Pixels;
    FString Epoch;
    int64 Revision = 0;
    int32 Width = 0;
    int32 Height = 0;
    double ReceivedSeconds = 0.0;
};

UCLASS()
class SPORTSTWINRUNTIME_API USportsTwinRuntimeSubsystem final
    : public UGameInstanceSubsystem
    , public FTickableGameObject
{
    GENERATED_BODY()

public:
    virtual void Initialize(FSubsystemCollectionBase& Collection) override;
    virtual void Deinitialize() override;
    virtual void Tick(float DeltaTime) override;
    virtual TStatId GetStatId() const override;
    virtual bool IsTickable() const override { return !IsTemplate(); }
    virtual UWorld* GetTickableGameObjectWorld() const override;

    UFUNCTION(BlueprintCallable, Category = "Sports Twin")
    void SetServerUrl(const FString& InServerUrl);

    UFUNCTION(BlueprintPure, Category = "Sports Twin")
    const FString& GetServerUrl() const { return ServerUrl; }

    UFUNCTION(BlueprintPure, Category = "Sports Twin")
    bool IsConnected() const { return bConnected; }

    UFUNCTION(BlueprintPure, Category = "Sports Twin")
    const FSportsTwinGameState& GetGameState() const { return GameState; }

    UFUNCTION(BlueprintPure, Category = "Sports Twin|Visual Settings")
    const FSportsTwinVisualSettings& GetVisualSettings() const { return VisualSettings; }

    UFUNCTION(BlueprintPure, Category = "Sports Twin|Visual Settings")
    UTexture2D* GetCourtTexture() const { return CourtTexture; }

    UFUNCTION(BlueprintCallable, Category = "Sports Twin|Display")
    void RequestPixelMapping(const FString& DisplayId, int32 LogicalColumn, int32 LogicalRow);

    UFUNCTION(BlueprintCallable, Category = "Sports Twin|Display")
    void RegisterLedDisplay(const FString& DisplayId, int32 Width, int32 Height);

    UFUNCTION(BlueprintCallable, Category = "Sports Twin|Display")
    void UnregisterLedDisplay(const FString& DisplayId);

    UFUNCTION(BlueprintPure, Category = "Sports Twin|Display")
    int64 GetCanvasFrameRevision(const FString& DisplayId) const;

    UFUNCTION(BlueprintPure, Category = "Sports Twin|Display")
    int32 GetCanvasFrameWidth(const FString& DisplayId) const;

    UFUNCTION(BlueprintPure, Category = "Sports Twin|Display")
    int32 GetCanvasFrameHeight(const FString& DisplayId) const;

    const TArray<uint8>* GetCanvasFramePixels(const FString& DisplayId) const;

    UFUNCTION(BlueprintPure, Category = "Sports Twin|Display")
    UTextureRenderTarget2D* GetCanvasRenderTarget() const { return CanvasRenderTarget; }

    UFUNCTION(BlueprintPure, Category = "Sports Twin|Coordinates")
    static FVector MetersRightHandedToUnreal(const FVector& PositionMeters);

    UFUNCTION(BlueprintPure, Category = "Sports Twin|Coordinates")
    static FVector DirectionRightHandedToUnreal(const FVector& Direction);

    UPROPERTY(BlueprintAssignable, Category = "Sports Twin")
    FSportsTwinGameStateUpdated OnGameStateUpdated;

    UPROPERTY(BlueprintAssignable, Category = "Sports Twin")
    FSportsTwinPixelMappingReceived OnPixelMappingReceived;

    UPROPERTY(BlueprintAssignable, Category = "Sports Twin")
    FSportsTwinConnectionChanged OnConnectionChanged;

    UPROPERTY(BlueprintAssignable, Category = "Sports Twin|Display")
    FSportsTwinCanvasFrameReceived OnCanvasFrameReceived;

    UPROPERTY(BlueprintAssignable, Category = "Sports Twin|Visual Settings")
    FSportsTwinVisualSettingsUpdated OnVisualSettingsUpdated;

    UPROPERTY(BlueprintAssignable, Category = "Sports Twin|Visual Settings")
    FSportsTwinCourtTextureUpdated OnCourtTextureUpdated;

private:
    void PollGameState();
    void PollCanvasFrames();
    void PollVisualSettings();
    void RequestCourtTexture(const FString& TextureUrl);
    void SetConnected(bool bInConnected);
    FString BuildUrl(const FString& RelativePath) const;
    void UpdateCanvas(const FSportsTwinGameState& State);
    void PushCanvasToRenderTarget();

    UPROPERTY(Transient)
    FSportsTwinGameState GameState;

    UPROPERTY(Transient)
    FSportsTwinVisualSettings VisualSettings;

    UPROPERTY(Transient)
    TObjectPtr<UTexture2D> CourtTexture;

    UPROPERTY(Transient)
    TObjectPtr<UTextureRenderTarget2D> CanvasRenderTarget;

    TArray<FColor> CanvasPixels;
    int32 CanvasWidth = 192;
    int32 CanvasHeight = 24;

    TMap<FString, FSportsTwinCanvasFrame> CanvasFrames;
    TMap<FString, FIntPoint> RegisteredDisplays;
    TMap<FString, int32> DisplayRegistrationCounts;
    TSet<FString> CanvasFrameRequestsInFlight;

    FString ServerUrl = TEXT("http://127.0.0.1:9999");
    float PollIntervalSeconds = 0.25f;
    float CanvasFramePollIntervalSeconds = 0.5f;
    float TimeUntilNextPoll = 0.0f;
    float TimeUntilNextCanvasFramePoll = 0.0f;
    float TimeUntilNextVisualSettingsPoll = 0.0f;
    bool bGameStateRequestInFlight = false;
    bool bVisualSettingsRequestInFlight = false;
    bool bCourtTextureRequestInFlight = false;
    FString PendingCourtTextureUrl;
    FString LoadedCourtTextureUrl;
    bool bConnected = false;
};
