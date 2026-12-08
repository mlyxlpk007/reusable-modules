param(
    [string]$PackagesPath,
    [switch]$NoRestore
)
$ErrorActionPreference = 'Stop'
$moduleRoot = Split-Path $PSScriptRoot -Parent
$savedEnvironment = @{}
$environmentNames = @('APPDATA', 'DOTNET_CLI_HOME', 'NUGET_PACKAGES', 'NUGET_HTTP_CACHE_PATH', 'NUGET_PLUGINS_CACHE_PATH', 'DOTNET_GENERATE_ASPNET_CERTIFICATE', 'DOTNET_ADD_GLOBAL_TOOLS_TO_PATH', 'DOTNET_CLI_TELEMETRY_OPTOUT')
foreach ($name in $environmentNames) { $savedEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process') }
Push-Location $moduleRoot
try {
    $env:APPDATA = Join-Path $moduleRoot '.build-profile'
    $env:DOTNET_CLI_HOME = Join-Path $moduleRoot '.build-profile\dotnet-home'
    $env:NUGET_PACKAGES = if ($PackagesPath) { [IO.Path]::GetFullPath($PackagesPath) } else { Join-Path $moduleRoot '.packages' }
    $env:NUGET_HTTP_CACHE_PATH = Join-Path $moduleRoot '.build-profile\nuget-http'
    $env:NUGET_PLUGINS_CACHE_PATH = Join-Path $moduleRoot '.build-profile\nuget-plugins'
    $env:DOTNET_GENERATE_ASPNET_CERTIFICATE = 'false'
    $env:DOTNET_ADD_GLOBAL_TOOLS_TO_PATH = 'false'
    $env:DOTNET_CLI_TELEMETRY_OPTOUT = '1'
    foreach ($path in @($env:APPDATA, $env:DOTNET_CLI_HOME, $env:NUGET_PACKAGES, $env:NUGET_HTTP_CACHE_PATH, $env:NUGET_PLUGINS_CACHE_PATH)) { [IO.Directory]::CreateDirectory($path) | Out-Null }
    if (-not $NoRestore) {
        dotnet restore dotWYSIWYG.slnx --configfile NuGet.Config --packages $env:NUGET_PACKAGES -p:NuGetAudit=false --nologo
        if ($LASTEXITCODE -ne 0) { throw 'dotWYSIWYG dependency restore failed.' }
    }
    dotnet build dotWYSIWYG.slnx -c Release --no-restore --nologo
    if ($LASTEXITCODE -ne 0) { throw 'dotWYSIWYG standalone build failed.' }
    $output = Join-Path $moduleRoot 'artifacts\verification'
    [IO.Directory]::CreateDirectory($output) | Out-Null
    $report = Join-Path $output 'results.json'
    if (Test-Path -LiteralPath $report) { Remove-Item -LiteralPath $report }
    $app = Join-Path $moduleRoot 'tests\DotWYSIWYG.Verification\bin\Release\net10.0-windows\DotWYSIWYG.Verification.exe'
    $process = Start-Process -FilePath $app -ArgumentList @('"' + $output + '"') -WorkingDirectory $moduleRoot -WindowStyle Hidden -PassThru
    $timer = [Diagnostics.Stopwatch]::StartNew()
    while (-not $process.WaitForExit(500)) {
        if ($timer.Elapsed.TotalSeconds -gt 120) { $process.Kill(); throw 'dotWYSIWYG verification timed out after 120 seconds.' }
    }
    if ($process.ExitCode -ne 0) { throw "dotWYSIWYG native verification exited with $($process.ExitCode). See $output." }
    if (-not (Test-Path -LiteralPath $report)) { throw "Verification did not produce $report." }
    $result = Get-Content -LiteralPath $report -Raw | ConvertFrom-Json
    if ($result.failed -ne 0 -or $result.passed -lt 1) { throw "Native verification failed: $($result.failed) of $($result.total) scenarios." }
    if (-not (Test-Path -LiteralPath (Join-Path $output 'editor.png'))) { throw 'Native editor capture was not created.' }
    Write-Host "PASS: $($result.passed) dotWYSIWYG native scenarios. $report"
} finally {
    foreach ($name in $environmentNames) { [Environment]::SetEnvironmentVariable($name, $savedEnvironment[$name], 'Process') }
    Pop-Location
}
