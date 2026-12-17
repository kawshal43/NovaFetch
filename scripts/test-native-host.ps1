$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "env-cache.ps1")

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$ManifestPath = Join-Path $RepoRoot "apps\native-host\Cargo.toml"

Write-Output "Running Rust native host unit tests..."
cargo test --manifest-path $ManifestPath
exit $LASTEXITCODE
