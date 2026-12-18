import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  type AnalyzedSource,
  type MediaFormatOption,
  type PlaylistItemSummary,
  type SubtitleOption,
  extractSiteLabel,
  inferSourceKindFromUrl,
  sanitizeFilename,
  validateDownloadUrl,
} from '@novafetch/shared';
import type { ResolvedEnginePaths } from './engine-paths.js';

const execFileAsync = promisify(execFile);

export interface ResolveSourceOptions {
  enginePaths: ResolvedEnginePaths;
  headers?: { referer?: string; userAgent?: string };
  proxyUrl?: string;
  forceEngine?: 'auto' | 'aria2' | 'yt-dlp';
  allowPlaylist?: boolean;
  timeoutMs?: number;
}

function isExplicitPlaylistUrl(rawUrl: string): boolean {
  // Never treat YouTube auto-generated Mix/Radio URLs or single watch?v=... links as playlists
  if (/[?&]list=RD/i.test(rawUrl) || /[?&]start_radio=1/i.test(rawUrl)) {
    return false;
  }
  if (/[?&]v=[a-zA-Z0-9_-]+/i.test(rawUrl)) {
    return false;
  }
  return /[?&]list=|[/-]playlist/i.test(rawUrl);
}

function parseContentDispositionFilename(header: string | null): string | null {
  if (!header) return null;
  // RFC 5987 UTF-8 filename*
  const star = header.match(/filename\*\s*=\s*(?:UTF-8''|utf-8'')([^;\r\n]+)/i);
  if (star?.[1]) {
    try {
      return decodeURIComponent(star[1].trim().replace(/^["']|["']$/g, ''));
    } catch {}
  }
  const quoted = header.match(/filename\s*=\s*"([^"]+)"/i);
  if (quoted?.[1]) return quoted[1];
  const bare = header.match(/filename\s*=\s*([^;\r\n]+)/i);
  if (bare?.[1]) return bare[1].trim();
  return null;
}

function filenameFromUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const seg = parsed.pathname.split('/').filter(Boolean).pop();
    if (seg) {
      const decoded = decodeURIComponent(seg);
      const leaf = decoded.split(/[/\\]/).filter(Boolean).pop() || decoded;
      return sanitizeFilename(leaf);
    }
  } catch {}
  return 'download.bin';
}

async function probeHttpHeaders(
  url: string,
  headers?: { referer?: string; userAgent?: string },
  timeoutMs = 15000,
): Promise<{
  finalUrl: string;
  status: number;
  contentType: string | null;
  contentLength: number | null;
  acceptRanges: boolean;
  etag: string | null;
  lastModified: string | null;
  dispositionFilename: string | null;
}> {
  const reqHeaders: Record<string, string> = {
    'User-Agent': headers?.userAgent || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) NovaFetch/1.0',
  };
  if (headers?.referer) reqHeaders['Referer'] = headers.referer;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let res = await fetch(url, { method: 'HEAD', headers: reqHeaders, redirect: 'follow', signal: controller.signal });
    // Some servers/CDNs reject HEAD (405/501/400/403 on GET-signed URLs) — fall back to a 1-byte Range GET
    if (res.status === 405 || res.status === 501 || res.status === 400 || res.status === 403) {
      res = await fetch(url, {
        method: 'GET',
        headers: { ...reqHeaders, Range: 'bytes=0-0' },
        redirect: 'follow',
        signal: controller.signal,
      });
      await res.body?.cancel().catch(() => {});
    }

    // Validate final redirect URL scheme for security
    const finalCheck = validateDownloadUrl(res.url || url);
    if (!finalCheck.valid) {
      throw new Error(`Unsafe redirect destination blocked: ${finalCheck.reason}`);
    }

    const contentRange = res.headers.get('content-range');
    let contentLength: number | null = null;
    if (contentRange) {
      const m = contentRange.match(/\/(\d+)$/);
      if (m?.[1]) contentLength = Number(m[1]);
    }
    if (contentLength === null) {
      const cl = res.headers.get('content-length');
      if (cl && /^\d+$/.test(cl)) contentLength = Number(cl);
    }

    const acceptRanges =
      (res.headers.get('accept-ranges') ?? '').toLowerCase().includes('bytes') ||
      res.status === 206;

    return {
      finalUrl: res.url || url,
      status: res.status,
      contentType: res.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() ?? null,
      contentLength: contentLength !== null && Number.isFinite(contentLength) ? contentLength : null,
      acceptRanges,
      etag: res.headers.get('etag'),
      lastModified: res.headers.get('last-modified'),
      dispositionFilename: parseContentDispositionFilename(res.headers.get('content-disposition')),
    };
  } finally {
    clearTimeout(timer);
  }
}

