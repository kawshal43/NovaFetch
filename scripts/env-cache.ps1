# Sets build/package caches inside workspace .cache/ on E: so C: drive never fills up.
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$CacheRoot = Join-Path $RepoRoot ".cache"

$dirs = @("npm", "electron", "electron-builder", "playwright", "cargo", "cargo-target", "temp")
foreach ($d in $dirs) {
    $p = Join-Path $CacheRoot $d
    if (-not (Test-Path $p)) {
        New-Item -ItemType Directory -Force -Path $p | Out-Null
    }
}

$env:NPM_CONFIG_CACHE = Join-Path $CacheRoot "npm"
$env:ELECTRON_CACHE = Join-Path $CacheRoot "electron"
$env:electron_config_cache = $env:ELECTRON_CACHE
$env:ELECTRON_BUILDER_CACHE = Join-Path $CacheRoot "electron-builder"
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $CacheRoot "playwright"
$env:CARGO_HOME = Join-Path $CacheRoot "cargo"
$env:CARGO_TARGET_DIR = Join-Path $CacheRoot "cargo-target"
$env:TEMP = Join-Path $CacheRoot "temp"
$env:TMP = Join-Path $CacheRoot "temp"
