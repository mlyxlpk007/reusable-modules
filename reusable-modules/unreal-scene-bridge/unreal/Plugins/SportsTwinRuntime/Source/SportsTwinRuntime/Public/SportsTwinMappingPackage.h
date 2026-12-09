#pragma once

#include "CoreMinimal.h"

struct SPORTSTWINRUNTIME_API FSportsTwinMappingTexel
{
    FVector2f CanvasUv = FVector2f::ZeroVector;
    FVector3f PositionMeters = FVector3f::ZeroVector;
    FVector3f SurfaceNormal = FVector3f::UpVector;
    FVector3f TangentU = FVector3f::ForwardVector;
    FVector3f TangentV = FVector3f::RightVector;
    int32 SurfaceTriangleIndex = INDEX_NONE;
};

struct SPORTSTWINRUNTIME_API FSportsTwinBakedDisplay
{
    FString Id;
    FIntPoint LogicalResolution = FIntPoint::ZeroValue;
    double PixelPitchMeters = 0.0;
    double PackageDiameterMeters = 0.0;
    double SubpixelSpreadRatio = 0.0;
    double BrightnessNits = 0.0;
    double Gamma = 0.0;
    double BlackMatrixRatio = 0.0;
    FVector3d WhiteBalance = FVector3d::OneVector;
    TArray<FSportsTwinMappingTexel> Texels;

    const FSportsTwinMappingTexel* GetTexel(const int32 Column, const int32 Row) const
    {
        if (Column < 0 || Row < 0 || Column >= LogicalResolution.X || Row >= LogicalResolution.Y)
        {
            return nullptr;
        }

        return &Texels[(Row * LogicalResolution.X) + Column];
    }
};

struct SPORTSTWINRUNTIME_API FSportsTwinBakedVenue
{
    FString VenueId;
    FIntPoint CanvasResolution = FIntPoint::ZeroValue;
    TArray<FSportsTwinBakedDisplay> Displays;
};

class SPORTSTWINRUNTIME_API FSportsTwinMappingPackageReader
{
public:
    static bool LoadFromFile(const FString& Path, FSportsTwinBakedVenue& OutVenue, FString& OutError);
};
