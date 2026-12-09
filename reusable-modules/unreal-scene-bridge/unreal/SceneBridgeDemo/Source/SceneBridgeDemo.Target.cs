using UnrealBuildTool;
using System.Collections.Generic;

public class SceneBridgeDemoTarget : TargetRules
{
    public SceneBridgeDemoTarget(TargetInfo Target) : base(Target)
    {
        Type = TargetType.Game;
        DefaultBuildSettings = BuildSettingsVersion.V7;
        IncludeOrderVersion = EngineIncludeOrderVersion.Latest;
        ExtraModuleNames.Add("SceneBridgeDemo");
    }
}
