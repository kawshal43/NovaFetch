# NovaFetch Download Manager

A universal, offline-first Windows 10/11 x64 Download Manager, Intelligent Media Downloader, Professional FFmpeg Media Converter, and Chrome Manifest V3 Companion.

## Highlights
- **Zero End-User Prerequisites:** Electron 45 + Node 24 built-in `node:sqlite` + static Rust (`+crt-static`) Chrome Native Messaging host + verified static `aria2c`, `yt-dlp`, `deno`, `ffmpeg`, and `ffprobe`.
- **Works on Any PC:** Dynamic runtime GPU probing (`NVENC`, `QSV`, `AMF`) with automatic CPU software fallback, adaptive RAM/CPU concurrency defaults, per-user zero-Admin NSIS installer, Portable mode, and same-volume atomic staging.
- **Security Hardened:** Electron `contextIsolation`, `sandbox`, strict CSP, Zod IPC validation, user-authenticated Named Pipe + session token, loopback-only random-secret `aria2` RPC, no shell interpolation, executable launch warnings, and sanitized log exports.

## Development & Release Commands

```powershell
# Install dependencies (use . .\scripts\env-cache.ps1 to keep caches inside .cache\)
npm install

# Generate icons & fetch verified official Win64 static engines
npm run generate:icons
npm run fetch:engines

# Run desktop app in development mode
npm run dev

# Build all packages + Electron desktop app
npm run build

# Build Chrome MV3 extension (dev unpacked + Chrome Web Store ZIP)
npm run build:extension

# Build static Rust Windows Native Messaging Host
npm run build:native-host

# Run checks & automated tests
npm run typecheck
npm run lint
npm run test:unit
npm run test:native-host
npm run test:integration
npm run test:e2e

# Package Windows NSIS Installer + Portable executable
npm run package:win

# Full end-to-end release build + SHA256SUMS + SBOM + notices
npm run release:all
```

## Documentation
- [Installation Guide](docs/INSTALLATION_GUIDE.md)
- [User Guide](docs/USER_GUIDE.md)
- [Privacy Policy](docs/PRIVACY_POLICY.md)
- [Chrome Web Store Permission Justification](docs/CWS_PERMISSION_JUSTIFICATION.md)
- [Third-Party Notices](THIRD_PARTY_NOTICES.md)
- [Architecture & Decisions](DECISIONS.md)
- [Test Report](TEST_REPORT.md)
- [Release Report](RELEASE_REPORT.md)
- [Known Issues](KNOWN_ISSUES.md)
