# NovaFetch v1.0.0-rc.1 — Known Issues & Limitations (`KNOWN_ISSUES.md`)

## Release Blockers Before Public Distribution
1. **Unsigned Windows Binaries & Installer:** `NovaFetch-Setup-1.0.0-x64.exe`, `NovaFetch-Portable-1.0.0-x64.exe`, `NovaFetch.exe`, and `novafetch-native-host.exe` are **unsigned** local evaluation artifacts. Public release requires an OV/EV Authenticode code-signing certificate so Windows Defender SmartScreen does not warn end users.
2. **GPLv3 / GPLv2+ Source Distribution & Patent Compliance Review:** The installer bundles official GPL static builds of `ffmpeg.exe`/`ffprobe.exe` (including `libx264`/`libx265`) and `aria2c.exe` as external CLI child processes. Before public distribution, publish matching upstream source archives (or host a written source offer) and review H.264/HEVC patent licensing for your distribution model — or switch to BtbN's LGPL FFmpeg build (without `libx264`/`libx265`).
3. **Production Auto-Updater Not Connected:** No public update host or signed update feed exists yet; `electron-updater` is intentionally not wired to a mock server.
4. **Chrome Web Store Production Extension ID:** The installer pre-registers the deterministic developer extension ID (`fihfdnnodmambpgbhjcnhljleejcddha`) for `chrome-extension-unpacked/`. Once `NovaFetch-Chrome-Extension-1.0.0.zip` is published to Chrome Web Store, add the CWS-assigned Extension ID to `allowed_origins` (either via Settings → Browser Integration or in `resources/extension-id.txt`).

## Deferred Features (Planned for v1.1)
1. **SFTP Protocol:** `aria2` supports HTTP, HTTPS, FTP, BitTorrent/Magnet, and Metalink, but not SFTP. SFTP requires a separate SSH/host-key verification subsystem and is deferred to v1.1.
2. **Windows Metered-Network OS Detection:** Requires native WinRT `NetworkInformation` bindings; deferred to v1.1 to keep v1.0.0 free of fragile native C++ addons.
3. **Live-Site Social Media Volatility:** Public social media extraction depends on `yt-dlp` extractors and remote platform behavior. Login-walled posts, CAPTCHA/Cloudflare-gated downloads, and DRM-protected streams (Netflix, Prime Video, Spotify, Widevine/PlayReady) are intentionally unsupported.

## Minor Known Items
1. **Interactive Branded Chrome & NSIS Wizard Verification:** Automated tests verified the Rust native host binary, Windows Named Pipe security, extension media detector logic, extension popup rendering, and packaged `NovaFetch.exe`, while manual click-through of `chrome://extensions` Load Unpacked and the NSIS setup/uninstall wizard remains recommended on a fresh Windows test profile.
2. **Intel QSV / AMD AMF Hardware Paths:** Probed accurately on the NVIDIA RTX 3060 Ti workstation (reporting unavailable with CPU fallback), but actual GPU encoding on Intel Arc/UHD and AMD Radeon hardware has not been executed on physical Intel/AMD GPUs.
3. **Vite Config CJS Notice:** Running `npm run build` emits a benign Vite 8 informational notice about `vite.config.ts` ESM syntax inside a non-module package; it has no runtime impact.