function classifyYtDlpError(stderr: string): { isDrm: boolean; message: string } {
  const lower = stderr.toLowerCase();
  if (lower.includes('drm') || lower.includes('widevine') || lower.includes('playready') || lower.includes('encrypted')) {
    return {
      isDrm: true,
      message: 'This media is DRM-protected. NovaFetch does not bypass DRM or copy protection.',
    };
  }
  if (lower.includes('login') || lower.includes('sign in') || lower.includes('private video') || lower.includes('members-only') || lower.includes('cookies')) {
    return {
      isDrm: false,
      message: 'This media requires authentication or is private. NovaFetch only downloads publicly accessible or authorized media.',
    };
  }
  if (lower.includes('unsupported url')) {
    return {
      isDrm: false,
      message: 'This URL is not a supported media source or downloadable file.',
    };
  }
  const cleanLine = stderr
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith('ERROR:'))
    .pop();
  return {
    isDrm: false,
    message: cleanLine ? cleanLine.replace(/^ERROR:\s*/, '') : stderr.trim().slice(0, 300) || 'Failed to analyze media URL',
  };
}

export async function analyzeWithYtDlp(
  url: string,
  options: ResolveSourceOptions,
  flatPlaylist = false,
): Promise<AnalyzedSource> {
  const args: string[] = [
    '--dump-single-json',
    '--no-warnings',
    '--no-color',
    '--skip-download',
    '--js-runtimes', `deno:${options.enginePaths.deno}`,
  ];
  if (flatPlaylist) {
    args.push('--flat-playlist');
  } else {
    args.push('--no-playlist');
  }
  if (options.proxyUrl) {
    args.push('--proxy', options.proxyUrl);
  }
  if (options.headers?.referer) {
    args.push('--referer', options.headers.referer);
  }
  if (options.headers?.userAgent) {
    args.push('--user-agent', options.headers.userAgent);
  }
  args.push('--', url);

  try {
    const { stdout } = await execFileAsync(options.enginePaths.ytDlp, args, {
      timeout: options.timeoutMs ?? 45000,
      maxBuffer: 25 * 1024 * 1024,
      windowsHide: true,
    });
    const info = JSON.parse(stdout) as Record<string, unknown>;
    const site = String(info.extractor_key ?? info.extractor ?? extractSiteLabel(url));
    const title = String(info.title ?? filenameFromUrl(url));
    const isPlaylist = info._type === 'playlist' || Array.isArray(info.entries);

    if (isPlaylist && Array.isArray(info.entries)) {
      const playlistItems: PlaylistItemSummary[] = (info.entries as Array<Record<string, unknown>>)
        .filter(Boolean)
        .map((entry, idx) => ({
          index: idx + 1,
          id: String(entry.id ?? idx + 1),
          title: String(entry.title ?? `Item ${idx + 1}`),
          url: String(entry.webpage_url ?? entry.url ?? url),
          durationSec: typeof entry.duration === 'number' ? entry.duration : undefined,
          thumbnail: typeof entry.thumbnail === 'string' ? entry.thumbnail : undefined,
        }));

      return {
        url,
        normalizedUrl: url,
        sourceKind: 'media_website',
        engine: 'yt-dlp',
        title,
        filename: sanitizeFilename(`${title}.mp4`),
        site,
        supportsResume: true,
        thumbnail: typeof info.thumbnail === 'string' ? info.thumbnail : playlistItems[0]?.thumbnail,
        uploader: typeof info.uploader === 'string' ? info.uploader : undefined,
        isPlaylist: true,
        playlistTitle: title,
        playlistCount: playlistItems.length,
        playlistItems,
      };
    }

    const rawFormats = Array.isArray(info.formats) ? (info.formats as Array<Record<string, unknown>>) : [];
    const formats: MediaFormatOption[] = rawFormats
      .filter((f) => typeof f.format_id === 'string')
      .map((f) => {
        const vcodec = typeof f.vcodec === 'string' ? f.vcodec : 'none';
        const acodec = typeof f.acodec === 'string' ? f.acodec : 'none';
        const width = typeof f.width === 'number' ? f.width : undefined;
        const height = typeof f.height === 'number' ? f.height : undefined;
        return {
          formatId: String(f.format_id),
          ext: String(f.ext ?? info.ext ?? 'mp4'),
          resolution: width && height ? `${width}x${height}` : typeof f.resolution === 'string' ? f.resolution : undefined,
          width,
          height,
          fps: typeof f.fps === 'number' ? f.fps : undefined,
          vcodec: vcodec !== 'none' ? vcodec : undefined,
          acodec: acodec !== 'none' ? acodec : undefined,
          tbrKbps: typeof f.tbr === 'number' ? Math.round(f.tbr) : undefined,
          vbrKbps: typeof f.vbr === 'number' ? Math.round(f.vbr) : undefined,
          abrKbps: typeof f.abr === 'number' ? Math.round(f.abr) : undefined,
          filesizeBytes: typeof f.filesize === 'number' ? f.filesize : undefined,
          filesizeApproxBytes: typeof f.filesize_approx === 'number' ? f.filesize_approx : undefined,
          hasVideo: vcodec !== 'none',
          hasAudio: acodec !== 'none',
          language: typeof f.language === 'string' ? f.language : undefined,
          formatNote: typeof f.format_note === 'string' ? f.format_note : undefined,
          protocol: typeof f.protocol === 'string' ? f.protocol : undefined,
        };
      });

    const audioLanguages = Array.from(
      new Set(formats.map((f) => f.language).filter((l): l is string => Boolean(l))),
    );

    const subtitles: SubtitleOption[] = [];
    const collectSubs = (obj: unknown, isAuto: boolean) => {
      if (!obj || typeof obj !== 'object') return;
      for (const [lang, list] of Object.entries(obj as Record<string, unknown>)) {
        if (!Array.isArray(list) || list.length === 0) continue;
        const first = list[0] as Record<string, unknown>;
        subtitles.push({
          language: lang,
          name: typeof first.name === 'string' ? first.name : lang,
          ext: typeof first.ext === 'string' ? first.ext : 'vtt',
          isAutoGenerated: isAuto,
        });
      }
    };
    collectSubs(info.subtitles, false);
    collectSubs(info.automatic_captions, true);

    const hasVideoOnly = formats.some((f) => f.hasVideo && !f.hasAudio);
    const hasAudioOnly = formats.some((f) => !f.hasVideo && f.hasAudio);
    const hasAnyVideo = formats.some((f) => f.hasVideo) || (typeof info.vcodec === 'string' && info.vcodec !== 'none');
    const ext = hasAnyVideo ? 'mp4' : String(info.ext ?? 'mp4');
    const bestSize =
      typeof info.filesize === 'number'
        ? info.filesize
        : typeof info.filesize_approx === 'number'
          ? info.filesize_approx
          : undefined;

    return {
      url,
      normalizedUrl: String(info.webpage_url ?? url),
      sourceKind: inferSourceKindFromUrl(url),
      engine: 'yt-dlp',
      title,
      filename: sanitizeFilename(`${title}.${ext}`),
      site,
      fileSizeBytes: bestSize,
      supportsResume: !info.is_live,
      thumbnail: typeof info.thumbnail === 'string' ? info.thumbnail : undefined,
      durationSec: typeof info.duration === 'number' ? info.duration : undefined,
      uploader: typeof info.uploader === 'string' ? info.uploader : undefined,
      isLive: Boolean(info.is_live),
      isPlaylist: false,
      formats,
      audioLanguages,
      subtitles,
      requiresMerge: hasVideoOnly && hasAudioOnly,
      isDrmProtected: Boolean(info.has_drm),
      unsupportedReason: info.has_drm
        ? 'This media is DRM-protected and cannot be downloaded by NovaFetch.'
        : undefined,
    };
  } catch (err) {
    const stderr = (err as { stderr?: string }).stderr ?? (err instanceof Error ? err.message : String(err));
    const classified = classifyYtDlpError(stderr);
    return {
      url,
      normalizedUrl: url,
      sourceKind: inferSourceKindFromUrl(url),
      engine: 'yt-dlp',
      title: filenameFromUrl(url),
      filename: filenameFromUrl(url),
      site: extractSiteLabel(url),
      supportsResume: false,
      isDrmProtected: classified.isDrm,
      unsupportedReason: classified.message,
    };
  }
}

