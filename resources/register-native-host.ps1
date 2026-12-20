param(
    [Parameter(Mandatory = $true)][string]$InstDir,
    [Parameter(Mandatory = $true)][string]$LocalAppData,
    [switch]$OpenChromeTab
)

$ErrorActionPreference = "Stop"
$InstDir = [System.IO.Path]::GetFullPath($InstDir).TrimEnd('\')
# On elevated All-Users installs NSIS expands $LOCALAPPDATA to C:\ProgramData; resolve actual user LocalAppData cleanly
$resolvedLocalAppData = [Environment]::GetFolderPath('LocalApplicationData')
if (-not $LocalAppData -or ($LocalAppData -match '(?i)ProgramData' -and $resolvedLocalAppData)) {
    $LocalAppData = $resolvedLocalAppData
}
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

# Register HKCU Native Messaging Host across all major Chromium browsers
$browserKeys = @(
    "HKCU\Software\Google\Chrome\NativeMessagingHosts\com.novafetch.native_host",
    "HKCU\Software\Microsoft\Edge\NativeMessagingHosts\com.novafetch.native_host",
    "HKCU\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\com.novafetch.native_host",
    "HKCU\Software\Vivaldi\NativeMessagingHosts\com.novafetch.native_host",
    "HKCU\Software\Chromium\NativeMessagingHosts\com.novafetch.native_host",
    "HKCU\Software\Opera Software\Opera Stable\NativeMessagingHosts\com.novafetch.native_host"
)

foreach ($key in $browserKeys) {
    try {
        & reg.exe add $key /ve /t REG_SZ /d $dest /f | Out-Null
    } catch {
        # Continue registering remaining browsers
    }
}

if ($OpenChromeTab) {
    try {
        $extDir = Join-Path $InstDir "resources\chrome-extension"
        $guideHtml = Join-Path $InstDir "resources\chrome-setup\add-to-chrome.html"

        if (Test-Path $extDir) {
            try { Set-Clipboard -Value $extDir } catch {}
        }

        $guideUri = if (Test-Path $guideHtml) {
            $baseUri = ([System.Uri]$guideHtml).AbsoluteUri
            "${baseUri}?extPath=$([System.Uri]::EscapeDataString($extDir))"
        } else {
            $null
        }

        $chromeCandidates = @(
            (Join-Path $env:ProgramFiles "Google\Chrome\Application\chrome.exe"),
            (Join-Path ${env:ProgramFiles(x86)} "Google\Chrome\Application\chrome.exe"),
            (Join-Path $LocalAppData "Google\Chrome\Application\chrome.exe"),
            (Join-Path ${env:ProgramFiles(x86)} "Microsoft\Edge\Application\msedge.exe"),
            (Join-Path $env:ProgramFiles "Microsoft\Edge\Application\msedge.exe"),
            (Join-Path $env:ProgramFiles "BraveSoftware\Brave-Browser\Application\brave.exe")
        ) | Where-Object { $_ -and (Test-Path $_) }

        $browserExe = $chromeCandidates | Select-Object -First 1
        if ($browserExe) {
            $extPageUrl = if ($browserExe -match "msedge\.exe$") { "edge://extensions" } elseif ($browserExe -match "brave\.exe$") { "brave://extensions" } else { "chrome://extensions" }
            $argList = @()
            if ($guideUri) { $argList += $guideUri }
            $argList += $extPageUrl
            Start-Process -FilePath $browserExe -ArgumentList $argList
        } elseif ($guideUri) {
            Start-Process -FilePath $guideUri
        }
    } catch {
        # Never block installer finish if no browser is installed
    }
}
