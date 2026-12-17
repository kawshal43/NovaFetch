# NovaFetch Download Manager v1.0.0-rc.1 — Release Report (`RELEASE_REPORT.md`)

**Date:** 2026-12-18  
**Version:** `1.0.0-rc.1` (Unsigned Local Release Candidate)  
**Target Platform:** Windows 10 / Windows 11 x64 (Zero-Prerequisite Universal Build)

---

## Release Criteria Verification Matrix

| # | Release Criterion | Status | Evidence / Notes |
| :--- | :--- | :--- | :--- |
| 1 | Desktop application launches successfully | **PASS** | Verified in Electron E2E & packaged `win-unpacked\NovaFetch.exe` |
| 2 | Direct URL downloads work | **PASS** | Verified via real `aria2c 1.37.0` + SHA-256 match |
| 3 | Actual download progress is displayed | **PASS** | Real `aria2` RPC & `yt-dlp` progress templates; real speed charts |
| 4 | Pause and resume work for compatible sources | **PASS** | Verified in `download-engine.test.ts` on throttled Range stream |
| 5 | Multiple downloads work | **PASS** | Verified concurrent queue & batch processing |
| 6 | Queue & state persist after restart | **PASS** | Verified in `database.test.ts` & Electron restart E2E test |
| 7 | Media URL analysis works on tested authorized sources | **PASS** | Verified on local HTTP, HLS VOD (`.m3u8`), and MPEG-DASH (`.mpd`) |
| 8 | Video and audio quality selection works | **PASS** | Dynamic `yt-dlp` format discovery wired in New Download modal |
| 9 | Actual media conversion works | **PASS** | Verified NVENC GPU, CPU fallback, lossless remux, ProRes, MXF, WAV |
| 10 | Output formats are validated | **PASS** | Verified via FFprobe codec/container/resolution/sample-rate checks |
| 11 | Local file conversion works | **PASS** | Verified offline in Standalone Media Converter & packaged app |
| 12 | Browser extension builds & detector logic passes | **PASS** | Dual build (`chrome-extension-unpacked` + CWS ZIP); unit + popup visual verified |
| 13 | Extension live load in branded Google Chrome UI | **NOT VERIFIED** | Requires interactive `chrome://extensions` Load Unpacked click-through |
| 14 | Native Messaging host & secure Named Pipe IPC | **PASS** | Real static Rust `novafetch-native-host.exe` + Named Pipe integration tests (5/5 PASS) |
| 15 | Live Chrome `chrome.downloads` handover in branded Chrome | **NOT VERIFIED** | Handover fallback logic implemented & native-host offline error tested; live Chrome download click-through requires manual browser test |
| 16 | Native Messaging HKCU registration script & uninstaller | **PASS (Build/Code)** / **NOT VERIFIED (Live NSIS Wizard)** | `register-native-host.ps1` (UTF-8 no BOM) bundled in NSIS & in-app Settings registrar implemented; interactive NSIS wizard run not executed |
| 17 | Security-sensitive IPC is validated | **PASS** | Zod schemas, origin checks, sandboxed renderer, forged pipe token rejected |
| 18 | Application settings persist | **PASS** | Verified across Electron restart in E2E test |
| 19 | Windows NSIS & Portable installers build successfully | **PASS** | `NovaFetch-Setup-1.0.0-x64.exe` & `NovaFetch-Portable-1.0.0-x64.exe` built cleanly |
| 20 | Packaged application launches & runs end-to-end | **PASS** | Verified `win-unpacked\NovaFetch.exe` (6/6 engines, download + conversion) |
| 21 | Required licenses, SBOM, provenance & docs present | **PASS** | `THIRD_PARTY_NOTICES.md`, `resources/licenses/`, `SBOM.json`, `SHA256SUMS.txt` |

---

## 1. Application Overview
NovaFetch is a standalone, offline-capable Windows 10/11 x64 download manager and media studio combining multi-connection HTTP/HTTPS/FTP/BitTorrent downloading (`aria2`), dynamic online media analysis and stream downloading (`yt-dlp` + `deno`), professional FFmpeg/FFprobe media conversion with runtime GPU probing (`NVENC`/`QSV`/`AMF` + CPU fallback), and Chrome Manifest V3 integration via a statically linked Rust Native Messaging host.

