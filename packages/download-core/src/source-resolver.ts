import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  type AnalyzedSource,
  type MediaFormatOption,
  type PlaylistItemSummary,
  type SubtitleOption,
  extractSiteLabel,
  inferSourceKindFromUrl,
  isYouTubeUrl,
  sanitizeFilename,
  sanitizeTitleForFilename,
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

const KNOWN_VIDEO_PLATFORM_DOMAINS = [
  'youtube.com',
  'youtu.be',
  'youtube-nocookie.com',
  'vimeo.com',
  'tiktok.com',
  'twitch.tv',
  'facebook.com',
  'fb.watch',
  'instagram.com',
  'twitter.com',
  'x.com',
  'reddit.com',
  'dailymotion.com',
  'dai.ly',
  'soundcloud.com',
  'bilibili.com',
  'rumble.com',
  'streamable.com',
  'loom.com',
] as const;

function isFacebookHost(host: string): boolean {
  const h = host.toLowerCase();
  return h === 'facebook.com' || h.endsWith('.facebook.com');
}

/**
 * Rewrites Facebook desktop/mobile URL variants that yt-dlp rejects as Unsupported URL
 * (/reels/<id>/, /<user>/reel/<id>/, /watch/<id>/, /videos/<id>/) into canonical URLs
 * supported by yt-dlp's [facebook] / [facebook:reel] extractors.
 */
export function canonicalizeFacebookUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    if (!isFacebookHost(host)) return rawUrl;

    for (const param of Array.from(parsed.searchParams.keys())) {
      if (
        param.startsWith('__cft__') ||
        param === '__tn__' ||
        param === 'ref' ||
        param === 'notif_id' ||
        param === 'notif_t' ||
        param === 'acontext' ||
        param === 'mibextid' ||
        param === 'rdid' ||
        param === 'comment_tracking'
      ) {
        parsed.searchParams.delete(param);
      }
    }
    parsed.hash = '';

    const p = parsed.pathname;
    const reelMatch = p.match(/^\/(?:[^/]+\/)?reels?\/(\d{5,})(?:\/|$)/i);
    if (reelMatch?.[1]) {
      return `https://www.facebook.com/reel/${reelMatch[1]}/`;
    }
    const watchOrVideosId = p.match(/^\/(?:watch|videos)\/(\d{5,})(?:\/|$)/i);
    if (watchOrVideosId?.[1]) {
      return `https://www.facebook.com/watch/?v=${watchOrVideosId[1]}`;
    }
    const vParam = parsed.searchParams.get('v');
    if (vParam && /^\d{5,}$/.test(vParam) && /^\/(?:watch(?:\/live)?\/?|video\.php)$/i.test(p)) {
      return `https://www.facebook.com/watch/?v=${vParam}`;
    }
    if (host !== 'www.facebook.com') {
      parsed.hostname = 'www.facebook.com';
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

async function resolveFacebookShareRedirectIfNeeded(rawUrl: string): Promise<string> {
  const canonical = canonicalizeFacebookUrl(rawUrl);
  try {
    const parsed = new URL(canonical);
    const host = parsed.hostname.toLowerCase();
    const isShareLink =
      (isFacebookHost(host) && /^\/share\/[rvp]\/[^/]+/i.test(parsed.pathname)) ||
      host === 'fb.watch' ||
      host.endsWith('.fb.watch');
    if (!isShareLink) return canonical;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const res = await fetch(canonical, {
        method: 'GET',
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
          Range: 'bytes=0-0',
        },
        redirect: 'follow',
        signal: controller.signal,
      });
      await res.body?.cancel().catch(() => {});
      if (res.url && res.url !== canonical) {
        const dest = canonicalizeFacebookUrl(res.url);
        const destParsed = new URL(dest);
        if (
          isFacebookHost(destParsed.hostname) &&
          !/^\/login/i.test(destParsed.pathname) &&
          !destParsed.searchParams.has('_fb_noscript') &&
          (/^\/reel\/\d{5,}/i.test(destParsed.pathname) ||
            (destParsed.pathname.startsWith('/watch') && /^\d{5,}$/.test(destParsed.searchParams.get('v') ?? '')) ||
            /\/videos\/(?:[^/]+\/)?\d{5,}/i.test(destParsed.pathname) ||
            /\/posts\/[^/]+/i.test(destParsed.pathname) ||
            /\/permalink\/\d+/i.test(destParsed.pathname))
        ) {
          return dest;
        }
      }
    } finally {
      clearTimeout(timer);
    }
  } catch {}
  return canonical;
}

function isKnownVideoPlatformUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    if (host === 'ted.com' || host.endsWith('.ted.com')) {
      return /^\/talks\//i.test(parsed.pathname);
    }
    return KNOWN_VIDEO_PLATFORM_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
  } catch {
    return false;
  }
}

