#include "SportsTwinMappingPackage.h"

#include "HAL/FileManager.h"
#include "Misc/FileHelper.h"

namespace SportsTwinMappingBinary
{
    constexpr uint32 Version = 1;

    class FCursor
    {
    public:
        explicit FCursor(const TArray<uint8>& InBytes) : Bytes(InBytes) {}

        template <typename TValue>
        bool Read(TValue& OutValue)
        {
            if (Offset + sizeof(TValue) > Bytes.Num())
            {
                return false;
            }

            FMemory::Memcpy(&OutValue, Bytes.GetData() + Offset, sizeof(TValue));
            Offset += sizeof(TValue);
            return true;
        }

        bool ReadUtf8(FString& OutValue)
        {
            int32 Length = 0;
            if (!Read(Length) || Length < 0 || Length > 1024 * 1024 || Offset + Length > Bytes.Num())
            {
                return false;
            }

            FUTF8ToTCHAR Converter(reinterpret_cast<const ANSICHAR*>(Bytes.GetData() + Offset), Length);
            OutValue = FString(Converter.Length(), Converter.Get());
            Offset += Length;
            return true;
        }

        bool ReadMagic()
        {
            if (Offset + 4 > Bytes.Num())
            {
                return false;
            }

            const bool bMatches = Bytes[Offset] == 'S' && Bytes[Offset + 1] == 'T' &&
                Bytes[Offset + 2] == 'M' && Bytes[Offset + 3] == 'P';
            Offset += 4;
            return bMatches;
        }

        bool IsAtEnd() const { return Offset == Bytes.Num(); }

    private:
        const TArray<uint8>& Bytes;
        int32 Offset = 0;
    };

    static bool ReadVector3f(FCursor& Cursor, FVector3f& OutValue)
    {
        return Cursor.Read(OutValue.X) && Cursor.Read(OutValue.Y) && Cursor.Read(OutValue.Z);
    }
}

bool FSportsTwinMappingPackageReader::LoadFromFile(
    const FString& Path,
    FSportsTwinBakedVenue& OutVenue,
    FString& OutError)
{
    TArray<uint8> Bytes;
    if (!FFileHelper::LoadFileToArray(Bytes, *Path))
    {
        OutError = FString::Printf(TEXT("Unable to read mapping package: %s"), *Path);
        return false;
    }

    SportsTwinMappingBinary::FCursor Cursor(Bytes);
    if (!Cursor.ReadMagic())
    {
        OutError = TEXT("Invalid SportsTwin mapping package magic.");
        return false;
    }

    uint32 FormatVersion = 0;
    int32 DisplayCount = 0;
    if (!Cursor.Read(FormatVersion) || FormatVersion != SportsTwinMappingBinary::Version ||
        !Cursor.ReadUtf8(OutVenue.VenueId) ||
        !Cursor.Read(OutVenue.CanvasResolution.X) ||
        !Cursor.Read(OutVenue.CanvasResolution.Y) ||
        !Cursor.Read(DisplayCount) || DisplayCount < 0 || DisplayCount > 1024)
    {
        OutError = TEXT("Invalid SportsTwin mapping package header.");
        return false;
    }

    OutVenue.Displays.Reset(DisplayCount);
    for (int32 DisplayIndex = 0; DisplayIndex < DisplayCount; ++DisplayIndex)
    {
        FSportsTwinBakedDisplay& Display = OutVenue.Displays.AddDefaulted_GetRef();
        int32 TexelCount = 0;
        if (!Cursor.ReadUtf8(Display.Id) ||
            !Cursor.Read(Display.LogicalResolution.X) ||
            !Cursor.Read(Display.LogicalResolution.Y) ||
            !Cursor.Read(Display.PixelPitchMeters) ||
            !Cursor.Read(Display.PackageDiameterMeters) ||
            !Cursor.Read(Display.SubpixelSpreadRatio) ||
            !Cursor.Read(Display.BrightnessNits) ||
            !Cursor.Read(Display.Gamma) ||
            !Cursor.Read(Display.BlackMatrixRatio) ||
            !Cursor.Read(Display.WhiteBalance.X) ||
            !Cursor.Read(Display.WhiteBalance.Y) ||
            !Cursor.Read(Display.WhiteBalance.Z) ||
            !Cursor.Read(TexelCount) ||
            TexelCount != Display.LogicalResolution.X * Display.LogicalResolution.Y)
        {
            OutError = FString::Printf(TEXT("Invalid mapping header for display %d."), DisplayIndex);
            return false;
        }

        Display.Texels.SetNumUninitialized(TexelCount);
        for (FSportsTwinMappingTexel& Texel : Display.Texels)
        {
            if (!Cursor.Read(Texel.CanvasUv.X) ||
                !Cursor.Read(Texel.CanvasUv.Y) ||
                !SportsTwinMappingBinary::ReadVector3f(Cursor, Texel.PositionMeters) ||
                !SportsTwinMappingBinary::ReadVector3f(Cursor, Texel.SurfaceNormal) ||
                !SportsTwinMappingBinary::ReadVector3f(Cursor, Texel.TangentU) ||
                !SportsTwinMappingBinary::ReadVector3f(Cursor, Texel.TangentV) ||
                !Cursor.Read(Texel.SurfaceTriangleIndex))
            {
                OutError = FString::Printf(TEXT("Mapping texels for display '%s' are truncated."), *Display.Id);
                return false;
            }
        }
    }

    if (!Cursor.IsAtEnd())
    {
        OutError = TEXT("Mapping package contains unexpected trailing data.");
        return false;
    }

    return true;
}