## 2. Implemented Features
- **Universal Zero-Prerequisite Runtime:** Electron `45.8.1` + built-in `node:sqlite` (zero native C++ addons) + static Rust (`+crt-static`) Native Messaging host + bundled verified static `aria2c`, `yt-dlp`, `deno`, `ffmpeg`, `ffprobe`.
- **Unified Download Engine:** Formal 17-state machine, SQLite WAL persistence + migrations + crash recovery, HTTP Range/ETag/Last-Modified validation, 1/4/8/16/32 connections, pause/resume, exponential backoff retries, global & per-job speed limits, batch URLs, drag-and-drop URLs & `.torrent` files, same-volume atomic staging, Sinhala/Unicode/Windows reserved-name sanitization, filename templates, SHA-256/MD5/SHA-1 verification, category folders, and time-based Scheduler.
- **Media Intelligence & Pro Converter:** Dynamic `yt-dlp` + `deno` analyzer (two-stage `--flat-playlist`, HLS/DASH, separate A/V merging, subtitles, metadata), strict container/codec compatibility matrix (8 video containers, 9 video codecs, 8 audio formats), 3 modes (Original / Smart Remux / Custom), 8 built-in production presets + custom preset CRUD/export/import, real 1-frame GPU encoder probing with automatic CPU software fallback.
- **Windows 11 Desktop UI:** Dark/Light/System theme sync, compact table & card views, real-time speed charts, Details Drawer with event history, multi-step New Download dialog, Standalone Converter workspace, Scheduler, full 7-tab Settings, Engine Manager, Help & Diagnostics, system tray, notifications, keyboard shortcuts, and responsive support down to 1024×640 + 125% scaling.
- **Chrome MV3 Extension & Native Host:** Shadow DOM floating player button, optional-host `webRequest` media detector (filters streaming segments & `blob:` URLs), 4 context menus, opt-in lossless download handover, popup UI, dual dev unpacked (`fihfdnnodmambpgbhjcnhljleejcddha`) + CWS-compliant ZIP builds, and static Rust 4-byte framed Native Messaging host communicating over a token-authenticated Windows Named Pipe.

## 3. Partially Implemented Features
- **Engine Self-Updater:** Atomic verified binary replacement and `.prev` rollback primitives are implemented in `packages/download-core/src/engine-paths.ts` and displayed in Engine Manager, while automated upstream release polling/download UI is intentionally conservative until signed release feeds are configured.
- **BitTorrent UI:** Full `aria2` magnet & `.torrent` downloading plus privacy controls (seed ratio/time/DHT, no UPnP) are implemented; per-file torrent tree selection UI is planned for v1.1.

## 4. Unsupported / Deferred Features
- SFTP (not supported by `aria2`; deferred to v1.1).
- Windows WinRT metered-network OS API detection (deferred to v1.1).
- DRM bypass, paywall circumvention, credential scraping, and YouTube downloading inside the Chrome Web Store extension ZIP (permanently unsupported by design and policy).

## 5. Technology Versions
- **Electron:** `45.8.1` (Chromium `156.0.8078.157`, Node.js `24.24.0`, built-in `node:sqlite`)
- **UI Stack:** React `19.3.1`, Vite `8.4.4`, Tailwind CSS `4.3.5`, Zustand `5.1.0`, Zod `4.6.7`, Lucide `1.94.0`, TypeScript `5.9.x`
- **Rust Native Host:** `rustc 1.100.0` (`x86_64-pc-windows-msvc`, `+crt-static`), `serde 1.0`, `serde_json 1.0`
- **Bundled Engines (Win64 static):**
  - `aria2c.exe`: `aria2 version 1.37.0`
  - `yt-dlp.exe`: `2026.12.12` (upstream SHA2-256SUMS verified)
  - `deno.exe`: `2.9.9`
  - `ffmpeg.exe` & `ffprobe.exe`: `n9.1-54-gc04ebf51dc-20261217` (BtbN `win64-gpl` static, upstream SHA-256 verified)
  - `novafetch-native-host.exe`: `1.0.0`

## 6. Actual Test Results
- `npm run typecheck`: **PASS** (6/6 workspaces)
- `npm run lint`: **PASS** (0 errors, 0 warnings)
- `npm run test:unit`: **PASS** (25/25)
- `npm run test:native-host`: **PASS** (4/4 Rust tests)
- `npm run test:integration`: **PASS** (18/18 real-engine & Named Pipe tests)
- `npm run test:e2e`: **PASS** (2/2 Playwright Electron E2E & visual audit tests, 11 screenshots verified)
- `npx tsx scripts/verify-packaged-app.mjs`: **PASS** (real packaged `NovaFetch.exe`)
- Full details in `TEST_REPORT.md`.

