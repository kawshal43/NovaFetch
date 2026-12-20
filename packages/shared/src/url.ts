import { ALLOWED_URL_SCHEMES } from './branding.js';

export interface ValidatedUrlInfo {
  valid: boolean;
  normalized?: string;
  scheme?: string;
  hostname?: string;
  reason?: string;
}

const SENSITIVE_QUERY_KEYS = new Set([
  'token', 'access_token', 'auth', 'auth_token', 'apikey', 'api_key',
  'key', 'sig', 'signature', 'secret', 'password', 'pass', 'pwd',
  'session', 'sid', 'cookie', 'x-amz-signature', 'x-amz-credential',
  'x-amz-security-token', 'expires',
]);

export function validateDownloadUrl(raw: string): ValidatedUrlInfo {
  const trimmed = (raw || '').trim();
  if (!trimmed) return { valid: false, reason: 'URL is empty' };
  if (trimmed.length > 8192) return { valid: false, reason: 'URL exceeds maximum length (8192 chars)' };
  if (/[\r\n\0]/.test(trimmed)) return { valid: false, reason: 'URL contains illegal control characters' };

  if (trimmed.toLowerCase().startsWith('magnet:?')) {
    if (!/[?&]xt=urn:btih:[a-zA-Z0-9]{32,64}/i.test(trimmed)) {
      return { valid: false, reason: 'Magnet link is missing a valid BitTorrent infohash (xt=urn:btih:...)' };
    }
    return { valid: true, normalized: trimmed, scheme: 'magnet:', hostname: 'magnet' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, reason: 'Malformed URL' };
  }

  const scheme = parsed.protocol.toLowerCase();
  if (!(ALLOWED_URL_SCHEMES as readonly string[]).includes(scheme)) {
    return { valid: false, reason: `Unsupported or blocked URL scheme: ${scheme}` };
  }

  if ((scheme === 'http:' || scheme === 'https:' || scheme === 'ftp:') && !parsed.hostname) {
    return { valid: false, reason: 'URL is missing a hostname' };
  }

  return {
    valid: true,
    normalized: parsed.toString(),
    scheme,
    hostname: parsed.hostname.toLowerCase(),
  };
}

/**
 * Redacts sensitive query parameters and credentials from URLs before writing to exported logs.
 */
export function redactUrlForLogs(rawUrl: string): string {
  if (!rawUrl) return '';
  if (rawUrl.toLowerCase().startsWith('magnet:')) {
    return rawUrl.replace(/(tr=)[^&]+/gi, '$1[REDACTED]');
  }
  try {
    const parsed = new URL(rawUrl);
    if (parsed.username) parsed.username = '[REDACTED]';
    if (parsed.password) parsed.password = '[REDACTED]';
    for (const key of Array.from(parsed.searchParams.keys())) {
      if (SENSITIVE_QUERY_KEYS.has(key.toLowerCase())) {
        parsed.searchParams.set(key, '[REDACTED]');
      }
    }
    return parsed.toString();
  } catch {
    return '[INVALID_URL]';
  }
}

export function extractSiteLabel(rawUrl: string): string {
  const info = validateDownloadUrl(rawUrl);
  if (!info.valid || !info.hostname) return 'unknown';
  return info.hostname.replace(/^www\./, '');
}

export function isYouTubeUrl(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, '');
    return (
      host === 'youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'music.youtube.com' ||
      host === 'youtu.be' ||
      host === 'youtube-nocookie.com'
    );
  } catch {
    return false;
  }
}

export type SourceKind =
  | 'direct_file'
  | 'direct_media'
  | 'media_website'
  | 'hls'
  | 'dash'
  | 'ftp'
  | 'metalink'
  | 'torrent'
  | 'magnet';

const DIRECT_MEDIA_EXTS = /\.(mp4|webm|mov|mkv|m4v|avi|mp3|m4a|wav|ogg|opus|aac|flac|aiff)$/i;
const DIRECT_FILE_EXTS = /\.(zip|rar|7z|tar|gz|bz2|xz|iso|exe|msi|pdf|docx?|xlsx?|pptx?|apk|deb|rpm|dmg|pkg|bin|img|png|jpe?g|gif|webp|svg|txt|csv|json)$/i;
const HLS_EXT = /\.m3u8$/i;
const DASH_EXT = /\.mpd$/i;
const TORRENT_EXT = /\.torrent$/i;
const METALINK_EXT = /\.(metalink|meta4)$/i;

export function inferSourceKindFromUrl(rawUrl: string): SourceKind {
  const trimmed = rawUrl.trim();
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('magnet:')) return 'magnet';
  if (lower.startsWith('ftp://')) return 'ftp';
  // Test against URL pathname only so query params (?thumb=poster.jpg) and #fragments never misclassify URLs
  let pathname: string;
  try {
    pathname = new URL(trimmed).pathname.toLowerCase();
  } catch {
    pathname = lower.split(/[?#]/)[0] ?? lower;
  }
  if (TORRENT_EXT.test(pathname)) return 'torrent';
  if (METALINK_EXT.test(pathname)) return 'metalink';
  if (HLS_EXT.test(pathname)) return 'hls';
  if (DASH_EXT.test(pathname)) return 'dash';
  if (DIRECT_MEDIA_EXTS.test(pathname)) return 'direct_media';
  if (DIRECT_FILE_EXTS.test(pathname)) return 'direct_file';
  return 'media_website';
}
