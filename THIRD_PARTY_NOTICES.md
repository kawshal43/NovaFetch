# Third-Party Notices & Open-Source Acknowledgements

NovaFetch Download Manager bundles or utilizes the following third-party software components.
All bundled external engines (`aria2c`, `yt-dlp`, `deno`, `ffmpeg`, `ffprobe`) are executed strictly as **isolated external CLI child processes** over stdio or authenticated loopback RPC; NovaFetch does not statically or dynamically link GPL libraries into its own MIT-licensed JavaScript/TypeScript/Rust codebase.

> **Disclaimer:** This licensing inventory has been compiled from upstream package metadata and build manifests. It has **not** been certified by legal counsel. Review GPL/LGPL and patent obligations (such as H.264/HEVC codec patents) before public commercial distribution.

## 1. Bundled External Engines (Windows x64)

| Component | Version | License | Official Distribution / Source Availability | Binary SHA-256 |
| :--- | :--- | :--- | :--- | :--- |
| **aria2** (`aria2c.exe`) | aria2 version 1.37.0 | GPL-2.0-or-later WITH OpenSSL-exception | https://github.com/aria2/aria2/releases/tag/release-1.37.0 | `be2099c214f63a3cb4954b09a0becd6e2e34660b886d4c898d260febfe9d70c2` |
| **yt-dlp** (`yt-dlp.exe`) | 2026.12.12 | The Unlicense | https://github.com/yt-dlp/yt-dlp/releases/tag/2026.12.12 | `4ecf269cf8d492df9a1e5c8b52658a2b531bb18cb7739045229707fa3d8c76b6` |
| **Deno** (`deno.exe`) | deno 2.9.9 (stable, release, x86_64-pc-windows-msvc) | MIT | https://github.com/denoland/deno/releases/tag/v2.9.9 | `0c4af03c7512cd49fb3133539a75d4df13359ea4dc60fbf0029c8303ec061b88` |
| **FFmpeg** (`ffmpeg.exe`) | ffmpeg version n9.1-54-gc04ebf51dc-20261217 Copyright (c) 2000-2026 the FFmpeg developers | GPL-3.0-or-later (BtbN win64-gpl static build) | https://github.com/BtbN/FFmpeg-Builds & https://ffmpeg.org/download.html | `2fe2e532556cdcabb2dc5754eed3021ccee0e30cefbf26b94db13dfd8553cd53` |
| **FFprobe** (`ffprobe.exe`) | ffprobe version n9.1-54-gc04ebf51dc-20261217 Copyright (c) 2007-2026 the FFmpeg developers | GPL-3.0-or-later (BtbN win64-gpl static build) | https://github.com/BtbN/FFmpeg-Builds & https://ffmpeg.org/download.html | `df48b6d5ada08dc3734cb3c66d5bc205783a8883ee3cf6e6b9c0f595c562bbed` |
| **NovaFetch Native Host** (`novafetch-native-host.exe`) | 1.0.0 | MIT (Rust `serde` MIT/Apache-2.0, `serde_json` MIT/Apache-2.0) | Included in project source (`apps/native-host`) | `68a3c9e3a62669d493bab913cbe88234a6c7289d72024d5d13bed83f8908064b` |

## 2. Core Application Runtime & UI Dependencies

- **Electron** (45.8.1) — MIT License (includes Chromium BSD-3-Clause & Node.js MIT)
- **React & React DOM** (19.3.1) — MIT License
- **Tailwind CSS** (4.3.5) — MIT License
- **Lucide Icons** (1.94.0) — ISC License
- **Zustand** (5.1.0) — MIT License
- **Zod** (4.6.7) — MIT License
- **Vite** (8.4.4) — MIT License
- **esbuild** (0.28.2) — MIT License

Full npm dependency inventory (534 packages) is recorded in `documentation/SBOM.json`.
Full license text files for bundled GPL components are included in `resources/licenses/`.

## 3. GPL Source Distribution & Patent Notice (Action Required Before Public Release)

1. **FFmpeg GPLv3 & aria2 GPLv2+:** Because the Windows release bundles GPL static builds of `ffmpeg.exe`, `ffprobe.exe` (including `libx264` and `libx265`), and `aria2c.exe`, any public redistribution of the installer must provide matching source code or a valid written offer/hosted source mirror for the exact binary versions bundled (see `ENGINE_PROVENANCE.json`).
2. **Patent Notice:** Software encoders such as H.264 (`libx264`) and H.265/HEVC (`libx265`) may be subject to third-party patent licensing in certain jurisdictions depending on distribution model.
