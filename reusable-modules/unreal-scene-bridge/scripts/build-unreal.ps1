[CmdletBinding()]
param([Parameter(Mandatory = $true)][string]$UnrealRoot)
$ErrorActionPreference = 'Stop'
$moduleRoot = Split-Path -Parent $PSScriptRoot
$build = Join-Path $UnrealRoot 'Engine\Build\BatchFiles\Build.bat'
$project = Join-Path $moduleRoot 'unreal\SceneBridgeDemo\SceneBridgeDemo.uproject'
if (-not (Test-Path -LiteralPath $build -PathType Leaf)) { throw "Missing UE build tool: $build" }
& $build SceneBridgeDemoEditor Win64 Development "-Project=$project" -WaitMutex -NoHotReloadFromIDE
if ($LASTEXITCODE -ne 0) { throw "Extracted plugin build failed: $LASTEXITCODE" }
