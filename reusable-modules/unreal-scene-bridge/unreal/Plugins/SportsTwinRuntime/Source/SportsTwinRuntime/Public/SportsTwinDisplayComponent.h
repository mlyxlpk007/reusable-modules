#pragma once

#include "CoreMinimal.h"
#include "Components/ActorComponent.h"
#include "SportsTwinTypes.h"
#include "SportsTwinDisplayComponent.generated.h"

class UMaterialInstanceDynamic;
class UMeshComponent;
class UTexture;

UCLASS(ClassGroup = (SportsTwin), meta = (BlueprintSpawnableComponent))
class SPORTSTWINRUNTIME_API USportsTwinDisplayComponent final : public UActorComponent
{
    GENERATED_BODY()

public:
    USportsTwinDisplayComponent();

    virtual void BeginPlay() override;

    UFUNCTION(BlueprintCallable, Category = "Sports Twin|Display")
    void ApplyLedMaterialParameters();

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Display")
    TObjectPtr<UMeshComponent> TargetMesh;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Display")
    int32 MaterialIndex = 0;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Display")
    FString DisplayId = TEXT("north-ribbon");

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Display")
    FIntPoint LogicalResolution = FIntPoint(192, 24);

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Display")
    FVector4 CanvasRegionUv = FVector4(0.0, 0.0, 1.0, 0.5);

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Display")
    FSportsTwinLedOptics Optics;

    UPROPERTY(EditAnywhere, BlueprintReadWrite, Category = "Sports Twin|Display")
    TObjectPtr<UTexture> CanvasTexture;

    UPROPERTY(VisibleAnywhere, BlueprintReadOnly, Transient, Category = "Sports Twin|Display")
    TObjectPtr<UMaterialInstanceDynamic> DynamicMaterial;
};
