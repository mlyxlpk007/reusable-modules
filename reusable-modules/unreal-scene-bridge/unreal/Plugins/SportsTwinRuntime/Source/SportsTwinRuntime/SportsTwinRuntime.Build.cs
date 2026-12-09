using UnrealBuildTool;

public class SportsTwinRuntime : ModuleRules
{
    public SportsTwinRuntime(ReadOnlyTargetRules Target) : base(Target)
    {
        PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;

        PublicDependencyModuleNames.AddRange(new[]
        {
            "Core",
            "CoreUObject",
            "Engine"
        });

        PrivateDependencyModuleNames.AddRange(new[]
        {
            "HTTP",
            "CinematicCamera",
            "ImageWrapper",
            "Json",
            "JsonUtilities",
            "PixelStreaming2",
            "PixelStreaming2Core",
            "PixelStreaming2Servers",
            "Projects",
            "RHI",
            "RenderCore"
        });
    }
}
