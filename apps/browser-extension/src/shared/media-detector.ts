export interface DetectedResource {
  id: string;
  url: string;
  filename: string;
  kind: 'video' | 'audio' | 'file' | 'stream';
  mimeType?: string;
  sizeBytes?: number;
  source: 'dom' | 'network' | 'link' | 'page' | 'resource';
  referer?: string;
  tabId?: number;
  frameId?: number;
  detectedAt: number;
}

const VIDEO_EXT_RE = /\.(mp4|webm|mov|mkv|m4v|avi|flv|ogv)$/i;
const AUDIO_EXT_RE = /\.(mp3|m4a|wav|ogg|aac|flac|opus|aiff)$/i;
const STREAM_EXT_RE = /\.(m3u8|mpd)$/i;
const FILE_EXT_RE = /\.(zip|rar|7z|tar|gz|pdf|iso|exe|msi|docx?|xlsx?|pptx?|apk|torrent)$/i;

// Avoid treating individual HLS/DASH/MSE media segments, ad clips, or UI sound effects as standalone downloadable media
const SEGMENT_URL_RE =
  /(\/(seg|segment|chunk|frag|part)([_-]?\d+)?\.(ts|m4s|mp4|aac|cmf[va])(\?|$))|(\.(m4s|cmf[va])(\?|$))|(init[-_]?\d*\.mp4(\?|$))|(\.ts(\?|$))|(googlevideo\.com\/videoplayback)|([?&](sq|range|segment|chunk|bytestart|byteend)=)/i;

const NON_MEDIA_EXT_RE = /\.(jpe?g|png|gif|webp|svg|ico|bmp|avif|css|mjs|cjs|js|json|xml|html?|php|asp|aspx|woff2?|ttf|eot)(\?|$)/i;

const WIKI_HTML_PAGE_RE = /\/wiki\/(File|Special|TimedText|Category|Help|Template|Talk):/i;

const NOISE_MEDIA_URL_RE =
  /(redirector\.gvt1\.com\/videoplayback|\/source\/dclk_video_ads\/|doubleclick\.net|googlesyndication\.com|tiktok_web_login_static|youtube\.com\/s\/search\/audio\/|\/index-f\d+-[va]\d+\.m3u8(\?|$)|\/(recording|abort|beep|click|notify|chime|hover|swoosh|shutter|ding)\.(mp3|wav|ogg)(\?|$))/i;

const GENERIC_CDN_STEM_RE =
  /^(large|medium|small|tiny|hd|sd|uhd|fhd|preview|video|audio|stream|media|file|clip|movie|source|master|manifest|playlist|index|playback\d*|default|output|download|\d{3,4}p)$/i;

const GENERIC_PAGE_TITLE_RE =
  /^(youtube|vimeo|tiktok(\s*-\s*make your day)?|dailymotion|twitch|instagram|facebook(\s+video)?|x|twitter|reddit|soundcloud|ted|magnific|freepik|video|audio)$/i;

const SOUNDCLOUD_RESERVED_PATHS = new Set([
  'discover',
  'stream',
  'feed',
  'you',
  'search',
  'charts',
  'upload',
  'settings',
  'people',
  'pages',
  'terms-of-use',
  'imprint',
  'jobs',
  'signin',
  'signup',
  'pro',
  'go',
  'mobile',
  'stations',
  'popular',
]);

const SOUNDCLOUD_PROFILE_TABS = new Set([
  'tracks',
  'popular-tracks',
  'albums',
  'sets',
  'reposts',
  'likes',
  'followers',
  'following',
  'comments',
  'recommended',
]);

const FACEBOOK_NON_VIDEO_WATCH_PATHS = new Set([
  'shows',
  'explore',
  'saved',
  'latest',
  'live',
  'feed',
  'search',
  'following',
  'reels',
]);

export function hostMatchesDomain(hostname: string, domain: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/\.$/, '');
  const d = domain.trim().toLowerCase().replace(/\.$/, '');
  return h === d || h.endsWith(`.${d}`);
}

export function isSocialFeedHost(urlOrHost: string): boolean {
  try {
    const host = urlOrHost.includes('://')
      ? new URL(urlOrHost).hostname.toLowerCase()
      : urlOrHost.toLowerCase();
    return (
      hostMatchesDomain(host, 'facebook.com') ||
      hostMatchesDomain(host, 'instagram.com') ||
      hostMatchesDomain(host, 'tiktok.com') ||
      hostMatchesDomain(host, 'x.com') ||
      hostMatchesDomain(host, 'twitter.com') ||
      hostMatchesDomain(host, 'reddit.com') ||
      hostMatchesDomain(host, 'youtube.com') ||
      hostMatchesDomain(host, 'threads.net') ||
      hostMatchesDomain(host, 'threads.com')
    );
  } catch {
    return false;
  }
}

