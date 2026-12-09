#include "SportsTwinSceneBindings.h"
#include "SportsTwinRuntimeSubsystem.h"
#include "Components/LightComponent.h"
#include "Components/MeshComponent.h"
#include "Engine/GameInstance.h"
#include "Engine/Light.h"
#include "Engine/Texture2D.h"
#include "Materials/MaterialInstanceDynamic.h"

ASportsTwinSceneBindings::ASportsTwinSceneBindings()
{
    PrimaryActorTick.bCanEverTick = false;
}

void ASportsTwinSceneBindings::BeginPlay()
{
    Super::BeginPlay();
    for (ALight* Actor : ControlledLights)
        if (Actor && Actor->GetLightComponent())
            LightBaselines.Add({Actor->GetLightComponent(), Actor->GetLightComponent()->Intensity});
    if (TextureSurface)
        SurfaceMaterial = TextureSurface->CreateDynamicMaterialInstance(SurfaceMaterialIndex);
    if (UGameInstance* Instance = GetGameInstance())
        Bridge = Instance->GetSubsystem<USportsTwinRuntimeSubsystem>();
    if (Bridge)
    {
        Bridge->OnVisualSettingsUpdated.AddDynamic(this, &ASportsTwinSceneBindings::ApplyVisualSettings);
        // The legacy HTTP field is called courtTextureUrl; any scene surface
        // may consume it. No basketball geometry or material is required.
        Bridge->OnCourtTextureUpdated.AddDynamic(this, &ASportsTwinSceneBindings::ApplySurfaceTexture);
        ApplyVisualSettings(Bridge->GetVisualSettings());
        ApplySurfaceTexture(Bridge->GetCourtTexture());
    }
}

void ASportsTwinSceneBindings::EndPlay(const EEndPlayReason::Type Reason)
{
    if (Bridge)
    {
        Bridge->OnVisualSettingsUpdated.RemoveDynamic(this, &ASportsTwinSceneBindings::ApplyVisualSettings);
        Bridge->OnCourtTextureUpdated.RemoveDynamic(this, &ASportsTwinSceneBindings::ApplySurfaceTexture);
    }
    Bridge = nullptr;
    SurfaceMaterial = nullptr;
    LightBaselines.Reset();
    Super::EndPlay(Reason);
}

void ASportsTwinSceneBindings::ApplyVisualSettings(const FSportsTwinVisualSettings& Settings)
{
    const float Scale = FMath::Clamp(Settings.LightBrightnessScale, 0.f, 2.f);
    for (const FLightBaseline& Baseline : LightBaselines)
        if (ULightComponent* Light = Baseline.Light.Get())
            Light->SetIntensity(Baseline.Intensity * Scale);
}

void ASportsTwinSceneBindings::ApplySurfaceTexture(UTexture2D* Texture)
{
    if (SurfaceMaterial && Texture)
        SurfaceMaterial->SetTextureParameterValue(SurfaceTextureParameter, Texture);
}
