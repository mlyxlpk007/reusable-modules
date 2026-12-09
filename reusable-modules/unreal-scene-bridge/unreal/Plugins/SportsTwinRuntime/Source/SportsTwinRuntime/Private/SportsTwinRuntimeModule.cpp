#include "Interfaces/IPluginManager.h"
#include "Modules/ModuleManager.h"
#include "ShaderCore.h"

class FSportsTwinRuntimeModule final : public IModuleInterface
{
public:
    virtual void StartupModule() override
    {
        const TSharedPtr<IPlugin> Plugin = IPluginManager::Get().FindPlugin(TEXT("SportsTwinRuntime"));
        if (Plugin.IsValid())
        {
            const FString ShaderDirectory = FPaths::Combine(Plugin->GetBaseDir(), TEXT("Shaders"));
            AddShaderSourceDirectoryMapping(TEXT("/Plugin/SportsTwinRuntime"), ShaderDirectory);
        }
    }
};

IMPLEMENT_MODULE(FSportsTwinRuntimeModule, SportsTwinRuntime)
