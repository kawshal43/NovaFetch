export interface DetectedResource {
  id: string;
  url: string;
  filename: string;
  kind: 'video' | 'audio' | 'file' | 'stream';
  mimeType?: string;
  sizeBytes?: number;
  source: 'dom' | 'network' | 'link';
  referer?: string;
  tabId?: number;
  frameId?: number;
  detectedAt: number;
}

const VIDEO_EXT_RE = /\.(mp4|webm|mov|mkv|m4v|avi)(\?.*)?$/i;
const AUDIO_EXT_RE = /\.(mp3|m4a|wav|ogg|aac|flac|opus|aiff)(\?.*)?$/i;
const STREAM_EXT_RE = /\.(m3u8|mpd)(\?.*)?$/i;
const FILE_EXT_RE = /\.(zip|rar|7z|tar|gz|pdf|iso|exe|msi|docx?|xlsx?|pptx?|apk|torrent)(\?.*)?$/i;

// Avoid treating individual HLS/DASH media segments as standalone downloadable videos
const SEGMENT_URL_RE = /(\/(seg|segment|chunk|frag|part)[_-]?\d+\.(ts|m4s|mp4|aac|cmf[va]))|(\.m4s(\?|$))|(init[-_]?\d*\.mp4(\?|$))|([?&](sq|range|segment|chunk)=)/i;

export function isYouTubeHost(urlOrHost: string): boolean {
  try {
    const host = urlOrHost.includes('://')
      ? new URL(urlOrHost).hostname.toLowerCase()
      : urlOrHost.toLowerCase();
    const clean = host.replace(/^www\./, '');
    return (
      clean === 'youtube.com' ||
      clean === 'm.youtube.com' ||
      clean === 'music.youtube.com' ||
      clean === 'youtu.be' ||
      clean === 'youtube-nocookie.com'
    );
  } catch {
    return false;
  }
}

export function isSiteExcluded(hostname: string, excludedPatterns: readonly string[]): boolean {
  const host = hostname.trim().toLowerCase().replace(/^www\./, '');
  if (!host) return false;
  return excludedPatterns.some((pat) => {
    const p = pat.trim().toLowerCase().replace(/^www\./, '');
    return p.length > 0 && (host === p || host.endsWith(`.${p}`));
  });
}

export function extractFilenameFromUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const seg = parsed.pathname.split('/').filter(Boolean).pop();
    if (seg) return decodeURIComponent(seg).slice(0, 120);
    return parsed.hostname;
  } catch {
    return 'media-resource';
  }
}

export function classifyMediaUrl(
  rawUrl: string,
  mimeType?: string,
  storeCompliant = true,
): { eligible: boolean; kind?: DetectedResource['kind'] } {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return { eligible: false };

  // Never treat blob:, data:, chrome:, or javascript: URLs as remotely downloadable files
  if (!/^https?:\/\//i.test(trimmed)) {
    return { eligible: false };
  }

  if (storeCompliant && isYouTubeHost(trimmed)) {
    return { eligible: false };
  }

  // Skip streaming segment chunks
  if (SEGMENT_URL_RE.test(trimmed)) {
    return { eligible: false };
  }

  const mime = (mimeType || '').split(';')[0]?.trim().toLowerCase() || '';

  if (STREAM_EXT_RE.test(trimmed) || mime === 'application/vnd.apple.mpegurl' || mime === 'application/x-mpegurl' || mime === 'application/dash+xml') {
    return { eligible: true, kind: 'stream' };
  }
  if (VIDEO_EXT_RE.test(trimmed) || (mime.startsWith('video/') && mime !== 'video/mp2t')) {
    return { eligible: true, kind: 'video' };
  }
  if (AUDIO_EXT_RE.test(trimmed) || mime.startsWith('audio/')) {
    return { eligible: true, kind: 'audio' };
  }
  if (FILE_EXT_RE.test(trimmed)) {
    return { eligible: true, kind: 'file' };
  }

  return { eligible: false };
}

export function deduplicateResources(list: DetectedResource[]): DetectedResource[] {
  const map = new Map<string, DetectedResource>();
  for (const item of list) {
    const existing = map.get(item.url);
    if (!existing) {
      map.set(item.url, item);
    } else if (!existing.sizeBytes && item.sizeBytes) {
      map.set(item.url, { ...existing, sizeBytes: item.sizeBytes, mimeType: existing.mimeType || item.mimeType });
    }
  }
  return Array.from(map.values()).sort((a, b) => b.detectedAt - a.detectedAt);
}

export function formatBytesShort(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return 'Size unknown';
  const units = ['B', 'KB', 'MB', 'GB'];
  let val = bytes;
  let i = 0;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i++;
  }
  return `${val >= 100 || i === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[i]}`;
}