export function extractYouTubeVideoId(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    if (hostMatchesDomain(host, 'youtu.be')) {
      const id = parsed.pathname.split('/').filter(Boolean)[0];
      return id && /^[a-zA-Z0-9_-]{6,}$/.test(id) ? id : null;
    }
    if (hostMatchesDomain(host, 'youtube.com') || hostMatchesDomain(host, 'youtube-nocookie.com')) {
      if (parsed.pathname === '/watch') {
        return parsed.searchParams.get('v');
      }
      const m = parsed.pathname.match(/^\/(shorts|live|embed)\/([a-zA-Z0-9_-]{6,})/i);
      return m?.[2] ?? null;
    }
  } catch {}
  return null;
}

export function isYouTubeHost(urlOrHost: string): boolean {
  try {
    const host = urlOrHost.includes('://')
      ? new URL(urlOrHost).hostname.toLowerCase()
      : urlOrHost.toLowerCase();
    return (
      hostMatchesDomain(host, 'youtube.com') ||
      hostMatchesDomain(host, 'youtu.be') ||
      hostMatchesDomain(host, 'youtube-nocookie.com')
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

export function sanitizePageTitleFilename(title: string | undefined, ext = 'mp4'): string {
  const withoutControls = Array.from(title || '')
    .filter((ch) => ch.charCodeAt(0) >= 32)
    .join('');
  let cleaned = withoutControls
    .replace(/^\(\d+\+?\)\s*/, '')
    .replace(/^Stream\s+/i, '')
    .replace(/\s*\|\s*Listen online for free on SoundCloud\s*$/i, '')
    .replace(/\s*-\s*video Dailymotion\s*$/i, '');

  // Strip trailing site / stock-video boilerplate (up to 2 passes for chained suffixes like "| Free Stock Video - Pixabay")
  for (let i = 0; i < 2; i++) {
    cleaned = cleaned.replace(
      /\s*[-|•·]\s*(Free Stock Video(?: Footage)?|TED Talk|YouTube|Vimeo|TikTok|Dailymotion|Twitch|Instagram|Facebook|Reddit|X|Twitter|Magnific|Freepik|Pexels|Pixabay|SoundCloud|Internet Archive|TED)\s*$/i,
      '',
    );
  }

  cleaned = cleaned
    .replace(/[<>:"/\\|?*]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/, '')
    .trim()
    .slice(0, 100)
    .replace(/[. ]+$/, '');

  const stem = cleaned || 'video';
  return stem.toLowerCase().endsWith(`.${ext}`) ? stem : `${stem}.${ext}`;
}

export function normalizeVideoPageUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    if (
      (hostMatchesDomain(host, 'youtube.com') || hostMatchesDomain(host, 'youtube-nocookie.com')) &&
      parsed.pathname === '/watch' &&
      parsed.searchParams.get('v')
    ) {
      // Strip YouTube auto-generated Mix/Radio & search tracking parameters so downloading grabs the single video cleanly
      const list = parsed.searchParams.get('list') || '';
      if (list.startsWith('RD') || parsed.searchParams.has('start_radio')) {
        parsed.searchParams.delete('list');
        parsed.searchParams.delete('start_radio');
        parsed.searchParams.delete('index');
      }
      parsed.searchParams.delete('pp');
      return parsed.toString();
    }
    if (hostMatchesDomain(host, 'facebook.com')) {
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
      // Canonicalize Facebook desktop/mobile URL variants that yt-dlp's [facebook] extractor rejects as Unsupported URL:
      // /reels/<id>/, /<user>/reel/<id>/, /<user>/reels/<id>/ -> https://www.facebook.com/reel/<id>/
      const reelMatch = p.match(/^\/(?:[^/]+\/)?reels?\/(\d{5,})(?:\/|$)/i);
      if (reelMatch?.[1]) {
        return `https://www.facebook.com/reel/${reelMatch[1]}/`;
      }
      // /watch/<id>/ or /videos/<id>/ (root without username) -> https://www.facebook.com/watch/?v=<id>
      const watchPathId = p.match(/^\/(?:watch|videos)\/(\d{5,})(?:\/|$)/i);
      if (watchPathId?.[1]) {
        return `https://www.facebook.com/watch/?v=${watchPathId[1]}`;
      }
      // /watch/?v=<id>, /watch/live/?v=<id>, /video.php?v=<id> -> https://www.facebook.com/watch/?v=<id>
      const vParam = parsed.searchParams.get('v');
      if (
        vParam &&
        /^\d{5,}$/.test(vParam) &&
        /^\/(?:watch(?:\/live)?\/?|video\.php)$/i.test(p)
      ) {
        return `https://www.facebook.com/watch/?v=${vParam}`;
      }
      // Normalize web.facebook.com / m.facebook.com / mbasic.facebook.com -> www.facebook.com for share links & posts
      if (host !== 'www.facebook.com') {
        parsed.hostname = 'www.facebook.com';
      }
      return parsed.toString();
    }
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

export function detectKnownVideoPage(
  pageUrl: string,
  pageTitle?: string,
  storeCompliant = false,
): DetectedResource | null {
  if (!pageUrl || !/^https?:\/\//i.test(pageUrl)) return null;
  if (storeCompliant && isYouTubeHost(pageUrl)) return null;

  try {
    const parsed = new URL(pageUrl);
    const host = parsed.hostname.toLowerCase();
    const p = parsed.pathname;

    const isYouTubeVideo =
      ((hostMatchesDomain(host, 'youtube.com') || hostMatchesDomain(host, 'youtube-nocookie.com')) &&
        ((p === '/watch' && parsed.searchParams.has('v')) ||
          /^\/(shorts|live|embed)\/[^/]+/i.test(p))) ||
      (hostMatchesDomain(host, 'youtu.be') && p.length > 1);

    // Cross-origin Dailymotion iframe player -> canonical video page URL
    if (host === 'geo.dailymotion.com' && parsed.searchParams.get('video')) {
      const dmId = parsed.searchParams.get('video')!;
      const canonical = `https://www.dailymotion.com/video/${encodeURIComponent(dmId)}`;
      return {
        id: `page-${canonical}`,
        url: canonical,
        filename: sanitizePageTitleFilename(pageTitle || `Dailymotion ${dmId}`, 'mp4'),
        kind: 'video',
        mimeType: 'video/mp4',
        source: 'page',
        referer: pageUrl,
        detectedAt: Date.now(),
      };
    }

    const fbWatchMatch = p.match(/^\/watch\/(\d{5,})(?:\/|$)/i);
    const isFbWatchId = Boolean(
      fbWatchMatch?.[1] && !FACEBOOK_NON_VIDEO_WATCH_PATHS.has(fbWatchMatch[1].toLowerCase()),
    );
    const fbVParam = parsed.searchParams.get('v');
    const hasNumericV = Boolean(fbVParam && /^\d{5,}$/.test(fbVParam));
    const isFacebookVideo =
      (hostMatchesDomain(host, 'facebook.com') &&
        (((p === '/watch' || p === '/watch/' || p === '/watch/live' || p === '/watch/live/') && hasNumericV) ||
          (p === '/video.php' && hasNumericV) ||
          isFbWatchId ||
          /^\/(?:[^/]+\/)?reels?\/\d{5,}(?:\/|$)/i.test(p) ||
          /^\/share\/[rv]\/[^/]+/i.test(p) ||
          /\/videos\/(?:[^/]+\/)?\d{5,}(?:\/|$)/i.test(p))) ||
      (hostMatchesDomain(host, 'fb.watch') && p.length > 1);

    const isOtherVideoPage =
      (host === 'player.vimeo.com' && /^\/video\/\d+/i.test(p)) ||
      (hostMatchesDomain(host, 'vimeo.com') &&
        host !== 'player.vimeo.com' &&
        /^\/(?:channels\/[^/]+\/|groups\/[^/]+\/videos\/|album\/\d+\/video\/|video\/)?\d+/i.test(p)) ||
      (hostMatchesDomain(host, 'tiktok.com') &&
        (/\/video\/\d+/i.test(p) ||
          /^\/t\/[^/]+/i.test(p) ||
          ((host === 'vm.tiktok.com' || host === 'vt.tiktok.com') && p.length > 1))) ||
      (hostMatchesDomain(host, 'instagram.com') &&
        (/^\/(reel|reels|p|tv)\/[^/]+/i.test(p) || /^\/[^/]+\/(reel|reels|p|tv)\/[^/]+/i.test(p))) ||
      isFacebookVideo ||
      ((hostMatchesDomain(host, 'x.com') || hostMatchesDomain(host, 'twitter.com')) && /\/status\/\d+/i.test(p)) ||
      (host === 'clips.twitch.tv' && p.length > 1) ||
      (hostMatchesDomain(host, 'twitch.tv') && (/^\/videos\/\d+/i.test(p) || /\/clip\/[^/]+/i.test(p))) ||
      (hostMatchesDomain(host, 'dailymotion.com') && /^\/video\/[^/]+/i.test(p)) ||
      (host === 'dai.ly' && p.length > 1) ||
      (hostMatchesDomain(host, 'bilibili.com') && /^\/video\/[^/]+/i.test(p)) ||
      (hostMatchesDomain(host, 'reddit.com') && (/\/comments\/[^/]+/i.test(p) || /^\/r\/[^/]+\/s\/[^/]+/i.test(p))) ||
      (hostMatchesDomain(host, 'ted.com') && /^\/talks\/[^/]+/i.test(p)) ||
      (hostMatchesDomain(host, 'rumble.com') && /^\/v[a-z0-9]+/i.test(p)) ||
      (hostMatchesDomain(host, 'streamable.com') && /^\/[a-z0-9]{4,}$/i.test(p)) ||
      (hostMatchesDomain(host, 'loom.com') && /^\/share\/[^/]+/i.test(p));

    if (isYouTubeVideo || isOtherVideoPage) {
      const cleanUrl = normalizeVideoPageUrl(pageUrl);
      return {
        id: `page-${cleanUrl}`,
        url: cleanUrl,
        filename: sanitizePageTitleFilename(pageTitle, 'mp4'),
        kind: 'video',
        mimeType: 'video/mp4',
        source: 'page',
        referer: pageUrl,
        detectedAt: Date.now(),
      };
    }

    if (hostMatchesDomain(host, 'soundcloud.com')) {
      const segs = p.split('/').filter(Boolean);
      if (
        segs.length >= 2 &&
        !SOUNDCLOUD_RESERVED_PATHS.has(segs[0]!.toLowerCase()) &&
        !(segs.length === 2 && SOUNDCLOUD_PROFILE_TABS.has(segs[1]!.toLowerCase()))
      ) {
        return {
          id: `page-${pageUrl}`,
          url: pageUrl,
          filename: sanitizePageTitleFilename(pageTitle, 'm4a'),
          kind: 'audio',
          mimeType: 'audio/mp4',
          source: 'page',
          referer: pageUrl,
          detectedAt: Date.now(),
        };
      }
    }
  } catch {
    return null;
  }

  return null;
}

export function parseContentDispositionFilename(header: string | undefined): string | null {
  if (!header) return null;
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

function isUsableFallbackTitle(title: string | undefined): boolean {
  if (!title) return false;
  const trimmed = title.trim();
  if (trimmed.length < 3) return false;
  return !GENERIC_PAGE_TITLE_RE.test(trimmed);
}

export function extractFilenameFromUrl(rawUrl: string, fallbackTitle?: string, defaultExt?: string): string {
  try {
    const parsed = new URL(rawUrl);
    const seg = parsed.pathname.split('/').filter(Boolean).pop();
    if (seg) {
      // Strip URL-encoded directory prefixes (e.g. Archive.org's Content%2Fbig_buck_bunny_720p_surround.mp4)
      const decodedFull = decodeURIComponent(seg);
      const leaf = (decodedFull.split(/[/\\]/).filter(Boolean).pop() || decodedFull).slice(0, 120);
      const extMatch = leaf.match(/^(.+)\.([a-z0-9]{2,5})$/i);
      if (extMatch) {
        const stem = extMatch[1]!;
        const ext = extMatch[2]!.toLowerCase();
        // Replace generic CDN filenames (large.mp4, preview.mp4, manifest.m3u8, etc.) with the page title
        if (GENERIC_CDN_STEM_RE.test(stem) && isUsableFallbackTitle(fallbackTitle)) {
          return sanitizePageTitleFilename(fallbackTitle, ext);
        }
        return leaf;
      }
      if (isUsableFallbackTitle(fallbackTitle) && defaultExt) {
        return sanitizePageTitleFilename(fallbackTitle, defaultExt);
      }
      return defaultExt ? `${leaf}.${defaultExt}` : leaf;
    }
    if (isUsableFallbackTitle(fallbackTitle) && defaultExt) {
      return sanitizePageTitleFilename(fallbackTitle, defaultExt);
    }
    return parsed.hostname;
  } catch {
    return isUsableFallbackTitle(fallbackTitle) && defaultExt
      ? sanitizePageTitleFilename(fallbackTitle, defaultExt)
      : 'media-resource';
  }
}

export interface ClassifyMediaOptions {
  defaultKind?: DetectedResource['kind'];
  contentDisposition?: string;
}

export function classifyMediaUrl(
  rawUrl: string,
  mimeType?: string,
  storeCompliant = true,
  options?: ClassifyMediaOptions,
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

  // Skip streaming segment chunks, ad clips, and UI sound effects
  if (SEGMENT_URL_RE.test(trimmed) || NOISE_MEDIA_URL_RE.test(trimmed)) {
    return { eligible: false };
  }

  let pathname: string;
  try {
    pathname = new URL(trimmed).pathname;
  } catch {
    return { eligible: false };
  }

  // Never treat MediaWiki HTML description pages (e.g. /wiki/File:Video.ogv) as raw media downloads unless forced
  if (WIKI_HTML_PAGE_RE.test(pathname) && !options?.defaultKind) {
    return { eligible: false };
  }

  const mime = (mimeType || '').split(';')[0]?.trim().toLowerCase() || '';
  const dispName = parseContentDispositionFilename(options?.contentDisposition) ?? '';

  if (
    STREAM_EXT_RE.test(pathname) ||
    STREAM_EXT_RE.test(dispName) ||
    mime === 'application/vnd.apple.mpegurl' ||
    mime === 'application/x-mpegurl' ||
    mime === 'application/dash+xml'
  ) {
    return { eligible: true, kind: 'stream' };
  }
  if (
    VIDEO_EXT_RE.test(pathname) ||
    VIDEO_EXT_RE.test(dispName) ||
    (mime.startsWith('video/') && mime !== 'video/mp2t')
  ) {
    return { eligible: true, kind: 'video' };
  }
  if (AUDIO_EXT_RE.test(pathname) || AUDIO_EXT_RE.test(dispName) || mime.startsWith('audio/')) {
    return { eligible: true, kind: 'audio' };
  }
  if (FILE_EXT_RE.test(pathname) || FILE_EXT_RE.test(dispName)) {
    return { eligible: true, kind: 'file' };
  }

  // If URL came directly from an HTML5 <video> or <audio> tag (e.g. CDN video URL without .mp4 extension)
  if (options?.defaultKind === 'video' || options?.defaultKind === 'audio') {
    // Reject obvious image/poster/html/script/style URLs and MIME types
    if (NON_MEDIA_EXT_RE.test(pathname)) {
      return { eligible: false };
    }
    if (
      mime &&
      (mime.startsWith('image/') ||
        mime.startsWith('text/') ||
        mime === 'application/json' ||
        mime === 'application/xhtml+xml' ||
        mime === 'application/x-shockwave-flash')
    ) {
      return { eligible: false };
    }
    return { eligible: true, kind: options.defaultKind };
  }

  return { eligible: false };
}

function resourceRank(r: DetectedResource): number {
  if (r.source === 'page') return 4;
  if (r.kind === 'stream') return 3;
  if (r.source === 'dom' || r.source === 'network') return 2;
  return 1;
}

export function deduplicateResources(list: DetectedResource[]): DetectedResource[] {
  // Collect YouTube video IDs already represented by a canonical 'page' resource so duplicate /embed/ links are dropped
  const pageYouTubeIds = new Set<string>();
  for (const item of list) {
    if (item.source === 'page') {
      const ytId = extractYouTubeVideoId(item.url);
      if (ytId) pageYouTubeIds.add(ytId);
    }
  }

  const map = new Map<string, DetectedResource>();
  for (const item of list) {
    if (item.source !== 'page') {
      const ytId = extractYouTubeVideoId(item.url);
      if (ytId && pageYouTubeIds.has(ytId) && /\/embed\//i.test(item.url)) {
        continue;
      }
    }
    const existing = map.get(item.url);
    if (!existing) {
      map.set(item.url, item);
    } else {
      const merged: DetectedResource = {
        ...existing,
        sizeBytes: existing.sizeBytes || item.sizeBytes,
        mimeType: existing.mimeType || item.mimeType,
        filename:
          existing.filename === 'media-resource' || existing.source === 'network'
            ? item.filename || existing.filename
            : existing.filename,
        detectedAt: Math.max(existing.detectedAt, item.detectedAt),
      };
      map.set(item.url, merged);
    }
  }
  return Array.from(map.values()).sort(
    (a, b) => resourceRank(b) - resourceRank(a) || (b.sizeBytes ?? 0) - (a.sizeBytes ?? 0) || b.detectedAt - a.detectedAt,
  );
}

export function formatBytesShort(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return 'Auto MP4';
  const units = ['B', 'KB', 'MB', 'GB'];
  let val = bytes;
  let i = 0;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i++;
  }
  return `${val >= 100 || i === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[i]}`;
}
