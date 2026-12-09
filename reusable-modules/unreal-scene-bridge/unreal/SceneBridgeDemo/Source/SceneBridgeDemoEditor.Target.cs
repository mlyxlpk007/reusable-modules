using UnrealBuildTool;
using System.Collections.Generic;

public class SceneBridgeDemoEditorTarget : TargetRules
{
    public SceneBridgeDemoEditorTarget(TargetInfo Target) : base(Target)
    {
        Type = TargetType.Editor;
        DefaultBuildSettings = BuildSettingsVersion.V7;
        IncludeOrderVersion = EngineIncludeOrderVersion.Latest;
        ExtraModuleNames.Add("SceneBridgeDemo");
    }
}
