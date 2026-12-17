param(
    [Parameter(Mandatory = $true)][string]$InstDir,
    [Parameter(Mandatory = $true)][string]$LocalAppData
)

$ErrorActionPreference = "Stop"
$exe = Join-Path $InstDir "resources\engines\win-x64\novafetch-native-host.exe"
$extIdFile = Join-Path $InstDir "resources\extension-id.txt"
$extId = if (Test-Path $extIdFile) { (Get-Content $extIdFile -Raw).Trim() } else { "fihfdnnodmambpgbhjcnhljleejcddha" }

$manifestDir = Join-Path $LocalAppData "NovaFetch\native-messaging"
New-Item -ItemType Directory -Force -Path $manifestDir | Out-Null

$manifestObj = [ordered]@{
    name            = "com.novafetch.native_host"
    description     = "NovaFetch Download Manager Native Messaging Host"
    path            = $exe
    type            = "stdio"
    allowed_origins = @("chrome-extension://$extId/")
}
$json = $manifestObj | ConvertTo-Json -Depth 4

$dest = Join-Path $manifestDir "com.novafetch.native_host.json"
[System.IO.File]::WriteAllText($dest, $json, [System.Text.UTF8Encoding]::new($false))

$sibling = Join-Path (Split-Path $exe) "com.novafetch.native_host.json"
try {
    [System.IO.File]::WriteAllText($sibling, $json, [System.Text.UTF8Encoding]::new($false))
} catch {
    # Ignore if installation directory is read-only
}
