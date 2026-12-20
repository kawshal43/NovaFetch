import { ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { ResolvedEnginePaths } from './engine-paths.js';
import type { ProcessTracker } from './process-tracker.js';

export interface YtDlpProgress {
  status: 'downloading' | 'finished' | 'merging' | 'postprocessing';
  downloadedBytes: number;
  totalBytes: number | null;
  speedBps: number;
  etaSec: number | null;
  progress: number;
}

export interface YtDlpDownloadParams {
  enginePaths: ResolvedEnginePaths;
  url: string;
  tempDir: string;
  outputBaseName: string; // sanitized stem without extension
  formatId?: string | null;
  audioFormatId?: string | null;
  audioOnly?: boolean;
  subtitleLanguages?: string[];
  speedLimitBps?: number;
  proxyUrl?: string;
  headers?: { referer?: string; userAgent?: string };
  embedThumbnails?: boolean;
  preserveChapters?: boolean;
  processTracker?: ProcessTracker;
  onProgress?: (p: YtDlpProgress) => void;
  onSpawned?: (proc: ChildProcess) => void;
  signal?: AbortSignal;
}

export interface YtDlpDownloadResult {
  outputFilePath: string;
  finalSizeBytes: number;
  subtitleFiles: string[];
}

function parseNumeric(val: string | undefined): number | null {
  if (!val || val === 'NA' || val === 'None' || val === 'Unknown') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

export async function runYtDlpDownload(params: YtDlpDownloadParams): Promise<YtDlpDownloadResult> {
  fs.mkdirSync(params.tempDir, { recursive: true });
  const outTemplate = path.join(params.tempDir, `${params.outputBaseName}.%(ext)s`);

  // Prefer native H.264 (avc1) + AAC (mp4a) in MP4 first so 1080p/720p videos need zero re-encoding;
  // higher tiers (2K/4K VP9/AV1) still download and auto-standardize to H.264/AAC 8-bit YUV 4:2:0 MP4 when enabled.
  let formatSelector =
    'bestvideo[vcodec^=avc1]+bestaudio[acodec^=mp4a]/bestvideo[vcodec^=avc1]+bestaudio[ext=m4a]/best[vcodec^=avc1][ext=mp4]/bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/bestvideo+bestaudio/best';
  if (params.audioOnly) {
    formatSelector = params.audioFormatId || 'bestaudio/best';
  } else if (params.formatId && params.audioFormatId) {
    formatSelector = `${params.formatId}+${params.audioFormatId}/${params.formatId}`;
  } else if (params.formatId) {
    formatSelector = `${params.formatId}+bestaudio[acodec^=mp4a]/${params.formatId}+bestaudio[ext=m4a]/${params.formatId}+bestaudio/${params.formatId}`;
  }

  const args: string[] = [
    '--no-playlist',
    '--no-color',
    '--newline',
    '--progress',
    '--no-quiet',
    '--progress-delta', '0.2',
    '--continue',
    '--part',
    '--ffmpeg-location', path.dirname(params.enginePaths.ffmpeg),
    '--js-runtimes', `deno:${params.enginePaths.deno}`,
    '-f', formatSelector,
    '--progress-template',
    'download:NFPROG|%(progress.status)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s|%(progress.fragment_index)s|%(progress.fragment_count)s',
    '--print', 'after_move:NFFINAL|%(filepath)s',
    '-o', outTemplate,
  ];

  if (!params.audioOnly) {
    // Remux compatible video containers to MP4 without touching audio-only files (m4a/mp3) or incompatible legacy containers (ogv)
    args.push('--merge-output-format', 'mp4', '--remux-video', 'mkv>mp4/mov>mp4/flv>mp4/ts>mp4/m4v>mp4/webm>mp4');
  }
  if (params.speedLimitBps && params.speedLimitBps > 0) {
    args.push('--limit-rate', String(params.speedLimitBps));
  }
  if (params.proxyUrl) {
    args.push('--proxy', params.proxyUrl);
  }
  if (params.headers?.referer) {
    args.push('--referer', params.headers.referer);
  }
  if (params.headers?.userAgent) {
    args.push('--user-agent', params.headers.userAgent);
  }
  if (params.subtitleLanguages && params.subtitleLanguages.length > 0) {
    args.push('--write-subs', '--sub-langs', params.subtitleLanguages.join(','));
  }
  if (params.preserveChapters) {
    args.push('--embed-chapters', '--embed-metadata');
  }

  args.push('--', params.url);

  return new Promise<YtDlpDownloadResult>((resolve, reject) => {
    if (params.signal?.aborted) {
      reject(new Error('Download cancelled or paused'));
      return;
    }

    const proc = spawn(params.enginePaths.ytDlp, args, {
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    params.processTracker?.register(proc, 'yt-dlp.exe');
    params.onSpawned?.(proc);

    let stdoutBuf = '';
    let stderrBuf = '';
    let finalFilePath: string | null = null;
    let aborted = false;
    let completedStreamsBytes = 0;
    let currentStreamMaxBytes = 0;
    let lastKnownSpeedBps = 0;
    let streamCount = 0;
    const expectsTwoStreams =
      !params.audioOnly &&
      (Boolean(params.formatId && params.audioFormatId) || (!params.formatId && formatSelector.includes('+')));

    const onAbort = () => {
      aborted = true;
      try {
        proc.kill('SIGINT');
      } catch {}
      setTimeout(() => {
        if (proc.pid && !proc.killed) {
          params.processTracker?.killProcessTree(proc.pid);
        }
      }, 1500);
    };
    params.signal?.addEventListener('abort', onAbort, { once: true });

    const handleLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed) return;

      if (trimmed.startsWith('NFPROG|')) {
        const parts = trimmed.split('|');
        const statusRaw = parts[1] ?? 'downloading';
        const downloaded = parseNumeric(parts[2]) ?? 0;
        const total = parseNumeric(parts[3]) ?? parseNumeric(parts[4]);
        const parsedSpeed = parseNumeric(parts[5]);
        if (parsedSpeed !== null && parsedSpeed > 0) {
          lastKnownSpeedBps = parsedSpeed;
        }
        const speed = parsedSpeed !== null && parsedSpeed > 0 ? parsedSpeed : statusRaw === 'downloading' ? lastKnownSpeedBps : 0;
        const eta = parseNumeric(parts[6]);
        const fragIdx = parseNumeric(parts[7]);
        const fragCount = parseNumeric(parts[8]);

        if (downloaded > currentStreamMaxBytes) {
          currentStreamMaxBytes = downloaded;
        }

        let streamPct = 0;
        if (total && total > 0) {
          streamPct = Math.min(100, Math.max(0, (downloaded / total) * 100));
        } else if (fragIdx !== null && fragCount !== null && fragCount > 0) {
          streamPct = Math.min(100, Math.max(0, (fragIdx / fragCount) * 100));
        }

        // Smoothly map multi-stream video+audio downloads (stream 1 = 0..85%, stream 2 = 85..99%)
        let overallPct = Math.min(99.5, streamPct);
        if (expectsTwoStreams) {
          overallPct = streamCount === 0 ? Math.min(85, streamPct * 0.85) : Math.min(99.5, 85 + streamPct * 0.145);
        }

        const totalDownloaded = completedStreamsBytes + downloaded;
        const reportedTotal = total ? completedStreamsBytes + total : null;

        if (statusRaw === 'finished') {
          completedStreamsBytes += Math.max(downloaded, currentStreamMaxBytes);
          currentStreamMaxBytes = 0;
          streamCount++;
        }

        params.onProgress?.({
          status: statusRaw === 'finished' ? 'finished' : 'downloading',
          downloadedBytes: Math.round(totalDownloaded),
          totalBytes: reportedTotal ? Math.round(reportedTotal) : null,
          speedBps: Math.round(speed),
          etaSec: eta !== null ? Math.ceil(eta) : null,
          progress: Math.round(overallPct * 10) / 10,
        });
      } else if (trimmed.startsWith('NFFINAL|')) {
        finalFilePath = trimmed.slice('NFFINAL|'.length).trim();
      } else if (
        trimmed.includes('[Merger]') ||
        trimmed.includes('Merging formats') ||
        trimmed.includes('[VideoRemuxer]') ||
        trimmed.includes('[FixupM3u8]') ||
        trimmed.includes('[FixupM4a]')
      ) {
        params.onProgress?.({
          status: 'merging',
          downloadedBytes: Math.round(completedStreamsBytes || currentStreamMaxBytes),
          totalBytes: null,
          speedBps: 0,
          etaSec: null,
          progress: 99,
        });
      }
    };

    proc.stdout?.on('data', (chunk: Buffer) => {
      stdoutBuf += chunk.toString('utf8');
      const lines = stdoutBuf.split(/\r?\n/);
      stdoutBuf = lines.pop() ?? '';
      for (const l of lines) handleLine(l);
    });

    proc.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      stderrBuf = (stderrBuf + text).slice(-16000);
      for (const l of text.split(/\r?\n/)) {
        if (
          l.includes('NFPROG|') ||
          l.includes('[Merger]') ||
          l.includes('[VideoRemuxer]') ||
          l.includes('Merging formats')
        ) {
          handleLine(l);
        }
      }
    });

    proc.on('error', (err) => {
      params.signal?.removeEventListener('abort', onAbort);
      reject(err);
    });

    proc.on('close', (code) => {
      params.signal?.removeEventListener('abort', onAbort);
      if (stdoutBuf.trim()) handleLine(stdoutBuf);

      if (aborted) {
        reject(new Error('Download paused or cancelled'));
        return;
      }

      if (code !== 0) {
        // If only container remuxing failed (e.g. codec cannot be stream-copied into MP4) and the original downloaded media file exists, recover gracefully
        if (/VideoRemuxer|Postprocessing:\s*Conversion failed/i.test(stderrBuf)) {
          const candidates = fs
            .readdirSync(params.tempDir)
            .filter((f) => !f.endsWith('.part') && !f.endsWith('.ytdl') && !f.endsWith('.vtt') && !f.endsWith('.srt'))
            .map((f) => path.join(params.tempDir, f))
            .filter((p) => {
              try {
                const st = fs.statSync(p);
                if (st.isFile() && st.size === 0) {
                  fs.unlinkSync(p);
                  return false;
                }
                return st.isFile() && st.size > 0;
              } catch {
                return false;
              }
            })
            .sort((a, b) => fs.statSync(b).size - fs.statSync(a).size);
          if (candidates[0]) {
            const subtitleFiles = fs
              .readdirSync(params.tempDir)
              .filter((f) => /\.(vtt|srt|ass|lrc)$/i.test(f))
              .map((f) => path.join(params.tempDir, f));
            resolve({
              outputFilePath: candidates[0],
              finalSizeBytes: fs.statSync(candidates[0]).size,
              subtitleFiles,
            });
            return;
          }
        }

        const errLine = stderrBuf
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter((l) => l.startsWith('ERROR:'))
          .pop();
        reject(new Error(errLine ? errLine.replace(/^ERROR:\s*/, '') : `yt-dlp exited with code ${code}: ${stderrBuf.trim().slice(-300)}`));
        return;
      }

      // Locate final file if --print after_move didn't emit (fallback scan of tempDir)
      if (!finalFilePath || !fs.existsSync(finalFilePath)) {
        const files = fs
          .readdirSync(params.tempDir)
          .filter((f) => !f.endsWith('.part') && !f.endsWith('.ytdl') && !f.endsWith('.vtt') && !f.endsWith('.srt'))
          .map((f) => path.join(params.tempDir, f))
          .filter((p) => fs.statSync(p).isFile())
          .sort((a, b) => fs.statSync(b).size - fs.statSync(a).size);
        finalFilePath = files[0] ?? null;
      }

      if (!finalFilePath || !fs.existsSync(finalFilePath)) {
        reject(new Error('yt-dlp completed but no output media file was produced'));
        return;
      }

      const subtitleFiles = fs
        .readdirSync(params.tempDir)
        .filter((f) => /\.(vtt|srt|ass|lrc)$/i.test(f))
        .map((f) => path.join(params.tempDir, f));

      resolve({
        outputFilePath: finalFilePath,
        finalSizeBytes: fs.statSync(finalFilePath).size,
        subtitleFiles,
      });
    });
  });
}
