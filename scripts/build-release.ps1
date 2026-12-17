$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "env-cache.ps1")

npm run generate:icons
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm run fetch:engines
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm run build:native-host
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm run build
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm run build:extension
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm run package:win
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
node scripts/generate-release-metadata.mjs
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Write-Output "All NovaFetch release artifacts built and verified."
