export type FileCategory =
  | 'videos'
  | 'audio'
  | 'documents'
  | 'images'
  | 'archives'
  | 'applications'
  | 'torrents'
  | 'other';

const RESERVED_WINDOWS_NAMES = new Set([
  'CON', 'PRN', 'AUX', 'NUL',
  'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
  'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9',
]);

// eslint-disable-next-line no-control-regex
const INVALID_WIN_CHARS = /[<>:"/\\|?*\x00-\x1f]/g;
// Strip Unicode BiDi override/isolate control chars to prevent RLO filename spoofing (e.g. "photo\u202Egpj.exe")
const BIDI_CONTROL_CHARS = /[\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C]/g;

/**
 * Sanitizes an untrusted media title into a safe filename without truncating on slashes (e.g. "AC/DC - Song").
 */
export function sanitizeTitleForFilename(rawTitle: string, ext?: string, fallback = 'download', maxLength = 140): string {
  const flat = (rawTitle || '').replace(/[/\\]+/g, ' - ').trim();
  const cleanExt = ext ? ext.replace(/^\.+/, '').trim() : '';
  const candidate = cleanExt && !flat.toLowerCase().endsWith(`.${cleanExt.toLowerCase()}`) ? `${flat}.${cleanExt}` : flat;
  return sanitizeFilename(candidate, fallback, maxLength);
}

/**
 * Sanitizes an untrusted filename for safe storage on Windows NTFS/exFAT/FAT32.
 * Preserves Unicode and Sinhala characters (NFC normalized), removes path separators,
 * guards Windows reserved device names (including multi-dot names like CON.tar.gz),
 * strips BiDi override chars and trailing dots/spaces, and clamps length.
 */
export function sanitizeFilename(rawName: string, fallback = 'download', maxLength = 140): string {
  const normalized = (rawName || '').normalize('NFC').replace(BIDI_CONTROL_CHARS, '').trim();
  // Take only basename if an attacker supplied path segments
  const baseOnly = normalized.split(/[/\\]/).filter(Boolean).pop() ?? '';

  let cleaned = baseOnly
    .replace(INVALID_WIN_CHARS, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+/, '')
    .replace(/[.\s]+$/, '');

  if (!cleaned) {
    cleaned = fallback;
  }

  // Split extension carefully
  const lastDot = cleaned.lastIndexOf('.');
  let stem = lastDot > 0 ? cleaned.slice(0, lastDot) : cleaned;
  let ext = lastDot > 0 ? cleaned.slice(lastDot) : '';

  // Reject bogus overly long extensions (e.g. dots in title without real extension)
  if (ext.length > 16 || /[^a-zA-Z0-9._-]/.test(ext)) {
    stem = cleaned;
    ext = '';
  }

  stem = stem.replace(/[.\s]+$/, '');
  if (!stem) stem = fallback;

  // Guard Windows reserved device names including multi-dot names (e.g., CON, NUL.mp4, CON.tar.gz, com1)
  const firstSegment = (stem.split('.')[0] ?? stem).trim().toUpperCase();
  if (RESERVED_WINDOWS_NAMES.has(stem.toUpperCase()) || RESERVED_WINDOWS_NAMES.has(firstSegment)) {
    stem = `_${stem}`;
  }

  // Clamp codepoint-safely so we never split surrogate pairs or exceed maxLength
  const maxStemLen = Math.max(1, maxLength - ext.length);
  if (stem.length > maxStemLen) {
    const chars = Array.from(stem);
    let out = '';
    for (const ch of chars) {
      if (out.length + ch.length > maxStemLen) break;
      out += ch;
    }
    stem = out.replace(/[.\s]+$/, '') || fallback.slice(0, maxStemLen);
  }

  return `${stem}${ext}`;
}

/**
 * Clamps filename further if full path would approach Windows MAX_PATH (260).
 */
export function clampFilenameForDirectory(dirPath: string, filename: string, maxFullPath = 240): string {
  const safeName = sanitizeFilename(filename);
  const sepLen = dirPath.endsWith('\\') || dirPath.endsWith('/') ? 0 : 1;
  const available = maxFullPath - dirPath.length - sepLen;
  if (available >= safeName.length) return safeName;
  const targetLen = Math.max(8, available);
  return sanitizeFilename(safeName, 'dl', targetLen);
}

/**
 * Generates collision-safe filenames like "video (1).mp4" using a caller-supplied existence check.
 */
export function resolveCollisionFilename(
  filename: string,
  exists: (candidate: string) => boolean,
  maxAttempts = 9999,
): string {
  const safe = sanitizeFilename(filename);
  if (!exists(safe)) return safe;

  const dot = safe.lastIndexOf('.');
  const hasExt = dot > 0 && safe.length - dot <= 16;
  const stem = hasExt ? safe.slice(0, dot) : safe;
  const ext = hasExt ? safe.slice(dot) : '';

  for (let i = 1; i <= maxAttempts; i++) {
    const candidate = sanitizeFilename(`${stem} (${i})${ext}`);
    if (!exists(candidate)) return candidate;
  }
  return sanitizeFilename(`${stem}-${Date.now()}${ext}`);
}

export interface FilenameTemplateVars {
  title?: string;
  resolution?: string;
  fps?: string | number;
  ext?: string;
  index?: string | number;
  site?: string;
  date?: string;
  codec?: string;
  uploader?: string;
}

/**
 * Renders safe filenames from templates like "{title} [{resolution}].{ext}".
 */
export function renderFilenameTemplate(template: string, vars: FilenameTemplateVars): string {
  const nowDate = vars.date ?? new Date().toISOString().slice(0, 10);
  const map: Record<string, string> = {
    title: (vars.title ?? 'download').replace(/[/\\]+/g, ' - '),
    resolution: vars.resolution ?? '',
    fps: vars.fps !== undefined ? `${vars.fps}fps` : '',
    ext: (vars.ext ?? '').replace(/^\./, ''),
    index: vars.index !== undefined ? String(vars.index).padStart(2, '0') : '',
    site: vars.site ?? '',
    date: nowDate,
    codec: vars.codec ?? '',
    uploader: (vars.uploader ?? '').replace(/[/\\]+/g, ' - '),
  };

  let rendered = template.replace(/\{([a-zA-Z0-9_]+)\}/g, (_match, key: string) => map[key] ?? '');
  // Clean empty brackets left by omitted optional vars like "[]" or "()"
  rendered = rendered
    .replace(/\[\s*\]/g, '')
    .replace(/\(\s*\)/g, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+\./g, '.')
    .replace(/\.+$/, '')
    .trim();

  return sanitizeFilename(rendered || vars.title || 'download');
}

const CATEGORY_EXTENSIONS: Record<Exclude<FileCategory, 'other'>, readonly string[]> = {
  videos: ['.mp4', '.mkv', '.mov', '.webm', '.avi', '.m4v', '.mxf', '.ts', '.flv', '.wmv', '.3gp', '.ogv', '.mpg', '.mpeg'],
  audio: ['.mp3', '.wav', '.aac', '.m4a', '.flac', '.ogg', '.opus', '.aiff', '.aif', '.wma', '.alac', '.mid'],
  documents: ['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.txt', '.md', '.csv', '.rtf', '.odt', '.epub'],
  images: ['.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg', '.bmp', '.tiff', '.tif', '.ico', '.avif', '.heic', '.psd'],
  archives: ['.zip', '.rar', '.7z', '.tar', '.gz', '.bz2', '.xz', '.zst', '.tgz', '.cab', '.iso'],
  applications: ['.exe', '.msi', '.msix', '.appx', '.dmg', '.pkg', '.deb', '.rpm', '.apk', '.jar'],
  torrents: ['.torrent'],
};

export function classifyFileCategory(filename?: string | null, mimeType?: string | null, sourceUrl?: string | null): FileCategory {
  if (sourceUrl && sourceUrl.toLowerCase().startsWith('magnet:')) {
    return 'torrents';
  }
  const lowerName = (filename ?? '').toLowerCase();
  const dot = lowerName.lastIndexOf('.');
  const ext = dot >= 0 ? lowerName.slice(dot) : '';

  if (ext) {
    for (const [cat, exts] of Object.entries(CATEGORY_EXTENSIONS) as [Exclude<FileCategory, 'other'>, readonly string[]][]) {
      if (exts.includes(ext)) return cat;
    }
  }

  const mime = (mimeType ?? '').toLowerCase();
  if (mime.startsWith('video/')) return 'videos';
  if (mime.startsWith('audio/')) return 'audio';
  if (mime.startsWith('image/')) return 'images';
  if (mime.includes('bittorrent')) return 'torrents';
  if (mime.includes('pdf') || mime.includes('document') || mime.includes('spreadsheet') || mime.startsWith('text/')) return 'documents';
  if (mime.includes('zip') || mime.includes('compressed') || mime.includes('archive') || mime.includes('tar') || mime.includes('7z')) return 'archives';
  if (mime.includes('msdownload') || mime.includes('x-msi') || mime.includes('executable')) return 'applications';

  return 'other';
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return 'Unknown';
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val >= 100 || idx === 0 ? val.toFixed(0) : val >= 10 ? val.toFixed(1) : val.toFixed(2)} ${units[idx]}`;
}

export function formatSpeed(bytesPerSec: number | null | undefined): string {
  if (!bytesPerSec || !Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '0 B/s';
  return `${formatBytes(bytesPerSec)}/s`;
}

export function formatEta(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return '—';
  const total = Math.ceil(seconds);
  if (total < 60) return `${total}s`;
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  if (mins < 60) return `${mins}m ${secs}s`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return `${hours}h ${remMins}m`;
}
