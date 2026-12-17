$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "env-cache.ps1")

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$ManifestPath = Join-Path $RepoRoot "apps\native-host\Cargo.toml"
$OutDir = Join-Path $RepoRoot "resources\engines\win-x64"
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

Write-Output "Building static Rust native host (x86_64-pc-windows-msvc +crt-static)..."
cargo build --manifest-path $ManifestPath --release --target x86_64-pc-windows-msvc
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$BuiltExe = Join-Path $env:CARGO_TARGET_DIR "x86_64-pc-windows-msvc\release\novafetch-native-host.exe"
$DestExe = Join-Path $OutDir "novafetch-native-host.exe"
Copy-Item -Path $BuiltExe -Destination $DestExe -Force

$Ver = & $DestExe --version
Write-Output "Built static native host: $DestExe ($Ver)"
