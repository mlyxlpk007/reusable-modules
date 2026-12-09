#include "SportsTwinDisplayComponent.h"

#include "Components/MeshComponent.h"
#include "Engine/GameInstance.h"
#include "Engine/TextureRenderTarget2D.h"
#include "Materials/MaterialInstanceDynamic.h"
#include "SportsTwinRuntimeSubsystem.h"

USportsTwinDisplayComponent::USportsTwinDisplayComponent()
{
    PrimaryComponentTick.bCanEverTick = false;
}

namespace
{
    constexpr double ComponentReferenceLedBrightnessNits = 3000.0;
    constexpr double ComponentReferenceMaterialEmissive = 8.0;
    constexpr double ComponentDesiredFarFieldFillRatio = 1.0;

    void DisableComponentEmissiveReflections(UPrimitiveComponent* Component)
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
}

void USportsTwinDisplayComponent::BeginPlay()
{
    Super::BeginPlay();

    if (!TargetMesh)
    {
        TargetMesh = GetOwner() ? GetOwner()->FindComponentByClass<UMeshComponent>() : nullptr;
    }

    if (!CanvasTexture)
    {
        UGameInstance* GameInstance = GetOwner() ? GetOwner()->GetGameInstance() : nullptr;
        if (GameInstance)
        {
            if (USportsTwinRuntimeSubsystem* Subsystem =
                    GameInstance->GetSubsystem<USportsTwinRuntimeSubsystem>())
            {
                CanvasTexture = Subsystem->GetCanvasRenderTarget();
            }
        }
    }

    if (TargetMesh)
    {
        DisableComponentEmissiveReflections(TargetMesh);
        DynamicMaterial = TargetMesh->CreateDynamicMaterialInstance(MaterialIndex);
        ApplyLedMaterialParameters();
    }
}

void USportsTwinDisplayComponent::ApplyLedMaterialParameters()
{
    if (!DynamicMaterial)
    {
        return;
    }

    const double SafePitch = FMath::Max(Optics.PixelPitchMeters, 0.000001);
    const double EmitterRadius =
        (Optics.PackageDiameterMeters * (1.0 - Optics.BlackMatrixRatio)) / (6.0 * SafePitch);

    DynamicMaterial->SetVectorParameterValue(
        TEXT("LogicalResolution"),
        FLinearColor(LogicalResolution.X, LogicalResolution.Y, 0.0f, 0.0f));
    DynamicMaterial->SetVectorParameterValue(
        TEXT("CanvasRegionUv"),
        FLinearColor(CanvasRegionUv.X, CanvasRegionUv.Y, CanvasRegionUv.Z, CanvasRegionUv.W));
    DynamicMaterial->SetScalarParameterValue(TEXT("CanvasRegionUvMaxY"), CanvasRegionUv.W);
    DynamicMaterial->SetVectorParameterValue(TEXT("WhiteBalance"), Optics.WhiteBalance);
    DynamicMaterial->SetScalarParameterValue(TEXT("LedGamma"), 1.0);
    DynamicMaterial->SetScalarParameterValue(TEXT("EmitterRadius"), EmitterRadius);
    DynamicMaterial->SetScalarParameterValue(TEXT("SubpixelSpread"), Optics.SubpixelSpreadRatio);
    const double IntensityScale = FMath::Clamp(
        Optics.BrightnessNits / ComponentReferenceLedBrightnessNits,
        0.0,
        2.0) * ComponentReferenceMaterialEmissive;
    DynamicMaterial->SetScalarParameterValue(TEXT("IntensityScale"), IntensityScale);
    DynamicMaterial->SetScalarParameterValue(TEXT("AntiAliasStart"), Optics.AntiAliasStart);
    DynamicMaterial->SetScalarParameterValue(TEXT("AntiAliasEnd"), Optics.AntiAliasEnd);
    DynamicMaterial->SetScalarParameterValue(
        TEXT("FarFieldFillRatio"),
        Optics.FarFieldFillRatio <= 0.38 ? ComponentDesiredFarFieldFillRatio : Optics.FarFieldFillRatio);

    if (CanvasTexture)
    {
        DynamicMaterial->SetTextureParameterValue(TEXT("CanvasTexture"), CanvasTexture);
    }
}
