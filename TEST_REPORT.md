# NovaFetch v1.0.0-rc.1 — Test Report (`TEST_REPORT.md`)

**Date:** 2026-12-20  
**Environment:** Windows 11 Pro (`10.0.26300`), x64, 32 GB RAM, NVIDIA GeForce RTX 3060 Ti (Driver `32.0.16.2114`)  
**Toolchain:** Node.js `v26.13.1`, Electron `45.8.1` (Node `24.24.0`, Chromium `156`), Rust `1.100.0`, Vitest `5.1.2`, Playwright `1.66.0`

## Summary of Automated Verification

| Suite | Command | Result | Passed / Total | Duration |
| :--- | :--- | :--- | :--- | :--- |
| **TypeScript Strict Typecheck** | `npm run typecheck` | **PASS** | 6 / 6 workspaces | ~10s |
| **ESLint Static Analysis** | `npm run lint` | **PASS** | 0 errors, 0 warnings | ~3s |
| **Unit Tests (Vitest)** | `npm run test:unit` | **PASS** | 34 / 34 tests | 2.82s |
| **Rust Native Host Tests** | `npm run test:native-host` | **PASS** | 4 / 4 tests | 0.39s |
| **Real-Engine Integration Tests** | `npm run test:integration` | **PASS** | 19 / 19 tests | 73.02s |
| **Electron E2E & Visual QA** | `npm run test:e2e` | **PASS** | 2 / 2 suites (11 screenshots) | 2.0m |
| **Packaged `.exe` Verification** | `npx tsx scripts/verify-packaged-app.mjs` | **PASS** | 1 / 1 end-to-end packaged check | 18s |

**Total Automated Tests Executed:** **60 / 60 PASSED (0 failed)**

---

## Detailed Coverage Verified

