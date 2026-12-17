# NovaFetch Installation Guide (Windows 10 / Windows 11 x64)

## System Requirements
- **OS:** Windows 11 x64 or Windows 10 x64 (1903 or newer)
- **Prerequisites:** **None.** No Python, Node.js, Go, Rust, VC++ Redistributable, FFmpeg, aria2, or yt-dlp installation is required. All verified static engines are bundled.
- **GPU Acceleration (Optional):** Automatic runtime probing supports NVIDIA NVENC, Intel Quick Sync Video (QSV), and AMD AMF when compatible GPU drivers are installed; any PC without a dedicated GPU automatically uses CPU software encoding.

## 1. Installing NovaFetch Desktop (Per-User — No Administrator Required)
1. Locate **`NovaFetch-Setup-1.0.0-x64.exe`** in the `release/` folder.
   - *(Note: This Release Candidate is **unsigned** for local evaluation. Windows SmartScreen may display "Windows protected your PC" — click **More info → Run anyway** only after verifying the SHA-256 checksum against `SHA256SUMS.txt`.)*
2. Run the setup wizard and select your preferred per-user install folder (defaults to `%LOCALAPPDATA%\Programs\NovaFetch`).
3. The installer automatically:
   - Installs NovaFetch Desktop and all bundled static engines (`aria2c`, `yt-dlp`, `deno`, `ffmpeg`, `ffprobe`, `novafetch-native-host`).
   - Registers the Chrome & Edge current-user Native Messaging host under `HKCU\Software\Google\Chrome\NativeMessagingHosts\com.novafetch.native_host`.
   - Creates Start Menu and optional Desktop shortcuts.
4. During upgrades or uninstallation, **your downloaded files are always preserved**.

## 2. Portable Mode (Optional)
- Run **`NovaFetch-Portable-1.0.0-x64.exe`** directly from any folder or USB drive.
- Portable mode stores its database, settings, and logs locally beside the executable without modifying Windows Registry entries automatically. You may optionally register/unregister the Chrome Native Messaging host from **Settings → Browser Integration**.

## 3. Installing the Chrome Browser Extension (Unpacked Developer Workflow)
1. Open Google Chrome and go to `chrome://extensions`.
2. Toggle **Developer mode** ON in the top-right corner.
3. Click **Load unpacked** and select `release/chrome-extension-unpacked/`.
4. Confirm the loaded extension ID is **`fihfdnnodmambpgbhjcnhljleejcddha`** (pinned via deterministic dev key so Native Messaging works immediately with zero extra editing).
5. Launch NovaFetch Desktop and click the NovaFetch icon in Chrome's toolbar — the badge should show **Desktop Connected**.
6. For future Chrome Web Store publishing, upload `release/NovaFetch-Chrome-Extension-1.0.0.zip` (which omits the dev `"key"` and complies with CWS policies) and add the CWS-assigned Extension ID under **Settings → Browser Integration**.

## 4. Verifying Artifact Integrity (PowerShell)
```powershell
Get-FileHash .\release\NovaFetch-Setup-1.0.0-x64.exe -Algorithm SHA256
Get-Content .\release\SHA256SUMS.txt
```
