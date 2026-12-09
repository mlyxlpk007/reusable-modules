#pragma once

#include "CoreMinimal.h"
#include "GameFramework/Actor.h"
#include "SportsTwinTypes.h"
#include "SportsTwinSceneBindings.generated.h"

class ALight;
class ULightComponent;
class UMeshComponent;
class UMaterialInstanceDynamic;
class USportsTwinRuntimeSubsystem;

/** Small opt-in adapter extracted from the source project's GameMode callbacks.
 * Only explicit lights/surfaces are affected; this actor does not scan a venue.
 */
UCLASS(BlueprintType, Blueprintable)
class SPORTSTWINRUNTIME_API ASportsTwinSceneBindings : public AActor
{
    GENERATED_BODY()
public:
    ASportsTwinSceneBindings();
    virtual void BeginPlay() override;
    virtual void EndPlay(const EEndPlayReason::Type Reason) override;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Scene Bridge")
    TArray<TObjectPtr<ALight>> ControlledLights;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Scene Bridge")
    TObjectPtr<UMeshComponent> TextureSurface;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Scene Bridge")
    int32 SurfaceMaterialIndex = 0;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category="Scene Bridge")
    FName SurfaceTextureParameter = TEXT("SurfaceTexture");

private:
    UFUNCTION()
    void ApplyVisualSettings(const FSportsTwinVisualSettings& Settings);
    UFUNCTION()
    void ApplySurfaceTexture(UTexture2D* Texture);

    UPROPERTY(Transient) TObjectPtr<USportsTwinRuntimeSubsystem> Bridge;
    UPROPERTY(Transient) TObjectPtr<UMaterialInstanceDynamic> SurfaceMaterial;
    struct FLightBaseline { TWeakObjectPtr<ULightComponent> Light; float Intensity = 0; };
    TArray<FLightBaseline> LightBaselines;
};
