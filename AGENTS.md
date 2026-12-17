# NovaFetch — Agent & Developer Guide (`AGENTS.md`)

## Architecture Overview
NovaFetch is a universal Windows 10/11 x64 Download Manager & Media Studio designed to run out of the box on any Windows PC without user-installed runtimes.

### Monorepo Layout
- `packages/shared` — Centralized branding (`branding.ts`), Zod schemas, IPC/Native Messaging contracts, 17-state machine definitions, Windows/Unicode/Sinhala filename sanitizer, filename template parser.
- `packages/database` — SQLite persistence using Electron/Node built-in `node:sqlite` (`DatabaseSync`) behind a clean adapter, WAL mode, versioned schema migrations, transactional repositories, startup crash recovery.
- `packages/download-core` — Unified Download Controller, Source Resolver, `aria2c` RPC supervisor (loopback-only + random secret), `yt-dlp` + `deno` analyzer/downloader, same-volume atomic staging, scheduler, hash verifier.
- `packages/media-core` — `ffmpeg`/`ffprobe` wrapper, real runtime hardware encoder prober (`NVENC`/`QSV`/`AMF`/CPU fallback), strict container/codec/profile compatibility matrix, 3 conversion modes, 8 production presets + custom preset CRUD.
- `apps/desktop` — Electron 45 main process (secure `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, strict CSP, Zod IPC gate, tray, notifications, Windows Job Object / PID tracker, Named Pipe IPC server), preload bridge, and React 19 + Tailwind Windows 11 renderer.
- `apps/native-host` — Static Rust (`+crt-static`) Windows Chrome Native Messaging host (`novafetch-native-host.exe`) using 4-byte binary stdio framing + Named Pipe client with current-user ACL & session token auth.
- `apps/browser-extension` — Chrome Manifest V3 TypeScript extension producing both `chrome-extension-unpacked/` (pinned dev key) and `NovaFetch-Chrome-Extension-1.0.0.zip` (Chrome Web Store compliant).
- `resources/engines/win-x64` — Verified static binaries (`aria2c.exe`, `yt-dlp.exe`, `deno.exe`, `ffmpeg.exe`, `ffprobe.exe`) managed by `scripts/fetch-engines.mjs` and verified against `manifest.json`.

## Hard Engineering Rules
1. **No hardcoded paths or GPU assumptions:** Always resolve paths via Electron `app.getPath` / portable flag, and probe hardware encoders dynamically.
2. **No shell interpolation:** Always spawn external binaries using `child_process.spawn(bin, args, { shell: false })`.
3. **No fake progress or mock results:** Every metric (speed, ETA, GPU active badge, test result) must come from real engine events or verified artifacts.
4. **Disk safety on dev workstation:** Always run builds/installs with caches redirected to `<repo>\.cache\` (`scripts/env-cache.ps1`) so `C:` stays clear.
5. **Security first:** Validate all IPC and Native Messaging inputs with Zod, validate URL schemes (`http:`, `https:`, `ftp:`, `magnet:`), enforce current-user IPC auth, and never auto-execute downloaded files.
