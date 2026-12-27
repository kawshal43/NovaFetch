$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "env-cache.ps1")

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$DesktopDir = Join-Path $RepoRoot "apps\desktop"
$ReleaseDir = Join-Path $RepoRoot "release"
New-Item -ItemType Directory -Force -Path $ReleaseDir | Out-Null

Write-Output "Packaging NovaFetch Windows x64 NSIS Installer and Portable build..."
Push-Location $DesktopDir
try {
    $env:CSC_IDENTITY_AUTO_DISCOVERY = "false"
    & (Join-Path $RepoRoot "node_modules\.bin\electron-builder.cmd") --win --x64 --publish never --config electron-builder.yml
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
} finally {
    Pop-Location
}

$DesktopPkg = Get-Content (Join-Path $DesktopDir "package.json") -Raw | ConvertFrom-Json
$Version = $DesktopPkg.version
$OutDir = Join-Path $DesktopDir "release-out"
$Copied = 0
foreach ($name in @("NovaFetch-Setup-$Version-x64.exe", "NovaFetch-Portable-$Version-x64.exe")) {
    $src = Join-Path $OutDir $name
    if (Test-Path $src) {
        Copy-Item -Path $src -Destination (Join-Path $ReleaseDir $name) -Force
        Write-Output "Copied release artifact: release\$name"
        $Copied++
    }
}
if ($Copied -eq 0) {
    Write-Error "No expected Windows release artifacts found in $OutDir for version $Version"
    exit 1
}
