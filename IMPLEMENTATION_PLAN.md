# NovaFetch Implementation Plan (`IMPLEMENTATION_PLAN.md`)

See the approved architecture and phased roadmap:
1. **Phase A (Foundation):** npm workspaces monorepo, TypeScript strict mode, Electron `45.8.x` + React 19 + Vite + Tailwind CSS v4 + `node:sqlite`, `packages/shared`, `packages/database`, Electron security shell.
2. **Phase B (Download Core):** Official static Windows x64 engines (`aria2c`, `yt-dlp`, `deno`, `ffmpeg`, `ffprobe`) verified via SHA-256; unified download controller, source resolver, 17-state machine, aria2 RPC supervisor, yt-dlp analyzer/downloader, same-volume staging, scheduler.
3. **Phase C (Media Core):** FFmpeg/FFprobe subsystem, real hardware encoder probe (`NVENC`, `QSV`, `AMF`, CPU fallback), strict container/codec/profile compatibility matrix, 3 conversion modes, 8 production presets + custom presets.
4. **Phase D (Desktop UI/UX):** Modern Windows 11 UI (dark/light/system themes, compact table + card views, live speed chart, details drawer, multi-step new download dialog, standalone converter, scheduler, settings, engine manager, help/diagnostics, system tray, notifications).
5. **Phase E (Browser Integration):** Static Rust Native Messaging Host (`novafetch-native-host.exe`) with 4-byte framing + Named Pipe IPC + user-SID ACL + session token auth; Chrome MV3 extension (Shadow DOM floating button, optional-host `webRequest` media detector, popup, context menus, safe download handover, dual dev unpacked & CWS-compliant ZIP builds).
6. **Phase F (Hardening & QA):** Comprehensive unit, integration, security, crash-recovery, and Playwright Electron E2E tests; automated visual screenshot audit across themes, scales, and viewports; iterative bug-fix verification loops.
7. **Phase G (Packaging & Release):** Unsigned Per-User NSIS installer + Portable exe, verified packaged execution, complete licensing/SBOM/provenance documentation, `SHA256SUMS.txt`, `TEST_REPORT.md`, `KNOWN_ISSUES.md`, `RELEASE_REPORT.md`.