### 1. Unit Tests (`34/34 PASS`)
- **State Machine (`tests/unit/shared.test.ts`):** All 17 download states, valid transition graph (including `created`/`analyzing` -> `interrupted` recovery and `verifying` -> `converting`), rejection of invalid transitions (`created -> completed`, `paused -> completed`, `unsupported -> downloading`).
- **Windows / Unicode / Sinhala Filename Safety:** Preserves Sinhala UTF-8 NFC (`නව වීඩියෝ පාඩම - 2026 (සිංහල) 1080p.mp4`), preserves slashes in media titles via `sanitizeTitleForFilename` (`AC/DC` -> `AC - DC`), strips BiDi RLO overrides, strips path traversal (`..\..\`) and illegal Windows chars, guards reserved device names including multi-dot stems (`CON.tar.gz`, `CON.mp4`, `nul`, `LPT1.txt`), clamps long paths under 240 chars preserving extensions, collision deduplication (`movie (2).mp4`), template rendering, executable hazard detection.
- **URL & Protocol Security:** Allows `http:`, `https:`, `ftp:`, `magnet:`; infers source kinds from URL pathname only (ignoring `?thumb=poster.jpg` & `#fragments`); blocks `javascript:`, `file:`, `data:`, CRLF injection in URLs & custom HTTP headers; normalizes whitespace-only `idempotencyKey`; redacts sensitive query tokens & credentials for logs; validates Native Messaging Protocol v1 Zod schema and rejects arbitrary commands (`exec_shell`).
- **SQLite Persistence & Crash Recovery (`tests/unit/database.test.ts`):** Built-in `node:sqlite` WAL migrations, `PRAGMA integrity_check`, nested `SAVEPOINT` transactions, per-field settings salvage when a stored field is invalid, transactional state transitions + history audit log, restart recovery transitioning active downloads to `interrupted` (or `interrupted` -> `queued` with cleared `engineGid` when `autoResumeOnStartup = true`) and active conversions to `failed` while preserving `completed` jobs.
- **Media Compatibility Matrix & Presets (`tests/unit/media-core.test.ts`):** All 8 built-in presets, rejects incompatible pairings (`h264`/`aac` in `webm`, `flac` in `m4a`/`mov`, embedded subtitles in `mxf`/`avi`), enforces MXF 48 kHz & DNxHD SMPTE resolution rules, emits honest quality advisories scoped accurately to upscaling & actual 24-bit PCM targets, verifies H.264/AAC/YUV420p 8-bit MP4 standardization, universal `hvc1` tags for HEVC, `nv12` for QSV, `webvtt` for WebM subtitles, non-zero VP8 bitrate, Apple VideoToolbox flags, and safe FFmpeg argument arrays.
- **Chrome Extension Detector (`tests/unit/extension.test.ts`):** Detects video/audio/HLS/DASH/files, subdomain-safe platform recognition (`web.facebook.com`, `mbasic.facebook.com`, `old.reddit.com`, `youtube-nocookie.com`, `vm.tiktok.com`, `mobile.x.com`, `dai.ly`), filters Facebook/Instagram DASH `bytestart=`/`byteend=` chunks and non-media extensions, cleans `(20+)` notification prefixes, rejects `blob:`/`data:`, enforces YouTube exclusion in CWS-compliant mode, deduplicates resources while merging size metadata.

### 2. Rust Native Messaging Host Tests (`4/4 PASS`)
- 4-byte little-endian binary frame roundtrip, empty/oversized (> 1 MiB) frame rejection, malformed JSON & unknown command (`exec_shell`) rejection, strict Chrome extension origin allowlist validation.

### 3. Real-Engine Integration Tests (`19/19 PASS`)
- **Download Controller (`aria2c 1.37.0` + `yt-dlp 2026.12.12` + `deno 2.9.9` + `ffmpeg n9.1`):**
  - All bundled engines verified healthy with 64-char SHA-256 hashes.
  - Multi-connection HTTP Range download (4 MB synthetic binary) + cryptographic SHA-256 verification + automatic collision rename (`payload-4mb (1).bin`).
  - HTTP 302 redirect, server without `Accept-Ranges`, chunked transfer without `Content-Length` — all SHA-256 verified.
  - Sinhala UTF-8 filename preserved via RFC 5987 `Content-Disposition: filename*=UTF-8''...` + SHA-256 verified.
  - Real pause/resume on throttled stream + per-job speed limit + automatic exponential-backoff retry recovering from HTTP 503.
  - Permanent HTTP 404 & blocked `javascript:` scheme handled cleanly.
  - Real local HLS VOD (`.m3u8`) and MPEG-DASH (`.mpd`) downloaded via `yt-dlp` + `FFmpeg`, plus post-download conversion to MP3 verified by `FFprobe`.
- **Media Conversion & GPU Probing (`FFmpeg n9.1` / `FFprobe n9.1`):**
  - Real RTX 3060 Ti probe verified `h264_nvenc` (285ms) and `hevc_nvenc` (245ms); accurately marked `av1_nvenc` (RTX 40-series+), QSV, and AMF as unavailable.
  - Smart lossless MP4 -> MKV remux (`encoderUsed = copy`, `wasRemuxed = true`).
  - Real GPU-accelerated H.264 NVENC encode verified (`hardwareAccelerated = true`, `encoderUsed = h264_nvenc`, 480p FFprobe verified).
  - Real automatic CPU software fallback when hardware encoder fails (`h264_qsv` -> `libx264`, `hardwareAccelerated = false`, `fallbackReason` recorded).
  - Real Studio Audio WAV (48 kHz 24-bit `pcm_s24le`), Apple ProRes 422 MOV, and TV Broadcast MXF OP1a (1920x1080, 25 fps, 48 kHz PCM) all verified via FFprobe.
  - Mid-flight FFmpeg cancellation cleanly cleans partial staging file.
  - Real 10-bit VP9/Opus WebM standardized cleanly to H.264 (`avc1`) + AAC + `.mp4` + YUV 4:2:0 8-bit preserving original FPS.
- **Real Static Rust Native Host + Secure Named Pipe IPC:**
  - Authenticated `ping`, `get_status`, idempotent `enqueue_download` (duplicate `idempotencyKey` returned identical `jobId`).
  - Rejected unauthorized extension origin (`UNAUTHORIZED_ORIGIN`), unknown command (`UNKNOWN_COMMAND`), malformed JSON (`INVALID_JSON`), oversized frame (`MESSAGE_TOO_LARGE`), forged Named Pipe token (`UNAUTHORIZED`), and desktop-offline fallback (`DESKTOP_OFFLINE`).

### 4. Playwright Electron E2E & Visual QA (`2/2 PASS`, 11 Screenshots Inspected)
- Verified renderer sandbox (`window.require === undefined`, `process === undefined`, `window.novafetch` isolated bridge), 0 uncaught errors.
- Verified Light & Dark themes, 404 analysis error UX, real aria2 download + Sinhala filename download, live Details Drawer speed chart & history, standalone Converter GPU NVENC encode, Settings, Diagnostics GPU probe table, 1024×640 compact viewport (zero horizontal overflow & zero column overlap), SQLite persistence after restart at 125% scaling, and Chrome Extension popup rendering.
- Visually inspected all 11 screenshots in `release/screenshots/`.

### 5. Packaged Application Verification (`PASS`)
- Launched `apps/desktop/release-out/win-unpacked/NovaFetch.exe` outside the dev server; verified all 6 engines resolved strictly from packaged `resources/engines/win-x64/`, downloaded `video.mp4` via `aria2c`, and remuxed to `video.mkv` via `ffmpeg`.

---

## Real Defects Found & Fixed During Testing Loops
1. **FFmpeg 9.1 Breaking Change:** `-vsync cfr` was removed in FFmpeg 9.1; replaced with `-fps_mode cfr` in `packages/media-core/src/converter.ts`, fixing Premiere Pro Ready & TV Broadcast MXF presets.
2. **Rust <-> Zod `null` Serialization Mismatch:** `Option<T>` fields in `apps/native-host/src/protocol.rs` serialized as `null` over the Named Pipe, failing Zod `.optional()`. Added `#[serde(default, skip_serializing_if = "Option::is_none")]`.
3. **Extensionless Direct-File Routing:** Direct downloads without file extensions (e.g. `/files/sinhala-video`) previously fell through to `yt-dlp Generic` and lost RFC 5987 UTF-8 `Content-Disposition` filenames. Rewrote `source-resolver.ts` to run a fast `HEAD` check first for non-platform URLs.
4. **Downloads Table Overlap With Details Drawer Open (Visual QA):** Fixed percentage column widths in `DownloadsView.tsx` caused Actions icons to overlap the Status pill when the Details Drawer was open. Switched to explicit pixel widths with horizontal table scroll container and added an automated Playwright bounding-box non-overlap assertion.
5. **UI Polish (Visual QA):** Capped & deduplicated toast stack (max 2), hid Details Drawer on `Overview`, switched Converter workbench to `lg:grid-cols-12` side-by-side layout at 1280px, improved unavailable GPU probe messages, and isolated E2E download directory from user `Downloads`.
6. **NSIS Packaging Fixes:** Moved Native Messaging manifest generation to bundled UTF-8-without-BOM `resources/register-native-host.ps1` (eliminating NSIS `$var` expansion & UTF-8 BOM issues) and removed empty `splashImage` from `portable` config.
7. **2026-12-20 Full 4-Batch Codebase Audit:** Fixed Facebook/Instagram/TikTok/X/Reddit feed-card permalink detection & `web.facebook.com` homepage trap, DASH byte-range chunk filtering, CWS ZIP root layout, `chrome.downloads` safe handover without file deletion, yt-dlp Sinhala UTF-8 filepath parsing & `--remux-video` `webm>mp4` mismatch, magnet `followedBy` GID & multi-file torrent finalization, pause/cancel intent races, pre-conversion SHA-256 verification, SQLite `autoResumeOnStartup` restart crash & nested `SAVEPOINT` transactions, Electron production `file://` CSP meta tag & exact sender validation, `userData` before `requestSingleInstanceLock`, Portable `ipc.json` isolation, Rust native host `ERROR_PIPE_BUSY` retry & detached launch, NSIS non-elevated Chrome tab launch & uninstall registry cleanup, and desktop renderer/popup UX fixes (popup deduplication, `AppErrorBoundary`, drag-and-drop via `webUtils.getPathForFile`, live browser disconnect state, sort direction toggle, settings draft reset).

## Tests Not Executed Automatically (Manual Verification Required)
- **Interactive Chrome Browser Loading & Live Web Store Handover:** Modern branded Chrome removes `--load-extension` in automated runs; loading `release/chrome-extension-unpacked` via `chrome://extensions` and triggering a live Chrome `chrome.downloads.onCreated` handover requires manual verification in Chrome.
- **Interactive NSIS Setup Wizard & Uninstaller GUI:** `NovaFetch-Setup-1.0.0-x64.exe` and `NovaFetch-Portable-1.0.0-x64.exe` built cleanly and the packaged `win-unpacked\NovaFetch.exe` was verified end-to-end, while interactive click-through of the NSIS install/uninstall wizard UI should be verified manually on a clean Windows profile.
- **Intel QSV & AMD AMF Hardware Encoders:** Verified accurately as unavailable on the RTX 3060 Ti dev workstation; actual QSV/AMF execution requires Intel/AMD GPU hardware.