export async function resolveDownloadSource(rawUrl: string, options: ResolveSourceOptions): Promise<AnalyzedSource> {
  const checked = validateDownloadUrl(rawUrl);
  if (!checked.valid || !checked.normalized) {
    return {
      url: rawUrl,
      normalizedUrl: rawUrl,
      sourceKind: 'direct_file',
      engine: 'aria2',
      title: 'Invalid URL',
      filename: 'invalid',
      site: 'invalid',
      supportsResume: false,
      unsupportedReason: checked.reason ?? 'Invalid URL',
    };
  }

  const normalizedUrl = checked.normalized;
  const inferred = inferSourceKindFromUrl(normalizedUrl);
  const site = extractSiteLabel(normalizedUrl);

  // Magnet, torrent, metalink, FTP -> aria2 directly
  if (inferred === 'magnet' || inferred === 'torrent' || inferred === 'metalink' || inferred === 'ftp') {
    const magnetNameMatch = normalizedUrl.match(/[?&]dn=([^&]+)/i);
    const title = magnetNameMatch?.[1]
      ? decodeURIComponent(magnetNameMatch[1].replace(/\+/g, ' '))
      : filenameFromUrl(normalizedUrl);
    return {
      url: rawUrl,
      normalizedUrl,
      sourceKind: inferred,
      engine: 'aria2',
      title,
      filename: sanitizeFilename(title),
      site,
      supportsResume: true,
    };
  }

  // HLS / MPEG-DASH or forced yt-dlp -> yt-dlp analyzer
  if (inferred === 'hls' || inferred === 'dash' || options.forceEngine === 'yt-dlp') {
    const looksLikePlaylist = options.allowPlaylist !== false && isExplicitPlaylistUrl(normalizedUrl);
    return analyzeWithYtDlp(normalizedUrl, options, looksLikePlaylist);
  }

  // For non-HLS/DASH HTTP/HTTPS URLs when yt-dlp is not explicitly forced, run a fast HEAD probe first.
  // If the server serves a direct file/media attachment (not HTML and not an HLS/DASH manifest),
  // preserve RFC 5987 UTF-8/Sinhala Content-Disposition filename and route directly to multi-connection aria2.
  const looksLikeKnownVideoPlatform = /(youtube\.com|youtu\.be|vimeo\.com|tiktok\.com|twitch\.tv|facebook\.com|fb\.watch|instagram\.com|twitter\.com|x\.com|reddit\.com|dailymotion\.com|soundcloud\.com|bilibili\.com|ted\.com\/talks|rumble\.com|streamable\.com|loom\.com)/i.test(
    normalizedUrl,
  );

  if (
    options.forceEngine === 'aria2' ||
    inferred === 'direct_file' ||
    inferred === 'direct_media' ||
    !looksLikeKnownVideoPlatform
  ) {
    try {
      const head = await probeHttpHeaders(normalizedUrl, options.headers, options.timeoutMs ?? 10000);
      if (head.status >= 400) {
        if (options.forceEngine === 'aria2' || inferred === 'direct_file' || inferred === 'direct_media') {
          return {
            url: rawUrl,
            normalizedUrl: head.finalUrl,
            sourceKind: inferred,
            engine: 'aria2',
            title: filenameFromUrl(head.finalUrl),
            filename: filenameFromUrl(head.finalUrl),
            site,
            supportsResume: false,
            unsupportedReason: `Server returned HTTP ${head.status}`,
          };
        }
      } else {
        const ct = head.contentType ?? '';
        const isManifest =
          ct === 'application/vnd.apple.mpegurl' ||
          ct === 'application/x-mpegurl' ||
          ct === 'application/dash+xml' ||
          /\.m3u8(\?|$)/i.test(head.finalUrl) ||
          /\.mpd(\?|$)/i.test(head.finalUrl);
        const isHtmlPage = ct.startsWith('text/html') || ct.startsWith('application/xhtml');

        if (!isHtmlPage && !isManifest && (ct || head.dispositionFilename || options.forceEngine === 'aria2')) {
          const name = sanitizeFilename(head.dispositionFilename || filenameFromUrl(head.finalUrl));
          return {
            url: rawUrl,
            normalizedUrl: head.finalUrl,
            sourceKind: ct.startsWith('video/') || ct.startsWith('audio/') ? 'direct_media' : 'direct_file',
            engine: 'aria2',
            title: name,
            filename: name,
            site: extractSiteLabel(head.finalUrl),
            mimeType: ct || undefined,
            fileSizeBytes: head.contentLength ?? undefined,
            supportsResume: head.acceptRanges,
            etag: head.etag ?? undefined,
            lastModified: head.lastModified ?? undefined,
          };
        }
      }
    } catch (err) {
      if (options.forceEngine === 'aria2') {
        return {
          url: rawUrl,
          normalizedUrl,
          sourceKind: inferred,
          engine: 'aria2',
          title: filenameFromUrl(normalizedUrl),
          filename: filenameFromUrl(normalizedUrl),
          site,
          supportsResume: false,
          unsupportedReason: err instanceof Error ? err.message : String(err),
        };
      }
    }
  }

  // Webpage or media platform URL -> analyze dynamically with yt-dlp
  const looksLikePlaylist = options.allowPlaylist !== false && isExplicitPlaylistUrl(normalizedUrl);
  return analyzeWithYtDlp(normalizedUrl, options, looksLikePlaylist);
}
