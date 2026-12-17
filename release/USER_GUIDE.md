# NovaFetch User Guide

## 1. Downloading Files & Online Media
- **New Download (`Ctrl+N`):** Paste any direct HTTP/HTTPS/FTP URL, public media webpage, HLS (`.m3u8`), MPEG-DASH (`.mpd`), `.torrent`, or `magnet:` link and click **Analyze**.
  - For **direct files**, NovaFetch displays file size, resume support, connection presets (1/4/8/16/32), folder picker, and optional SHA-256 verification.
  - For **media URLs**, NovaFetch displays real discovered resolutions, frame rates, codecs, audio tracks, subtitles, and playlist items (two-stage fast listing), plus optional post-download conversion presets.
- **Batch Download (`Ctrl+B`):** Paste multiple URLs (one per line) to queue them together.
- **Drag & Drop:** Drag URLs or `.torrent` files directly onto the Downloads workspace.
- **Controls:** Pause/Resume individual jobs or all jobs, set per-job or global speed limits, inspect real-time speed charts and transition history in the right-hand Details Drawer, and safely choose between removing a history entry vs. deleting the file from disk.

## 2. Standalone Media Converter (Works 100% Offline)
1. Open **Media Converter** from the left sidebar.
2. Drag & drop or browse local video/audio files — FFprobe inspects actual codecs, resolution, frame rate, and sample rate automatically.
3. Choose one of **8 Built-in Production Presets** (Maximum Compatibility, Premiere Pro Ready, ProRes 422, TV Broadcast MXF, Studio Audio 48 kHz 24-bit WAV, Social Media, Small File Size HEVC, Original Quality Lossless Remux) or customize container, video/audio codec, resolution, FPS, CFR, CRF, and sample rate.
4. NovaFetch enforces a strict format compatibility matrix (preventing broken container/codec combos) and shows honest notices whenever upscaling or bit-depth conversion cannot restore lost detail.
5. **GPU Acceleration:** Hardware encoders (`NVENC`, `QSV`, `AMF`) are verified via real test encodes on your PC. Jobs display a green `GPU:` badge only when genuinely hardware-encoded, and automatically fall back to CPU software encoding if GPU encoding fails.

## 3. Scheduler
Open **Scheduler** to schedule automatic **Start Queue**, **Pause All**, or **Enqueue URL** actions on chosen days and times.

## 4. Chrome Extension Integration
- **Automatic Media Detection:** Click the NovaFetch popup and grant optional permission for any website where you want automatic media & stream detection.
- **Floating Player Button:** Appears unobtrusively on HTML5 video/audio players inside an isolated Shadow DOM container with one-click hide and site-exclusion controls.
- **Safe Download Handover:** Opt-in toggle that pauses Chrome downloads and transfers them to NovaFetch only after desktop confirms durable acceptance — if desktop is closed or rejects the link, Chrome automatically resumes your download so files are never lost.

## 5. Diagnostics & Privacy
- Open **Help & Diagnostics** to inspect all 6 bundled engines, verify every GPU/CPU encoder on your PC, and export sanitized logs (with tokens/passwords redacted automatically).
- Downloaded executable files (`.exe`, `.msi`, `.ps1`, `.bat`, etc.) never run automatically and display an explicit safety confirmation prompt before opening.
