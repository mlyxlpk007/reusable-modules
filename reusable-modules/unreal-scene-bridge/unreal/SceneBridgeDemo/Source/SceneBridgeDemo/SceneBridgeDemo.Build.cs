using UnrealBuildTool;

public class SceneBridgeDemo : ModuleRules
{
    public SceneBridgeDemo(ReadOnlyTargetRules Target) : base(Target)
    {
        PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
        PublicDependencyModuleNames.AddRange(new[] { "Core", "CoreUObject", "Engine", "SportsTwinRuntime" });
    }
}