function isExplicitPlaylistUrl(rawUrl: string): boolean {
  // Never treat YouTube auto-generated Mix/Radio URLs as playlists
  if (/[?&]list=RD/i.test(rawUrl) || /[?&]start_radio=1/i.test(rawUrl)) {
    return false;
  }
  // Support explicit YouTube playlists (?list=PL/OL/UU/LL...) even alongside v= when allowPlaylist is true
  if (/[?&]list=(PL|OL|UU|LL|FL|WL)[a-zA-Z0-9_-]+/i.test(rawUrl)) {
    return true;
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
    let usedRangeProbe = false;
    // Some servers/CDNs reject HEAD (405/501/400/403 on GET-signed URLs) — fall back to a 1-byte Range GET
    if (res.status === 405 || res.status === 501 || res.status === 400 || res.status === 403) {
      usedRangeProbe = true;
      res = await fetch(url, {
        method: 'GET',
        headers: { ...reqHeaders, Range: 'bytes=0-0' },
        redirect: 'follow',
        signal: controller.signal,
      });
      await res.body?.cancel().catch(() => {});
      // If Range: bytes=0-0 returned 416 (e.g. 0-byte file or Range unsupported), retry plain GET header inspection
      if (res.status === 416) {
        usedRangeProbe = false;
        res = await fetch(url, {
          method: 'GET',
          headers: reqHeaders,
          redirect: 'follow',
          signal: controller.signal,
        });
        await res.body?.cancel().catch(() => {});
      }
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
    // Never treat the 1-byte Content-Length of a 206 Range probe (with missing or wildcard Content-Range) as the total file size!
    if (contentLength === null && !(usedRangeProbe && res.status === 206)) {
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

function classifyYtDlpError(stderr: string): { isDrm: boolean; isTransient: boolean; message: string } {
  const lower = stderr.toLowerCase();
  if (
    lower.includes('this video is drm protected') ||
    lower.includes('drm protected') ||
    lower.includes('widevine') ||
    lower.includes('playready') ||
    lower.includes('fairplay')
  ) {
    return {
      isDrm: true,
      isTransient: false,
      message: 'This media is DRM-protected. NovaFetch does not bypass DRM or copy protection.',
    };
  }
  if (
    lower.includes('http error 429') ||
    lower.includes('too many requests') ||
    lower.includes('sign in to confirm you’re not a bot') ||
    lower.includes("sign in to confirm you're not a bot") ||
    lower.includes('timed out') ||
    lower.includes('connection reset') ||
    lower.includes('temporary failure') ||
    lower.includes('http error 5')
  ) {
    const cleanLine = stderr
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.startsWith('ERROR:'))
      .pop();
    return {
      isDrm: false,
      isTransient: true,
      message: cleanLine
        ? cleanLine.replace(/^ERROR:\s*/, '')
        : 'Temporary network or rate-limit error while analyzing this URL. Please retry.',
    };
  }
  if (
    lower.includes('private video') ||
    lower.includes('members-only') ||
    lower.includes('login required') ||
    lower.includes('sign in to confirm your age') ||
    lower.includes('this video is private') ||
    lower.includes('requires authentication')
  ) {
    return {
      isDrm: false,
      isTransient: false,
      message: 'This media requires authentication or is private. NovaFetch only downloads publicly accessible or authorized media.',
    };
  }
  if (lower.includes('unsupported url')) {
    return {
      isDrm: false,
      isTransient: false,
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
    isTransient: false,
    message: cleanLine ? cleanLine.replace(/^ERROR:\s*/, '') : stderr.trim().slice(0, 300) || 'Failed to analyze media URL',
  };
}

export async function analyzeWithYtDlp(
  rawUrl: string,
  options: ResolveSourceOptions,
  flatPlaylist = false,
): Promise<AnalyzedSource> {
  const url = await resolveFacebookShareRedirectIfNeeded(rawUrl);
  const args: string[] = [
    '--dump-single-json',
    '--no-warnings',
    '--no-color',
    '--skip-download',
  ];
  // Only pass Deno JS challenge runtime on YouTube where EJS n-sig solving is required; saves startup latency on Facebook/TikTok/Vimeo/etc.
  if (isYouTubeUrl(url)) {
    args.push('--js-runtimes', `deno:${options.enginePaths.deno}`);
  }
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
      const isYtPlaylist = /youtube/i.test(site) || /youtube\.com|youtu\.be/i.test(url);
      const playlistItems: PlaylistItemSummary[] = (info.entries as Array<Record<string, unknown>>)
        .filter(Boolean)
        .map((entry, idx) => {
          const rawEntryUrl = String(entry.webpage_url ?? entry.url ?? '');
          let resolvedItemUrl = url;
          if (/^https?:\/\//i.test(rawEntryUrl)) {
            resolvedItemUrl = rawEntryUrl;
          } else if (isYtPlaylist && typeof entry.id === 'string' && entry.id.trim()) {
            resolvedItemUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(entry.id.trim())}`;
          } else if (rawEntryUrl) {
            try {
              resolvedItemUrl = new URL(rawEntryUrl, url).toString();
            } catch {
              resolvedItemUrl = url;
            }
          }
          return {
            index: idx + 1,
            id: String(entry.id ?? idx + 1),
            title: String(entry.title ?? `Item ${idx + 1}`),
            url: resolvedItemUrl,
            durationSec: typeof entry.duration === 'number' ? entry.duration : undefined,
            thumbnail: typeof entry.thumbnail === 'string' ? entry.thumbnail : undefined,
          };
        });

      return {
        url,
        normalizedUrl: url,
        sourceKind: 'media_website',
        engine: 'yt-dlp',
        title,
        filename: sanitizeTitleForFilename(title, 'mp4'),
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
    const durationSec = typeof info.duration === 'number' && info.duration > 0 ? info.duration : undefined;
    const AUDIO_ONLY_EXTS = new Set(['mp3', 'm4a', 'wav', 'ogg', 'opus', 'aac', 'flac', 'aiff', 'weba']);
    const formats: MediaFormatOption[] = rawFormats
      .filter((f) => typeof f.format_id === 'string')
      .map((f) => {
        const rawVcodec = typeof f.vcodec === 'string' ? f.vcodec : null;
        const rawAcodec = typeof f.acodec === 'string' ? f.acodec : null;
        const extLower = String(f.ext ?? info.ext ?? 'mp4').toLowerCase();
        const width = typeof f.width === 'number' ? f.width : undefined;
        const height = typeof f.height === 'number' ? f.height : undefined;
        // Facebook/Instagram/HLS/X often emit vcodec: null (unknown) rather than 'none' — only literal 'none' means absent stream!
        const hasVideo =
          rawVcodec !== null
            ? rawVcodec !== 'none'
            : Boolean(width || height || (!AUDIO_ONLY_EXTS.has(extLower) && rawAcodec === null));
        const hasAudio =
          rawAcodec !== null
            ? rawAcodec !== 'none'
            : Boolean(AUDIO_ONLY_EXTS.has(extLower) || (rawVcodec === null && !AUDIO_ONLY_EXTS.has(extLower)));
        const tbrKbps = typeof f.tbr === 'number' && f.tbr > 0 ? Math.round(f.tbr) : undefined;
        const vbrKbps = typeof f.vbr === 'number' && f.vbr > 0 ? Math.round(f.vbr) : undefined;
        const abrKbps = typeof f.abr === 'number' && f.abr > 0 ? Math.round(f.abr) : undefined;
        const exactBytes = typeof f.filesize === 'number' && f.filesize > 0 ? f.filesize : undefined;
        let approxBytes = typeof f.filesize_approx === 'number' && f.filesize_approx > 0 ? f.filesize_approx : undefined;
        // When DASH platforms (e.g. Facebook) omit exact byte lengths, estimate honestly from bitrate × duration
        if (!exactBytes && !approxBytes && durationSec) {
          const effectiveKbps = tbrKbps ?? (hasVideo ? vbrKbps : abrKbps) ?? vbrKbps ?? abrKbps;
          if (effectiveKbps && effectiveKbps > 0) {
            approxBytes = Math.round(durationSec * effectiveKbps * 125);
          }
        }
        return {
          formatId: String(f.format_id),
          ext: extLower,
          resolution: width && height ? `${width}x${height}` : typeof f.resolution === 'string' ? f.resolution : undefined,
          width,
          height,
          fps: typeof f.fps === 'number' ? f.fps : undefined,
          vcodec: rawVcodec && rawVcodec !== 'none' ? rawVcodec : undefined,
          acodec: rawAcodec && rawAcodec !== 'none' ? rawAcodec : undefined,
          tbrKbps,
          vbrKbps,
          abrKbps,
          filesizeBytes: exactBytes,
          filesizeApproxBytes: approxBytes,
          hasVideo,
          hasAudio,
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
      filename: sanitizeTitleForFilename(title, ext),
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

  const normalizedUrl = canonicalizeFacebookUrl(checked.normalized);
  const inferred = inferSourceKindFromUrl(normalizedUrl);
  const site = extractSiteLabel(normalizedUrl);

  // Magnet, torrent, metalink, FTP -> aria2 directly
  if (inferred === 'magnet' || inferred === 'torrent' || inferred === 'metalink' || inferred === 'ftp') {
    const magnetNameMatch = normalizedUrl.match(/[?&]dn=([^&]+)/i);
    let title = filenameFromUrl(normalizedUrl);
    if (magnetNameMatch?.[1]) {
      try {
        title = decodeURIComponent(magnetNameMatch[1].replace(/\+/g, ' '));
      } catch {
        title = magnetNameMatch[1].replace(/\+/g, ' ');
      }
    }
    return {
      url: rawUrl,
      normalizedUrl,
      sourceKind: inferred,
      engine: 'aria2',
      title,
      filename: sanitizeTitleForFilename(title),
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
  const looksLikeKnownVideoPlatform = isKnownVideoPlatformUrl(normalizedUrl);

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
