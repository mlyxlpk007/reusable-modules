[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)] [string] $UnrealRoot
)

$ErrorActionPreference = 'Stop'
$resourceRoot = Join-Path $UnrealRoot 'Engine\Plugins\Media\PixelStreaming2\Resources\WebServers'
$playerSource = Join-Path $resourceRoot 'SignallingWebServer\www\player.js'
$licenseSource = Join-Path $resourceRoot 'LICENSE.md'
$downloadVersion = Join-Path $resourceRoot 'DOWNLOAD_VERSION'
foreach ($required in @($playerSource, $licenseSource, $downloadVersion)) {
    if (-not (Test-Path -LiteralPath $required -PathType Leaf)) {
        throw "Required Epic frontend file is missing: $required. Prepare the matching Pixel Streaming Infrastructure frontend for this UE installation first."
    }
}
$destination = Join-Path $PSScriptRoot 'vendor\epic-pixel-streaming'
New-Item -ItemType Directory -Path $destination -Force | Out-Null
Copy-Item -LiteralPath $playerSource -Destination (Join-Path $destination 'player.js') -Force
Copy-Item -LiteralPath $licenseSource -Destination (Join-Path $destination 'LICENSE.md') -Force
$provenance = [ordered]@{
    source = 'Engine/Plugins/Media/PixelStreaming2/Resources/WebServers/SignallingWebServer/www/player.js'
    upstream = 'https://github.com/EpicGamesExt/PixelStreamingInfrastructure'
    infrastructureVersion = (Get-Content -LiteralPath $downloadVersion -Raw).Trim()
    sha256 = (Get-FileHash -LiteralPath $playerSource -Algorithm SHA256).Hash.ToLowerInvariant()
    note = 'Copied unchanged from the consuming project UE installation; this is a generated deployment dependency.'
}
$provenance | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $destination 'provenance.json') -Encoding utf8
Write-Output "Prepared official frontend $($provenance.infrastructureVersion); SHA256=$($provenance.sha256)"
