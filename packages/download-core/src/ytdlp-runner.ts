import { ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { isYouTubeUrl } from '@novafetch/shared';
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
  formatHasAudio?: boolean;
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

function escapeYtDlpTemplate(raw: string): string {
  return raw.replace(/%/g, '%%');
}

export async function runYtDlpDownload(params: YtDlpDownloadParams): Promise<YtDlpDownloadResult> {
  fs.mkdirSync(params.tempDir, { recursive: true });
  const outTemplate = path.join(
    escapeYtDlpTemplate(params.tempDir),
    `${escapeYtDlpTemplate(params.outputBaseName)}.%(ext)s`,
  );

  // Prefer native H.264 (avc1) + AAC (mp4a) in MP4 first so 1080p/720p videos need zero re-encoding;
  // higher tiers (2K/4K VP9/AV1) still download and auto-standardize to H.264/AAC 8-bit YUV 4:2:0 MP4 when enabled.
  let formatSelector =
    'bestvideo[vcodec^=avc1]+bestaudio[acodec^=mp4a]/bestvideo[vcodec^=avc1]+bestaudio[ext=m4a]/best[vcodec^=avc1][ext=mp4]/bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/bestvideo+bestaudio/best';
  if (params.audioOnly) {
    formatSelector = params.audioFormatId || 'bestaudio/best';
  } else if (params.formatId && params.audioFormatId) {
    formatSelector = `${params.formatId}+${params.audioFormatId}/${params.formatId}`;
  } else if (params.formatId && params.formatHasAudio) {
    // Muxed progressive stream already contains audio; never force a duplicate audio track
    formatSelector = params.formatId;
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
    '-f', formatSelector,
    '--progress-template',
    'download:NFPROG|%(progress.status)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s|%(progress.fragment_index)s|%(progress.fragment_count)s',
    // Use JSON-encoded %(filepath)j so Windows cp1252 stdout never corrupts Sinhala/Unicode filenames
    '--print', 'after_move:NFFINAL|%(filepath)j',
    '-o', outTemplate,
  ];

  if (isYouTubeUrl(params.url)) {
    args.push('--js-runtimes', `deno:${params.enginePaths.deno}`);
  }
  if (!params.audioOnly) {
    // Only remux MP4-compatible containers; leave WebM (VP9/Opus) for FFmpeg H.264/AAC standardization so we never stuff Opus/VP9 into MP4 blindly
    args.push('--merge-output-format', 'mp4', '--remux-video', 'mkv>mp4/mov>mp4/flv>mp4/ts>mp4/m4v>mp4');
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
    args.push('--write-subs', '--write-auto-subs', '--sub-langs', params.subtitleLanguages.join(','));
  }
  if (params.embedThumbnails) {
    args.push('--embed-thumbnail');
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
    let stderrLineBuf = '';
    let finalFilePath: string | null = null;
    let aborted = false;
    let completedStreamsBytes = 0;
    let currentStreamMaxBytes = 0;
    let lastKnownSpeedBps = 0;
    let maxReportedPct = 0;
    let streamCount = 0;
    const expectsTwoStreams =
      !params.audioOnly &&
      (Boolean(params.formatId && params.audioFormatId) || (!params.formatId && formatSelector.includes('+')));

    const onAbort = () => {
      aborted = true;
      if (process.platform === 'win32') {
        // On Windows, kill the whole process tree (yt-dlp + child ffmpeg/deno) immediately so no orphan processes linger
        if (proc.pid) {
          params.processTracker?.killProcessTree(proc.pid);
        }
        if (proc.exitCode === null) {
          try {
            proc.kill('SIGKILL');
          } catch {}
        }
        return;
      }
      try {
        proc.kill('SIGINT');
      } catch {}
      setTimeout(() => {
        if (proc.pid && proc.exitCode === null) {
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

        // Smoothly map multi-stream video+audio downloads (stream 1 = 0..85%, stream 2 = 85..99%) without jumping backwards
        let overallPct = Math.min(99.5, streamPct);
        if (expectsTwoStreams) {
          overallPct = streamCount === 0 ? Math.min(85, streamPct * 0.85) : Math.min(99.5, 85 + streamPct * 0.145);
        }
        overallPct = Math.max(maxReportedPct, overallPct);
        maxReportedPct = overallPct;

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
        const rawPath = trimmed.slice('NFFINAL|'.length).trim();
        try {
          const parsed = JSON.parse(rawPath);
          finalFilePath = typeof parsed === 'string' ? parsed : rawPath;
        } catch {
          finalFilePath = rawPath;
        }
      } else if (
        trimmed.includes('[Merger]') ||
        trimmed.includes('Merging formats') ||
        trimmed.includes('[VideoRemuxer]') ||
        trimmed.includes('[FixupM3u8]') ||
        trimmed.includes('[FixupM4a]')
      ) {
        maxReportedPct = Math.max(maxReportedPct, 99);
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
      stderrLineBuf += text;
      const lines = stderrLineBuf.split(/\r?\n/);
      stderrLineBuf = lines.pop() ?? '';
      for (const l of lines) {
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
      if (stderrLineBuf.trim()) handleLine(stderrLineBuf);

      if (aborted) {
        reject(new Error('Download paused or cancelled'));
        return;
      }

      if (code !== 0) {
        // Recover ONLY when VideoRemuxer failed on a SINGLE already-merged file (never pick a silent .fXXX video-only file when separate audio exists)
        if (/VideoRemuxer/i.test(stderrBuf)) {
          const candidates = fs
            .readdirSync(params.tempDir)
            .filter((f) => !f.endsWith('.part') && !f.endsWith('.ytdl') && !f.endsWith('.vtt') && !f.endsWith('.srt') && !/\.(jpg|jpeg|png|webp)$/i.test(f))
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
          const hasUnmergedSplitStreams = candidates.length > 1 && candidates.some((c) => /\.f\d+\.[^.]+$/i.test(c));
          if (candidates[0] && !hasUnmergedSplitStreams) {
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