## 7. Failed or Skipped Tests & Reasons
- **0 failed tests** across all automated suites.
- Interactive branded Chrome extension loading/handover, interactive NSIS wizard click-through, and physical Intel QSV / AMD AMF GPU tests were not run automatically (documented transparently in `TEST_REPORT.md` & `KNOWN_ISSUES.md`).

## 8. Security Review Results
- **PASS:** `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, strict CSP, restricted navigation & `window.open` denial, Zod IPC & Native Messaging validation, zero shell interpolation (`shell: false`), TLS certificate validation enabled, loopback-only random-secret `aria2` RPC, timing-safe session-token Named Pipe auth, extension origin allowlist, executable open warning, and sanitized log exports.

## 9. Known Bugs
- No open P0/P1 defects. See `KNOWN_ISSUES.md` for deferred v1.1 scope and distribution prerequisites.

## 10. Performance Observations
- Vite production build completes in ~0.4s (renderer bundle: 465 kB JS / 44 kB CSS).
- Local multi-connection `aria2` transfers measured up to 15.4 MB/s peak on synthetic fixtures.
- Real RTX 3060 Ti `h264_nvenc` probe latency: ~285ms; `hevc_nvenc`: ~245ms; 3-second 720p -> 480p NVENC transcode completed in ~492ms vs ~776ms CPU `libx264` fallback.

## 11. Installer & Packaged Artifact Locations
- **NSIS Per-User Installer:** `release/NovaFetch-Setup-1.0.0-x64.exe` (269.43 MB)
- **Portable Executable:** `release/NovaFetch-Portable-1.0.0-x64.exe` (269.19 MB)
- **Checksums:** `release/SHA256SUMS.txt`
- **Screenshots:** `release/screenshots/` (11 verified PNGs)
- **Documentation & SBOM:** `release/documentation/`

## 12. Browser Extension Location
- **Unpacked Dev Build (pinned ID `fihfdnnodmambpgbhjcnhljleejcddha`):** `release/chrome-extension-unpacked/`
- **Chrome Web Store Compliant ZIP:** `release/NovaFetch-Chrome-Extension-1.0.0.zip` (0.02 MB)

## 13. Installation Instructions
See `release/INSTALLATION_GUIDE.md` and `docs/INSTALLATION_GUIDE.md`.

## 14. Signing Status
- **UNSIGNED (Local Evaluation Release Candidate).** No code-signing certificate was configured or acquired. Windows SmartScreen will show an unknown-publisher warning until signed with a trusted Authenticode certificate.

## 15. License Compliance Status
- NovaFetch source code is MIT-licensed.
- Bundled GPL external CLI binaries (`aria2c`, `ffmpeg`, `ffprobe`) are strictly process-isolated and documented in `THIRD_PARTY_NOTICES.md`, `resources/licenses/`, `release/documentation/SBOM.json`, and `release/documentation/ENGINE_PROVENANCE.json`.
- **Not legally certified:** Perform legal review of GPL source distribution & codec patent obligations before public commercial release.

## 16. Remaining Requirements Before Public Release
1. Acquire and configure Windows Authenticode code signing (EV/OV) for installer, app executable, and native host.
2. Perform interactive QA pass of the NSIS installer/uninstaller wizard and Chrome extension `Load unpacked` + live download handover on a clean Windows 10 and Windows 11 VM.
3. Verify Intel QSV and AMD AMF GPU encoding on physical Intel and AMD hardware.
4. Publish Chrome Web Store listing using `NovaFetch-Chrome-Extension-1.0.0.zip` and add the assigned CWS Extension ID to the host manifest allowlist.
5. Host GPL corresponding source archives / compliance page and (optionally) a signed update feed.

## 17. Exact Commands to Continue Development
```powershell
. .\scripts\env-cache.ps1
npm install
npm run fetch:engines
npm run build:native-host
npm run build
npm run build:extension
npm run typecheck
npm run lint
npm run test
npm run test:e2e
npm run package:win
```

## 18. Recommended Next Improvements (v1.1)
- Interactive in-app one-click `yt-dlp` / `ffmpeg` version update downloader with UI progress & rollback button.
- Per-file BitTorrent tree selection & tracker/peer inspector drawer.
- Optional SFTP support via dedicated SSH module with known-hosts verification UI.
- Localization (`i18n`) packs (e.g., Sinhala / Tamil / Spanish / German).
- Windows WinRT metered-network auto-pause preference.
