import {
  classifyMediaUrl,
  detectKnownVideoPage,
  extractFilenameFromUrl,
  extractYouTubeVideoId,
  formatBytesShort,
  hostMatchesDomain,
  isSiteExcluded,
  isSocialFeedHost,
  isYouTubeHost,
  normalizeVideoPageUrl,
  sanitizePageTitleFilename,
  type DetectedResource,
} from '../shared/media-detector.js';

declare const __NOVAFETCH_STORE_COMPLIANT__: boolean;
const STORE_COMPLIANT = typeof __NOVAFETCH_STORE_COMPLIANT__ === 'boolean' ? __NOVAFETCH_STORE_COMPLIANT__ : true;

interface AnalyzedFormat {
  formatId: string;
  ext: string;
  resolution?: string;
  width?: number;
  height?: number;
  fps?: number;
  vcodec?: string;
  acodec?: string;
  tbrKbps?: number;
  abrKbps?: number;
  filesizeBytes?: number;
  filesizeApproxBytes?: number;
  hasVideo: boolean;
  hasAudio: boolean;
}

interface AnalyzedPayload {
  title?: string;
  filename?: string;
  normalizedUrl?: string;
  fileSizeBytes?: number;
  thumbnail?: string;
  formats?: AnalyzedFormat[];
  unsupportedReason?: string;
}

interface QualityOption {
  label: string;
  sublabel: string;
  badge: string;
  formatId?: string;
  audioFormatId?: string;
  audioOnly?: boolean;
  fileSizeBytes?: number;
  filename: string;
}

interface ResolvedMediaTarget {
  url: string;
  filename: string;
  title: string;
  unresolvedReason?: string;
}

interface OverlayEntry {
  mediaEl: HTMLMediaElement;
  hostEl: HTMLElement;
  shadow: ShadowRoot;
  menuEl: HTMLDivElement;
  dlBtn: HTMLButtonElement;
  resizeObserver: ResizeObserver;
  previewHostEl: HTMLElement | null;
  menuOpen: boolean;
  pillHovered: boolean;
  loading: boolean;
  sending: boolean;
  loadedForUrl: string | null;
  lastPlacement: { top: number; left: number; score: number } | null;
  lastTarget: ResolvedMediaTarget | null;
}

function bootstrapContentScript(): void {
  const globalWin = window as unknown as {
    __nfContentInjected?: boolean;
    __nfCollectMedia?: () => DetectedResource[];
    __nfGetSelectedLinks?: () => string[];
  };
  if (globalWin.__nfContentInjected) return;
  globalWin.__nfContentInjected = true;

  // Remove any stale overlays left behind by an earlier extension reload
  document.querySelectorAll('[data-novafetch-overlay="true"]').forEach((el) => el.remove());

  const overlays = new Map<HTMLMediaElement, OverlayEntry>();
  const analysisCache = new Map<string, AnalyzedPayload>();
  const prefetchedUrls = new Set<string>();
  const inFlightAnalyses = new Map<
    string,
    Promise<{ ok?: boolean; data?: AnalyzedPayload; error?: { message?: string } } | undefined>
  >();
  let tornDown = false;
  let siteExcluded = false;
  let hiddenForPage = false;
  let floatingEnabled = true;
  let prefetchEnabled = true;
  let mutationObserver: MutationObserver | null = null;
  let scrollTrackRaf = 0;
  let scrollTrackUntil = 0;
  let scanTimer: ReturnType<typeof setTimeout> | null = null;
  let initialRescanTimer: ReturnType<typeof setTimeout> | null = null;
  let pagePrefetchTimer: ReturnType<typeof setTimeout> | null = null;
  let playPrefetchTimer: ReturnType<typeof setTimeout> | null = null;
  let driftTimer: ReturnType<typeof setInterval> | null = null;
  let perfEntryCursor = 0;
  const stripHash = (href: string): string => {
    const idx = href.indexOf('#');
    return idx >= 0 ? href.slice(0, idx) : href;
  };
  let lastKnownUrlNoHash = stripHash(window.location.href);
  let hoveredMedia: HTMLMediaElement | null = null;
  const cleanupListeners: Array<() => void> = [];

  function isContextValid(): boolean {
    if (tornDown) return false;
    try {
      return Boolean(typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id);
    } catch {
      return false;
    }
  }

  function destroyOverlay(el: HTMLMediaElement): void {
    const entry = overlays.get(el);
    if (!entry) return;
    entry.resizeObserver.disconnect();
    entry.hostEl.remove();
    overlays.delete(el);
  }

  function destroyAllOverlays(): void {
    for (const el of Array.from(overlays.keys())) {
      destroyOverlay(el);
    }
  }

  function teardown(): void {
    if (tornDown) return;
    tornDown = true;
    globalWin.__nfContentInjected = false;
    delete globalWin.__nfCollectMedia;
    delete globalWin.__nfGetSelectedLinks;
    if (scanTimer) {
      clearTimeout(scanTimer);
      scanTimer = null;
    }
    if (initialRescanTimer) {
      clearTimeout(initialRescanTimer);
      initialRescanTimer = null;
    }
    if (pagePrefetchTimer) {
      clearTimeout(pagePrefetchTimer);
      pagePrefetchTimer = null;
    }
    if (playPrefetchTimer) {
      clearTimeout(playPrefetchTimer);
      playPrefetchTimer = null;
    }
    if (driftTimer) {
      clearInterval(driftTimer);
      driftTimer = null;
    }
    if (scrollTrackRaf) {
      cancelAnimationFrame(scrollTrackRaf);
      scrollTrackRaf = 0;
    }
    mutationObserver?.disconnect();
    mutationObserver = null;
    for (const off of cleanupListeners) {
      try {
        off();
      } catch {}
    }
    cleanupListeners.length = 0;
    destroyAllOverlays();
  }

  async function safeSendMessage<T = unknown>(payload: Record<string, unknown>): Promise<T | undefined> {
    if (!isContextValid()) {
      teardown();
      return undefined;
    }
    try {
      return (await chrome.runtime.sendMessage(payload)) as T;
    } catch {
      if (!isContextValid()) teardown();
      return undefined;
    }
  }

  function addTrackedListener(
    target: EventTarget,
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ): void {
    target.addEventListener(type, listener, options);
    cleanupListeners.push(() => target.removeEventListener(type, listener, options));
  }

  function queryAllDeep<T extends Element>(selector: string, root: Document | ShadowRoot | Element = document): T[] {
    const found: T[] = [];
    const seen = new Set<Element>();
    const visit = (node: Document | ShadowRoot | Element, depth: number) => {
      if (depth > 8) return;
      try {
        node.querySelectorAll(selector).forEach((el) => {
          if (!seen.has(el)) {
            seen.add(el);
            found.push(el as T);
          }
        });
        // Fast path: only inspect custom elements (tag names containing '-') or known shadow hosts instead of scanning every DOM node
        const rootEl = node instanceof Document ? node.documentElement : node;
        if (!rootEl) return;
        const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_ELEMENT);
        let cur = walker.nextNode();
        while (cur) {
          const el = cur as Element;
          if (el.shadowRoot && !el.hasAttribute('data-novafetch-overlay')) {
            visit(el.shadowRoot, depth + 1);
          }
          cur = walker.nextNode();
        }
      } catch {}
    };
    visit(root, 0);
    return found;
  }

  function collectJsonLdVideoUrls(): string[] {
    const urls: string[] = [];
    const scripts = document.querySelectorAll('script[type="application/ld+json"]');
    const isMediaType = (t: unknown): boolean => {
      if (typeof t === 'string') return /^(VideoObject|AudioObject|MediaObject|Clip|MusicRecording)$/i.test(t);
      if (Array.isArray(t)) return t.some(isMediaType);
      return false;
    };
    const extractFromObj = (val: unknown, insideMediaObj = false) => {
      if (!val || typeof val !== 'object') return;
      if (Array.isArray(val)) {
        for (const item of val) extractFromObj(item, insideMediaObj);
        return;
      }
      const obj = val as Record<string, unknown>;
      const objIsMedia = isMediaType(obj['@type']);
      const objTypeStr = typeof obj['@type'] === 'string' ? obj['@type'] : '';
      // Never extract contentUrl/url from ImageObject, Organization, Person, or WebPage logos
      if (/^(ImageObject|Organization|Person|BreadcrumbList)$/i.test(objTypeStr)) return;

      if (objIsMedia || insideMediaObj) {
        for (const key of ['contentUrl', 'embedUrl']) {
          const candidate = obj[key];
          if (typeof candidate === 'string' && /^https?:\/\//i.test(candidate)) {
            if (key === 'contentUrl' || /\.(mp4|webm|mov|m3u8|mpd|mp3|m4a)(\?|$)/i.test(candidate)) {
              urls.push(candidate);
            }
          }
        }
      }
      for (const [k, v] of Object.entries(obj)) {
        if (k === 'thumbnail' || k === 'image' || k === 'logo' || k === 'publisher' || k === 'author') continue;
        if (v && typeof v === 'object') extractFromObj(v, objIsMedia || insideMediaObj);
      }
    };
    scripts.forEach((s) => {
      try {
        if (s.textContent) extractFromObj(JSON.parse(s.textContent), false);
      } catch {}
    });
    return urls;
  }

  function getComposedParent(node: Node | null): Element | null {
    if (!node) return null;
    if (node.parentElement) return node.parentElement;
    const root = node.getRootNode?.();
    if (root instanceof ShadowRoot && root.host instanceof Element) {
      return root.host;
    }
    return null;
  }

  function isDurationOnlyText(text: string): boolean {
    return /^\d{1,2}(:\d{2}){1,2}$/.test(text.trim());
  }

  function cleanCardTitle(raw: string | null | undefined, fallback: string): string {
    const t = (raw || '').replace(/\s+/g, ' ').trim();
    if (!t || t.length < 2 || isDurationOnlyText(t)) return fallback;
    return t.slice(0, 120);
  }

  function extractYouTubePreviewCardTarget(media: HTMLMediaElement): ResolvedMediaTarget | null {
    const preview = media.closest('ytd-video-preview, ytd-channel-video-player-renderer, ytd-miniplayer');
    if (!preview) return null;

    const links = Array.from(preview.querySelectorAll<HTMLAnchorElement>('a[href*="/watch"], a[href*="/shorts/"]'));
    for (const a of links) {
      const rawHref = a.getAttribute('href');
      if (!rawHref) continue;
      let absUrl: string;
      try {
        absUrl = new URL(rawHref, window.location.href).toString();
      } catch {
        continue;
      }
      if (!extractYouTubeVideoId(absUrl)) continue;
      const cleanUrl = normalizeVideoPageUrl(absUrl);
      const titleEl = preview.querySelector<HTMLElement>('#video-title, .title, h3, a#video-title-link');
      const rawTitle = cleanCardTitle(
        titleEl?.getAttribute('title') ||
          titleEl?.textContent ||
          a.getAttribute('title') ||
          a.getAttribute('aria-label')?.replace(/\s+\d+\s+(second|minute|hour)s?.*$/i, '') ||
          a.textContent,
        'YouTube Video',
      );
      return {
        url: cleanUrl,
        filename: sanitizePageTitleFilename(rawTitle, 'mp4'),
        title: rawTitle,
      };
    }
    return null;
  }

  function findFacebookCardRoot(media: HTMLMediaElement): Element | null {
    // 1. If <video> sits inside a multi-reel carousel shelf, stay on the individual slide (<= 1 video) if it already holds a video/reel link
    let cur: Element | null = getComposedParent(media);
    let highestSingleVideo: Element | null = null;
    for (let depth = 0; cur && depth < 45; depth++, cur = getComposedParent(cur)) {
      if (cur === document.body || cur === document.documentElement) break;
      const videoCount = cur.querySelectorAll('video').length;
      if (videoCount > 1) break;
      highestSingleVideo = cur;
      if (cur.matches('[role="dialog"], [role="article"], [data-pagelet*="FeedUnit"], [aria-posinset]')) {
        return cur;
      }
    }
    if (
      highestSingleVideo &&
      highestSingleVideo.querySelector(
        'a[href*="/reel/"], a[href*="/reels/"], a[href*="/videos/"], a[href*="/watch"], a[href*="/share/"]',
      )
    ) {
      return highestSingleVideo;
    }

    // 2. Normal Facebook Comet feed posts nest 25-38 <div>s between <video> and [role="article"] / FeedUnit!
    const directCard = media.closest(
      '[role="dialog"], [role="article"], [data-pagelet*="FeedUnit"], [aria-posinset]',
    );
    if (directCard && directCard.querySelectorAll('video').length <= 3) {
      return directCard;
    }
    return highestSingleVideo ?? directCard;
  }

  function extractFacebookVideoIdFromAttributes(media: HTMLMediaElement, stopAt: Element | null): string | null {
    let cur: Element | null = media;
    for (let depth = 0; cur && depth < 45; depth++, cur = getComposedParent(cur)) {
      const dataVideoId = cur.getAttribute('data-video-id');
      if (dataVideoId && /^\d{5,}$/.test(dataVideoId)) return dataVideoId;

      const dataStore = cur.getAttribute('data-store');
      if (dataStore) {
        const m = dataStore.match(/"(?:videoID|video_id)"\s*:\s*"?(\d{5,})"?/);
        if (m?.[1]) return m[1];
      }
      const dataFt = cur.getAttribute('data-ft');
      if (dataFt) {
        const m = dataFt.match(/"(?:video_id|top_level_post_id|mf_story_key)"\s*:\s*"?(\d{5,})"?/);
        if (m?.[1]) return m[1];
      }
      if (cur === stopAt || cur === document.body) break;
    }
    return null;
  }

  function extractFacebookCardTarget(media: HTMLMediaElement): ResolvedMediaTarget | null {
    const cardRoot = findFacebookCardRoot(media);
    if (!cardRoot) return null;

    let bestSpecific: { url: string; priority: number } | null = null;
    const isInsideNestedComment = (el: Element): boolean => {
      const closestArticle = el.closest('[role="article"]');
      return Boolean(closestArticle && closestArticle !== cardRoot && cardRoot.contains(closestArticle));
    };

    const anchors = cardRoot.querySelectorAll<HTMLAnchorElement>('a[href]');
    for (const a of anchors) {
      if (isInsideNestedComment(a)) continue;
      const rawHref = a.getAttribute('href');
      if (!rawHref || rawHref === '#' || rawHref.startsWith('javascript:')) continue;
      let absUrl: string;
      try {
        absUrl = new URL(rawHref, window.location.href).toString();
      } catch {
        continue;
      }
      let parsed: URL;
      try {
        parsed = new URL(absUrl);
      } catch {
        continue;
      }
      if (!hostMatchesDomain(parsed.hostname, 'facebook.com') && !hostMatchesDomain(parsed.hostname, 'fb.watch')) {
        continue;
      }
      const p = parsed.pathname;
      let priority = 0;
      if (detectKnownVideoPage(absUrl, undefined, false)) {
        // Prefer direct numeric video/reel URLs (4) over /share/ redirects (3)
        priority = /^\/share\//i.test(p) ? 3 : 4;
      } else if (
        /\/posts\/[^/]+/i.test(p) ||
        /\/permalink\/\d+/i.test(p) ||
        /\/groups\/[^/]+\/(?:permalink|posts)\/[^/]+/i.test(p) ||
        (p === '/permalink.php' && parsed.searchParams.has('story_fbid')) ||
        (p === '/story.php' && parsed.searchParams.has('story_fbid')) ||
        parsed.searchParams.has('multi_permalinks')
      ) {
        priority = 2; // Post permalink containing the video
      }
      if (priority > 0 && (!bestSpecific || priority > bestSpecific.priority)) {
        bestSpecific = { url: normalizeVideoPageUrl(absUrl), priority };
      }
    }

    if (!bestSpecific) {
      const attrVideoId = extractFacebookVideoIdFromAttributes(media, cardRoot);
      if (attrVideoId) {
        bestSpecific = {
          url: `https://www.facebook.com/watch/?v=${attrVideoId}`,
          priority: 4,
        };
      }
    }

    if (!bestSpecific) return null;
    const msgEl = cardRoot.querySelector<HTMLElement>(
      '[data-ad-preview="message"], [data-ad-comet-preview="message"], h2, h3, h4, strong',
    );
    const title = cleanCardTitle(msgEl?.textContent, 'Facebook Video');
    return {
      url: bestSpecific.url,
      filename: sanitizePageTitleFilename(title, 'mp4'),
      title,
    };
  }

  /**
   * Facebook Comet lazily populates Home Feed post timestamp links (`<a href="#">`) only when hovered.
   * Invoked ONLY when the user explicitly clicks our floating button and static DOM scanning found no permalink.
   */
  async function hydrateFacebookCardTarget(media: HTMLMediaElement): Promise<ResolvedMediaTarget | null> {
    if (!hostMatchesDomain(window.location.hostname, 'facebook.com')) return null;
    const cardRoot = findFacebookCardRoot(media);
    if (!cardRoot) return null;

    const SKIP_LABEL_RE = /^(like|comment|share|send|follow|see more|see less|hide|close|mute|unmute|play|pause|more|reactions?)$/i;
    const candidates: HTMLAnchorElement[] = [];
    for (const a of cardRoot.querySelectorAll<HTMLAnchorElement>('a[href="#"], a[href=""], a[role="link"]')) {
      const closestArticle = a.closest('[role="article"]');
      if (closestArticle && closestArticle !== cardRoot && cardRoot.contains(closestArticle)) continue;
      const rawHref = (a.getAttribute('href') || '').trim();
      if (rawHref && rawHref !== '#' && !rawHref.endsWith('#')) continue;
      // Skip author profile hovercard triggers and action buttons
      if (a.hasAttribute('aria-haspopup')) continue;
      const text = (a.textContent || '').replace(/\s+/g, ' ').trim();
      const aria = (a.getAttribute('aria-label') || '').trim();
      const label = text || aria;
      if (label && SKIP_LABEL_RE.test(label)) continue;
      if (text.length > 40) continue;
      candidates.push(a);
      if (candidates.length >= 8) break;
    }

    if (candidates.length === 0) return null;

    for (const a of candidates) {
      try {
        a.dispatchEvent(new PointerEvent('pointerenter', { bubbles: false, cancelable: true }));
        a.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, cancelable: true }));
        a.dispatchEvent(new MouseEvent('mouseenter', { bubbles: false, cancelable: true }));
        a.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, cancelable: true }));
        a.dispatchEvent(new FocusEvent('focus', { bubbles: false }));
        a.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
      } catch {}
    }

    await new Promise((r) => setTimeout(r, 80));

    const resolved = extractFacebookCardTarget(media);

    for (const a of candidates) {
      try {
        a.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, cancelable: true }));
        a.dispatchEvent(new MouseEvent('mouseleave', { bubbles: false, cancelable: true }));
        a.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, cancelable: true }));
        a.dispatchEvent(new PointerEvent('pointerleave', { bubbles: false, cancelable: true }));
        a.dispatchEvent(new FocusEvent('blur', { bubbles: false }));
        a.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
      } catch {}
    }

    return resolved;
  }

  function extractInstagramCardTarget(media: HTMLMediaElement): ResolvedMediaTarget | null {
    let cur: Element | null = getComposedParent(media);
    for (let depth = 0; cur && depth < 14; depth++, cur = getComposedParent(cur)) {
      if (cur.querySelectorAll('video').length > 2) break;
      const anchors = cur.querySelectorAll<HTMLAnchorElement>('a[href*="/reel/"], a[href*="/reels/"], a[href*="/p/"], a[href*="/tv/"]');
      for (const a of anchors) {
        const rawHref = a.getAttribute('href');
        if (!rawHref) continue;
        try {
          const absUrl = new URL(rawHref, window.location.href).toString();
          if (detectKnownVideoPage(absUrl, undefined, false)) {
            const titleEl = cur.querySelector<HTMLElement>('h1, h2, header a, span[dir="auto"]');
            const title = cleanCardTitle(titleEl?.textContent, 'Instagram Video');
            return {
              url: normalizeVideoPageUrl(absUrl),
              filename: sanitizePageTitleFilename(title, 'mp4'),
              title,
            };
          }
        } catch {}
      }
    }
    return null;
  }

  function extractTikTokCardTarget(media: HTMLMediaElement): ResolvedMediaTarget | null {
    let cur: Element | null = getComposedParent(media);
    for (let depth = 0; cur && depth < 14; depth++, cur = getComposedParent(cur)) {
      if (cur.querySelectorAll('video').length > 2) break;
      const anchors = cur.querySelectorAll<HTMLAnchorElement>('a[href*="/video/"]');
      for (const a of anchors) {
        const rawHref = a.getAttribute('href');
        if (!rawHref) continue;
        try {
          const absUrl = new URL(rawHref, window.location.href).toString();
          if (detectKnownVideoPage(absUrl, undefined, false)) {
            const desc = cur.querySelector<HTMLElement>('[data-e2e="video-desc"], h1, h2');
            const title = cleanCardTitle(desc?.textContent, 'TikTok Video');
            return {
              url: normalizeVideoPageUrl(absUrl),
              filename: sanitizePageTitleFilename(title, 'mp4'),
              title,
            };
          }
        } catch {}
      }
      // Fallback: TikTok xgwrapper IDs sometimes carry numeric video ID alongside author handle
      const wrapperWithId = cur.id?.match(/xgwrapper-\d+-(\d{15,22})/);
      if (wrapperWithId?.[1]) {
        const authorEl = cur.closest('article, [data-e2e="recommend-list-item-container"]')?.querySelector<HTMLElement>(
          '[data-e2e="video-author-uniqueid"], a[href^="/@"]',
        );
        const handle =
          authorEl?.getAttribute('href')?.match(/^\/@([^/?#]+)/)?.[1] ||
          authorEl?.textContent?.trim().replace(/^@/, '');
        if (handle) {
          const absUrl = `https://www.tiktok.com/@${encodeURIComponent(handle)}/video/${wrapperWithId[1]}`;
          const title = cleanCardTitle(`TikTok ${handle}`, 'TikTok Video');
          return { url: absUrl, filename: sanitizePageTitleFilename(title, 'mp4'), title };
        }
      }
    }
    return null;
  }

  function extractTwitterCardTarget(media: HTMLMediaElement): ResolvedMediaTarget | null {
    // Walk up from media: check quoted-tweet wrapper first before outer article[data-testid="tweet"]
    let cur: Element | null = getComposedParent(media);
    for (let depth = 0; cur && depth < 16; depth++, cur = getComposedParent(cur)) {
      const isTweetBoundary =
        cur.matches('article[data-testid="tweet"]') ||
        cur.getAttribute('role') === 'link' ||
        cur.hasAttribute('data-testid') && cur.getAttribute('data-testid') === 'quoteTweet';

      if (isTweetBoundary) {
        // Prefer the timestamp link (<a href="/.../status/123"><time>...) inside this tweet boundary
        const timeLink = cur.querySelector<HTMLAnchorElement>('a[href*="/status/"] time')?.closest<HTMLAnchorElement>('a[href*="/status/"]');
        const statusLink = timeLink ?? cur.querySelector<HTMLAnchorElement>('a[href*="/status/"]');
        if (statusLink) {
          const rawHref = statusLink.getAttribute('href');
          if (rawHref) {
            try {
              const absUrl = new URL(rawHref, window.location.href).toString();
              if (/\/status\/\d+/i.test(absUrl)) {
                const tweetText = cur.querySelector<HTMLElement>('[data-testid="tweetText"]');
                const title = cleanCardTitle(tweetText?.textContent, 'X Video');
                return {
                  url: absUrl.replace(/\/(video|photo)\/\d+.*$/i, ''),
                  filename: sanitizePageTitleFilename(title, 'mp4'),
                  title,
                };
              }
            } catch {}
          }
        }
        if (cur.matches('article[data-testid="tweet"]')) break;
      }
    }
    return null;
  }

  function extractRedditCardTarget(media: HTMLMediaElement): ResolvedMediaTarget | null {
    // Walk through BOTH Shadow DOM and Light DOM to locate shreddit-post / old Reddit .thing / post container
    let cur: Element | null = getComposedParent(media);
    for (let depth = 0; cur && depth < 24; depth++, cur = getComposedParent(cur)) {
      const tag = cur.tagName.toLowerCase();
      if (tag === 'shreddit-post') {
        const permalink = cur.getAttribute('permalink') || cur.getAttribute('content-href');
        if (permalink) {
          try {
            const absUrl = new URL(permalink, window.location.origin).toString();
            const title = cleanCardTitle(cur.getAttribute('post-title'), 'Reddit Video');
            return { url: absUrl, filename: sanitizePageTitleFilename(title, 'mp4'), title };
          } catch {}
        }
      }
      const dataPermalink = cur.getAttribute('data-permalink');
      if (dataPermalink && /\/comments\//i.test(dataPermalink)) {
        try {
          const absUrl = new URL(dataPermalink, window.location.origin).toString();
          const titleEl = cur.querySelector<HTMLElement>('a.title, h1, h2, h3');
          const title = cleanCardTitle(titleEl?.textContent, 'Reddit Video');
          return { url: absUrl, filename: sanitizePageTitleFilename(title, 'mp4'), title };
        } catch {}
      }
      if (cur.matches('article, [data-testid="post-container"]')) {
        const a = cur.querySelector<HTMLAnchorElement>('a[href*="/comments/"]');
        if (a?.getAttribute('href')) {
          try {
            const absUrl = new URL(a.getAttribute('href')!, window.location.origin).toString();
            const title = cleanCardTitle(cur.querySelector<HTMLElement>('h1, h2, h3')?.textContent || a.textContent, 'Reddit Video');
            return { url: absUrl, filename: sanitizePageTitleFilename(title, 'mp4'), title };
          } catch {}
        }
      }
    }
    return null;
  }

  function extractSocialFeedCardTarget(media: HTMLMediaElement): ResolvedMediaTarget | null {
    const host = window.location.hostname.toLowerCase();
    if (hostMatchesDomain(host, 'youtube.com') || hostMatchesDomain(host, 'youtube-nocookie.com')) {
      return extractYouTubePreviewCardTarget(media);
    }
    if (hostMatchesDomain(host, 'facebook.com')) {
      return extractFacebookCardTarget(media);
    }
    if (hostMatchesDomain(host, 'instagram.com')) {
      return extractInstagramCardTarget(media);
    }
    if (hostMatchesDomain(host, 'tiktok.com')) {
      return extractTikTokCardTarget(media);
    }
    if (hostMatchesDomain(host, 'x.com') || hostMatchesDomain(host, 'twitter.com')) {
      return extractTwitterCardTarget(media);
    }
    if (hostMatchesDomain(host, 'reddit.com')) {
      return extractRedditCardTarget(media);
    }
    return null;
  }

  function collectDomMedia(): DetectedResource[] {
    if (siteExcluded) return [];
    const results: DetectedResource[] = [];
    const seen = new Set<string>();
    const pageUrl = window.location.href;
    const isTopFrame = window.top === window;

    // Detect known video pages in BOTH top frame and embedded iframes (YouTube/Vimeo/Dailymotion/Twitch embeds)
    const pageRes = detectKnownVideoPage(pageUrl, document.title, STORE_COMPLIANT);
    if (pageRes) {
      seen.add(pageRes.url);
      results.push(pageRes);
    }

    const pageYtId = extractYouTubeVideoId(pageUrl);

    const pushUrl = (
      rawUrl: string | null | undefined,
      source: DetectedResource['source'],
      mime?: string,
      defaultKind?: DetectedResource['kind'],
    ) => {
      if (!rawUrl || seen.has(rawUrl)) return;
      let abs: string;
      try {
        abs = new URL(rawUrl, pageUrl).toString();
      } catch {
        return;
      }
      if (seen.has(abs)) return;
      // Skip duplicate YouTube /embed/<id> when canonical watch/shorts URL for the same video is already collected
      if (pageYtId && /\/embed\//i.test(abs) && extractYouTubeVideoId(abs) === pageYtId) {
        return;
      }
      const check = classifyMediaUrl(abs, mime, STORE_COMPLIANT, { defaultKind });
      if (!check.eligible || !check.kind) return;
      seen.add(abs);
      const defaultExt = check.kind === 'video' ? 'mp4' : check.kind === 'audio' ? 'mp3' : undefined;
      results.push({
        id: `${source}-${seen.size}`,
        url: abs,
        filename: extractFilenameFromUrl(abs, document.title, defaultExt),
        kind: check.kind,
        mimeType: mime,
        source,
        referer: pageUrl,
        detectedAt: Date.now(),
      });
    };

    let hasBlobVideo = false;
    const mediaEls = queryAllDeep<HTMLMediaElement>('video, audio');
    for (const media of mediaEls) {
      const isAudio = media.tagName.toLowerCase() === 'audio';
      const defaultKind: DetectedResource['kind'] = isAudio ? 'audio' : 'video';

      // Extract per-card social video permalink when browsing feeds (Facebook/Instagram/TikTok/X/Reddit/YouTube)
      if (!isAudio) {
        const cardTarget = extractSocialFeedCardTarget(media);
        if (cardTarget && cardTarget.url && !seen.has(cardTarget.url) && (!STORE_COMPLIANT || !isYouTubeHost(cardTarget.url))) {
          seen.add(cardTarget.url);
          results.push({
            id: `page-card-${seen.size}`,
            url: cardTarget.url,
            filename: cardTarget.filename,
            kind: 'video',
            mimeType: 'video/mp4',
            source: 'page',
            referer: pageUrl,
            detectedAt: Date.now(),
          });
        }
      }

      const rawCandidates: Array<{ url: string | null; mime?: string }> = [
        { url: media.currentSrc },
        { url: media.src },
        { url: media.getAttribute('src') },
        { url: media.getAttribute('data-src') },
        { url: media.getAttribute('data-video-src') },
        { url: media.getAttribute('data-video-url') },
        { url: media.getAttribute('data-mp4') },
        { url: media.getAttribute('data-url') },
      ];
      media.querySelectorAll('source').forEach((src) => {
        rawCandidates.push({
          url: src.src || src.getAttribute('src') || src.getAttribute('data-src'),
          mime: src.type || undefined,
        });
      });

      for (const c of rawCandidates) {
        if (!c.url) continue;
        if (c.url.startsWith('blob:') && !isAudio) {
          hasBlobVideo = true;
          continue;
        }
        pushUrl(c.url, 'dom', c.mime, defaultKind);
      }
    }

    const ogVideoType =
      document.querySelector('meta[property="og:video:type"]')?.getAttribute('content')?.toLowerCase().trim() || undefined;
    if (!ogVideoType || (!ogVideoType.startsWith('text/') && ogVideoType !== 'application/x-shockwave-flash')) {
      document
        .querySelectorAll(
          'meta[property="og:video"], meta[property="og:video:url"], meta[property="og:video:secure_url"], meta[name="twitter:player:stream"]',
        )
        .forEach((m) => {
          const content = m.getAttribute('content');
          if (!content) return;
          const knownEmbed = detectKnownVideoPage(content, document.title, STORE_COMPLIANT);
          if (knownEmbed && !seen.has(knownEmbed.url)) {
            seen.add(knownEmbed.url);
            results.push(knownEmbed);
            return;
          }
          // Only accept og:video directly if it looks like real media, not an HTML embed URL
          pushUrl(content, 'dom', ogVideoType);
        });
    }

    for (const ldUrl of collectJsonLdVideoUrls()) {
      pushUrl(ldUrl, 'dom');
    }

    try {
      const entries = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
      for (let i = perfEntryCursor; i < entries.length; i++) {
        const entry = entries[i];
        if (!entry?.name || !/^https?:\/\//i.test(entry.name)) continue;
        const check = classifyMediaUrl(entry.name, undefined, STORE_COMPLIANT);
        if (!check.eligible || !check.kind) continue;
        // Skip tiny UI sound effects (<15 KB) while keeping HLS/DASH manifests
        if (check.kind !== 'stream' && entry.transferSize > 0 && entry.transferSize < 15 * 1024) continue;
        if (check.kind === 'video' || check.kind === 'stream' || check.kind === 'audio') {
          pushUrl(entry.name, 'resource');
        }
      }
    } catch {}

    document.querySelectorAll('a[href]').forEach((a) => {
      pushUrl((a as HTMLAnchorElement).href, 'link');
    });

    const hasAnyVideo = results.some((r) => r.kind === 'video' || r.kind === 'stream');
    // Never emit bare social feed homepages (e.g. web.facebook.com/, instagram.com/, x.com/home) as downloadable videos
    if (
      isTopFrame &&
      hasBlobVideo &&
      !hasAnyVideo &&
      !isSocialFeedHost(pageUrl) &&
      (!STORE_COMPLIANT || !isYouTubeHost(pageUrl))
    ) {
      const cleanUrl = normalizeVideoPageUrl(pageUrl);
      if (!seen.has(cleanUrl)) {
        seen.add(cleanUrl);
        results.push({
          id: `page-blob-${seen.size}`,
          url: cleanUrl,
          filename: sanitizePageTitleFilename(document.title, 'mp4'),
          kind: 'video',
          mimeType: 'video/mp4',
          source: 'page',
          referer: pageUrl,
          detectedAt: Date.now(),
        });
      }
    }

    return results;
  }

  function getBestDownloadTargetForElement(media: HTMLMediaElement): ResolvedMediaTarget {
    const pageUrl = window.location.href;
    const knownPage = detectKnownVideoPage(pageUrl, document.title, STORE_COMPLIANT);
    const host = window.location.hostname.toLowerCase();

    // On a dedicated Facebook/Instagram/TikTok/Reddit single-video or Reel page, prefer the canonical page URL
    // so neighboring preloaded reels or unrelated links in the container never hijack the active reel.
    if (
      knownPage &&
      (hostMatchesDomain(host, 'facebook.com') ||
        hostMatchesDomain(host, 'fb.watch') ||
        hostMatchesDomain(host, 'instagram.com') ||
        hostMatchesDomain(host, 'tiktok.com') ||
        hostMatchesDomain(host, 'reddit.com'))
    ) {
      return {
        url: knownPage.url,
        filename: knownPage.filename,
        title: document.title || knownPage.filename,
      };
    }

    // 1. Check per-card / preview / quoted-tweet / feed-post permalink FIRST
    const cardTarget = extractSocialFeedCardTarget(media);
    if (cardTarget) {
      // On a dedicated watch/reel page where cardTarget resolves to the same URL as pageUrl, prefer page title
      if (knownPage && cardTarget.url === knownPage.url) {
        return {
          url: knownPage.url,
          filename: knownPage.filename,
          title: document.title || knownPage.filename,
        };
      }
      return cardTarget;
    }

    // 2. Canonical known video page URL (YouTube watch/shorts, Facebook watch/reel/videos, Instagram reel, TikTok, etc.)
    if (knownPage) {
      return {
        url: knownPage.url,
        filename: knownPage.filename,
        title: document.title || knownPage.filename,
      };
    }

    // 3. Direct non-blob HTTP(S) stream attached to the <video>/<source> element
    const candidates: string[] = [];
    if (media.currentSrc) candidates.push(media.currentSrc);
    if (media.src) candidates.push(media.src);
    for (const attr of ['src', 'data-src', 'data-video-src', 'data-video-url', 'data-mp4']) {
      const v = media.getAttribute(attr);
      if (v) candidates.push(v);
    }
    media.querySelectorAll('source').forEach((s) => {
      if (s.src) candidates.push(s.src);
    });

    for (const c of candidates) {
      if (/^https?:\/\//i.test(c) && (!STORE_COMPLIANT || !isYouTubeHost(c))) {
        const fname = extractFilenameFromUrl(c, document.title, 'mp4');
        return { url: c, filename: fname, title: document.title || fname };
      }
    }

    // 4. Never fall back to sending a bare social feed homepage (e.g. https://web.facebook.com/) to yt-dlp
    if (isSocialFeedHost(pageUrl)) {
      return {
        url: '',
        filename: sanitizePageTitleFilename(document.title, 'mp4'),
        title: 'Feed Video',
        unresolvedReason: 'Open this video post or reel to download it with NovaFetch.',
      };
    }

    const fname = sanitizePageTitleFilename(document.title, 'mp4');
    return {
      url: normalizeVideoPageUrl(pageUrl),
      filename: fname,
      title: document.title || fname,
    };
  }

  function buildQualityOptions(target: { url: string; filename: string; title: string }, analyzed?: AnalyzedPayload): QualityOption[] {
    const baseTitle = analyzed?.title || target.title;
    const defaultMp4Name = sanitizePageTitleFilename(baseTitle, 'mp4');
    const options: QualityOption[] = [];

    if (!analyzed) {
      options.push({
        label: 'Best Quality',
        sublabel: 'Auto-select highest MP4',
        badge: 'MP4',
        filename: target.filename || defaultMp4Name,
      });
      return options;
    }

    const fmts = analyzed.formats ?? [];
    const videoFmts = fmts.filter((f) => f.hasVideo && (f.height || f.resolution));
    const audioFmts = fmts
      .filter((f) => !f.hasVideo && f.hasAudio)
      .sort((a, b) => {
        const aAac = /^mp4a/i.test(a.acodec ?? '') ? 1 : 0;
        const bAac = /^mp4a/i.test(b.acodec ?? '') ? 1 : 0;
        if (bAac !== aAac) return bAac - aAac;
        const aM4a = a.ext === 'm4a' ? 1 : 0;
        const bM4a = b.ext === 'm4a' ? 1 : 0;
        if (bM4a !== aM4a) return bM4a - aM4a;
        return (b.abrKbps ?? 0) - (a.abrKbps ?? 0);
      });
    const bestAudio = audioFmts[0];
    const bestAudioBytes = bestAudio?.filesizeBytes ?? bestAudio?.filesizeApproxBytes ?? 0;

    if (videoFmts.length > 0) {
      const byTier = new Map<number, AnalyzedFormat>();
      for (const f of videoFmts) {
        const resParts = f.resolution?.split('x');
        const w = f.width ?? (resParts?.length === 2 ? Number(resParts[0]) : 0);
        const h = f.height ?? (resParts?.length === 2 ? Number(resParts[1]) : 0);
        if (!h || h < 144) continue;
        // For vertical portrait videos (TikTok/Shorts e.g. 1080x1920), group by standard short side (1080p, 720p, 576p)
        const tier = w > 0 && h > w ? w : h;
        const prev = byTier.get(tier);
        if (!prev) {
          byTier.set(tier, f);
          continue;
        }
        const score = (x: AnalyzedFormat) =>
          (/^avc1/i.test(x.vcodec ?? '') ? 2000 : 0) +
          (x.ext.toLowerCase() === 'mp4' ? 500 : 0) +
          (x.fps ?? 0) * 2 +
          (x.tbrKbps ?? 0) / 100;
        if (score(f) > score(prev)) {
          byTier.set(tier, f);
        }
      }

      const sortedTiers = Array.from(byTier.keys()).sort((a, b) => b - a);
      for (const tier of sortedTiers) {
        const f = byTier.get(tier)!;
        const resParts = f.resolution?.split('x');
        const w = f.width ?? (resParts?.length === 2 ? Number(resParts[0]) : 0);
        const h = f.height ?? (resParts?.length === 2 ? Number(resParts[1]) : 0);
        const isPortrait = w > 0 && h > w;
        const rawVidBytes = f.filesizeBytes ?? f.filesizeApproxBytes;
        const estBytes = rawVidBytes ? rawVidBytes + (f.hasAudio ? 0 : bestAudioBytes) : undefined;
        // Account for both ultrawide 4K (3840x2026) and portrait 1080p (1080x1920)
        const tag = isPortrait
          ? tier >= 2160 ? '4K' : tier >= 1440 ? '2K' : tier >= 1080 ? 'FHD' : tier >= 720 ? 'HD' : 'MP4'
          : (h >= 2160 || w >= 3840) ? '4K' : (h >= 1440 || w >= 2560) ? '2K' : (h >= 1080 || w >= 1920) ? 'FHD' : (h >= 720 || w >= 1280) ? 'HD' : 'MP4';
        const fpsPart = f.fps && f.fps > 30 ? ` ${Math.round(f.fps)}fps` : '';
        const sizePart = estBytes ? ` · ~${formatBytesShort(estBytes)}` : '';
        options.push({
          label: `${tier}p${fpsPart} MP4`,
          sublabel: `${f.hasAudio ? 'Direct' : 'Video + Audio'}${sizePart}`,
          badge: tag,
          formatId: f.formatId,
          audioFormatId: f.hasAudio ? undefined : bestAudio?.formatId,
          fileSizeBytes: estBytes,
          filename: defaultMp4Name,
        });
      }

      if (bestAudio) {
        const audioBytes = bestAudio.filesizeBytes ?? bestAudio.filesizeApproxBytes;
        options.push({
          label: 'Audio Only',
          sublabel: `${bestAudio.abrKbps ? `${Math.round(bestAudio.abrKbps)} kbps` : 'Best audio'}${audioBytes ? ` · ~${formatBytesShort(audioBytes)}` : ''}`,
          badge: 'AUDIO',
          audioFormatId: bestAudio.formatId,
          audioOnly: true,
          fileSizeBytes: audioBytes,
          filename: sanitizePageTitleFilename(baseTitle, 'm4a'),
        });
      }
    } else if (bestAudio) {
      const audioBytes = bestAudio.filesizeBytes ?? bestAudio.filesizeApproxBytes ?? analyzed.fileSizeBytes;
      options.push({
        label: 'Best Audio',
        sublabel: `${bestAudio.abrKbps ? `${Math.round(bestAudio.abrKbps)} kbps` : 'Original audio'}${audioBytes ? ` · ~${formatBytesShort(audioBytes)}` : ''}`,
        badge: 'AUDIO',
        audioFormatId: bestAudio.formatId,
        audioOnly: true,
        fileSizeBytes: audioBytes,
        filename: sanitizePageTitleFilename(baseTitle, bestAudio.ext || 'm4a'),
      });
    } else {
      const sizeStr = analyzed.fileSizeBytes ? formatBytesShort(analyzed.fileSizeBytes) : 'Direct MP4';
      options.push({
        label: 'Original Video (MP4)',
        sublabel: sizeStr,
        badge: 'MP4',
        fileSizeBytes: analyzed.fileSizeBytes,
        filename: analyzed.filename || target.filename || defaultMp4Name,
      });
    }

    return options;
  }

  function getClippedVisibleRect(el: Element): { left: number; top: number; right: number; bottom: number; width: number; height: number } {
    const rect = el.getBoundingClientRect();
    let left = Math.max(0, rect.left);
    let top = Math.max(0, rect.top);
    let right = Math.min(window.innerWidth, rect.right);
    let bottom = Math.min(window.innerHeight, rect.bottom);

    let cur: Node | null = el.parentNode;
    let passedFixed = window.getComputedStyle(el).position === 'fixed';
    while (cur && cur !== document) {
      if (cur instanceof ShadowRoot) {
        cur = cur.host;
        continue;
      }
      if (cur instanceof Element) {
        // Never treat root html/body as inner clip boxes (viewport bounds already clip the page)
        if (cur === document.documentElement || cur === document.body) {
          cur = cur.parentNode;
          continue;
        }
        const style = window.getComputedStyle(cur);
        // A position:fixed modal/Reels overlay is only clipped by ancestors that establish a new containing block (transform/filter/perspective)
        if (passedFixed) {
          const createsContainingBlock =
            style.transform !== 'none' ||
            style.filter !== 'none' ||
            style.perspective !== 'none' ||
            style.backdropFilter !== 'none';
          if (!createsContainingBlock) {
            cur = cur.parentNode;
            continue;
          }
        }
        const ox = style.overflowX;
        const oy = style.overflowY;
        const clipsX = ox === 'hidden' || ox === 'clip' || ox === 'auto' || ox === 'scroll';
        const clipsY = oy === 'hidden' || oy === 'clip' || oy === 'auto' || oy === 'scroll';
        if (clipsX || clipsY) {
          const ar = cur.getBoundingClientRect();
          // Skip collapsed 0px wrapper containers (e.g. YouTube's .html5-video-container)
          if (clipsX && ar.width > 0) {
            left = Math.max(left, ar.left);
            right = Math.min(right, ar.right);
          }
          if (clipsY && ar.height > 0) {
            top = Math.max(top, ar.top);
            bottom = Math.min(bottom, ar.bottom);
          }
        }
        if (style.position === 'fixed') {
          passedFixed = true;
        }
      }
      cur = cur.parentNode;
    }

    const width = Math.max(0, right - left);
    const height = Math.max(0, bottom - top);
    return { left, top, right, bottom, width, height };
  }

  const PLAYER_CONTAINER_SELECTOR =
    '#movie_player, .html5-video-player, ytd-player, [data-testid="video-player"], .video-js, .jwplayer';

  function isAdMediaElement(media: HTMLMediaElement): boolean {
    const src = media.currentSrc || media.src || media.getAttribute('src') || '';
    if (!src) return false;
    return /(redirector\.gvt1\.com\/videoplayback|\/source\/dclk_video_ads\/|doubleclick\.net|googlesyndication\.com)/i.test(src);
  }

  function getEffectiveAnchorElement(media: HTMLMediaElement): Element {
    const r = media.getBoundingClientRect();
    // YouTube & similar players park a cued/paused <video> off-screen (e.g. top: -458) while displaying a poster inside #movie_player
    const mediaParkedOffscreen = r.width < 40 || r.height < 40 || r.bottom <= 40 || r.top < -80;
    if (mediaParkedOffscreen) {
      const player = media.closest(PLAYER_CONTAINER_SELECTOR);
      if (player) {
        const pr = player.getBoundingClientRect();
        if (pr.width >= 160 && pr.height >= 85) {
          return player;
        }
      }
    }
    return media;
  }

  function isElementVisible(media: HTMLMediaElement, anchor: Element): boolean {
    // On non-known-video pages, hide overlays on DoubleClick/IMA ad <video> elements so we never offer to download an ad clip.
    // On known video pages (YouTube, TED, etc.), clicking the button always targets the canonical page video, so keep the button usable even during pre-roll ads.
    if (isAdMediaElement(media) && !detectKnownVideoPage(window.location.href, document.title, STORE_COMPLIANT)) {
      return false;
    }
    const anchorStyle = window.getComputedStyle(anchor);
    if (anchorStyle.display === 'none' || anchorStyle.visibility === 'hidden') return false;

    // When anchored to a visible player wrapper (e.g. YouTube cued player), require wrapper opacity > 0
    if (anchor !== media) {
      return Number(anchorStyle.opacity) !== 0;
    }

    if (Number(anchorStyle.opacity) === 0) {
      // Support canvas/WebGL-composited players (e.g. TikTok) where <video> has opacity:0 while actively loaded inside a visible container
      if (media.readyState < 2) return false;
      const parent = media.parentElement;
      if (!parent) return false;
      const ps = window.getComputedStyle(parent);
      return ps.display !== 'none' && ps.visibility !== 'hidden' && Number(ps.opacity) !== 0;
    }
    return true;
  }

  function shouldShowOverlayForMedia(entry: OverlayEntry, rect: DOMRect): boolean {
    if (entry.menuOpen || entry.pillHovered) return true;
    if (hoveredMedia === entry.mediaEl) return true;
    // Support both landscape hero players (>=360x200) and portrait Reels/Shorts/TikTok players (>=240x380)
    const isHero = (rect.width >= 360 && rect.height >= 200) || (rect.width >= 240 && rect.height >= 380);
    const isPlaying = !entry.mediaEl.paused && !entry.mediaEl.ended && entry.mediaEl.readyState >= 2;
    return isHero || isPlaying;
  }

  function closeMenu(entry: OverlayEntry): void {
    entry.menuOpen = false;
    entry.menuEl.classList.remove('open');
    entry.dlBtn.setAttribute('aria-expanded', 'false');
  }

  function closeAllMenus(except?: OverlayEntry): void {
    for (const entry of overlays.values()) {
      if (entry !== except && entry.menuOpen) {
        closeMenu(entry);
      }
    }
  }

  function computeOverlayPlacement(entry: OverlayEntry): { top: number; left: number; score: number } | null {
    if (hiddenForPage || !floatingEnabled) return null;

    // Keep hover-triggered thumbnail overlays pinned in place while the user's cursor is on the button or dropdown menu
    if (!entry.mediaEl.isConnected) {
      return entry.pillHovered || entry.menuOpen ? entry.lastPlacement : null;
    }

    // Inline hover-preview player (e.g. YouTube ytd-video-preview): hostEl is mounted inside previewHostEl
    // so hovering NovaFetch MP4 NEVER fires mouseleave on ytd-video-preview!
    if (entry.previewHostEl) {
      if (!entry.previewHostEl.isConnected) {
        return entry.pillHovered || entry.menuOpen ? entry.lastPlacement : null;
      }
      const pr = entry.previewHostEl.getBoundingClientRect();
      const visible =
        pr.width >= 160 &&
        pr.height >= 85 &&
        pr.bottom > 40 &&
        pr.top < window.innerHeight - 20 &&
        isElementVisible(entry.mediaEl, entry.previewHostEl);
      if (!visible) {
        return entry.pillHovered || entry.menuOpen ? entry.lastPlacement : null;
      }
      // Refresh cached card target while preview is active
      const liveTarget = extractYouTubePreviewCardTarget(entry.mediaEl);
      if (liveTarget) entry.lastTarget = liveTarget;
      const placement = { top: Math.round(pr.top + 10), left: Math.round(pr.right - 162), score: entry.menuOpen ? 1200 : 180 };
      entry.lastPlacement = placement;
      return placement;
    }

    const anchor = getEffectiveAnchorElement(entry.mediaEl);
    if (!isElementVisible(entry.mediaEl, anchor)) {
      return entry.pillHovered || entry.menuOpen ? entry.lastPlacement : null;
    }

    const rect = anchor.getBoundingClientRect();
    const clipped = getClippedVisibleRect(anchor);

    if (clipped.width < 160 || clipped.height < 85 || !shouldShowOverlayForMedia(entry, rect)) {
      if (!entry.menuOpen && !entry.pillHovered) return null;
      if (clipped.width < 160 || clipped.height < 85) {
        return entry.pillHovered || entry.menuOpen ? entry.lastPlacement : null;
      }
    }

    const pillWidth = 152;
    const pillHeight = 32;
    // Keep the floating button visible for tall vertical/cropped videos (Reels/Shorts/TikTok) as long as the clipped player is visible
    const desiredTop = Math.min(Math.max(rect.top, clipped.top) + 10, clipped.bottom - pillHeight - 4);
    const desiredLeft = Math.max(clipped.left + 4, Math.min(rect.right, clipped.right) - pillWidth - 10);

    const anchorVisible =
      desiredTop >= clipped.top + 2 &&
      desiredTop + pillHeight <= clipped.bottom - 2 &&
      desiredLeft >= clipped.left + 2 &&
      desiredLeft + pillWidth <= clipped.right - 2;

    if (!anchorVisible) {
      return entry.pillHovered || entry.menuOpen ? entry.lastPlacement : null;
    }

    const mediaStyle = window.getComputedStyle(entry.mediaEl);
    const score =
      (entry.menuOpen ? 1000 : 0) +
      (!entry.mediaEl.paused && !entry.mediaEl.ended ? 100 : 0) +
      entry.mediaEl.readyState * 10 +
      (Number(mediaStyle.opacity) > 0 ? 5 : 0);

    const placement = { top: Math.round(desiredTop), left: Math.round(desiredLeft), score };
    entry.lastPlacement = placement;
    entry.lastTarget = getBestDownloadTargetForElement(entry.mediaEl);
    return placement;
  }

  function applyHostBaseStyles(hostEl: HTMLElement, position: 'fixed' | 'absolute', display: 'none' | 'block'): void {
    const s = hostEl.style;
    s.setProperty('position', position, 'important');
    s.setProperty('display', display, 'important');
    s.setProperty('z-index', '2147483640', 'important');
    s.setProperty('pointer-events', 'auto', 'important');
    s.setProperty('margin', '0', 'important');
    s.setProperty('padding', '0', 'important');
    s.setProperty('border', '0', 'important');
    s.setProperty('background', 'transparent', 'important');
    s.setProperty('width', 'auto', 'important');
    s.setProperty('height', 'auto', 'important');
    s.setProperty('min-width', '0', 'important');
    s.setProperty('min-height', '0', 'important');
    s.setProperty('max-width', 'none', 'important');
    s.setProperty('max-height', 'none', 'important');
    s.setProperty('box-sizing', 'border-box', 'important');
    s.setProperty('transform', 'none', 'important');
    s.setProperty('opacity', '1', 'important');
    s.setProperty('visibility', 'visible', 'important');
    s.setProperty('bottom', 'auto', 'important');
  }

  function applyOverlayPlacement(entry: OverlayEntry, placement: { top: number; left: number } | null): void {
    if (!placement) {
      if (entry.menuOpen) closeMenu(entry);
      entry.hostEl.style.setProperty('display', 'none', 'important');
      return;
    }

    const pillHeight = 32;
    if (entry.previewHostEl && !entry.menuOpen) {
      // Mount inside previewHostEl while closed so hover never breaks preview, and reparent to body when menu opens so overflow:hidden never clips the menu
      if (entry.hostEl.parentElement !== entry.previewHostEl && entry.previewHostEl.isConnected) {
        entry.previewHostEl.appendChild(entry.hostEl);
      }
      applyHostBaseStyles(entry.hostEl, 'absolute', 'block');
      entry.hostEl.style.setProperty('top', '10px', 'important');
      entry.hostEl.style.setProperty('right', '10px', 'important');
      entry.hostEl.style.setProperty('left', 'auto', 'important');
    } else {
      if (entry.previewHostEl && entry.menuOpen && document.body && entry.hostEl.parentElement !== document.body) {
        document.body.appendChild(entry.hostEl);
      }
      applyHostBaseStyles(entry.hostEl, 'fixed', 'block');
      entry.hostEl.style.setProperty('top', `${placement.top}px`, 'important');
      entry.hostEl.style.setProperty('left', `${placement.left}px`, 'important');
      entry.hostEl.style.setProperty('right', 'auto', 'important');
    }

    if (entry.menuOpen) {
      const spaceBelow = window.innerHeight - (placement.top + pillHeight);
      if (spaceBelow < 250 && placement.top > 260) {
        entry.menuEl.classList.add('nf-menu-up');
      } else {
        entry.menuEl.classList.remove('nf-menu-up');
      }
      // Flip menu left-aligned when pill is near left viewport edge so 248px menu doesn't clip off-screen
      if (placement.left < 110) {
        entry.menuEl.classList.add('nf-menu-left');
      } else {
        entry.menuEl.classList.remove('nf-menu-left');
      }
    }
  }

  function positionOverlay(entry: OverlayEntry): void {
    if (!isContextValid()) {
      teardown();
      return;
    }
    applyOverlayPlacement(entry, computeOverlayPlacement(entry));
  }

  function repositionAllNow(): void {
    if (!isContextValid()) {
      teardown();
      return;
    }

    const candidates: Array<{ entry: OverlayEntry; placement: { top: number; left: number; score: number } }> = [];
    for (const [el, entry] of overlays.entries()) {
      if (!el.isConnected && !entry.pillHovered && !entry.menuOpen) {
        destroyOverlay(el);
        continue;
      }
      const placement = computeOverlayPlacement(entry);
      if (placement) {
        candidates.push({ entry, placement });
      } else {
        applyOverlayPlacement(entry, null);
      }
    }

    // Deduplicate overlapping stacked overlays (e.g. dual-video player wrappers like TED) keeping the highest-priority video
    candidates.sort((a, b) => b.placement.score - a.placement.score);
    const placed: Array<{ top: number; left: number }> = [];
    for (const c of candidates) {
      const overlaps = placed.some(
        (p) => Math.abs(p.top - c.placement.top) < 28 && Math.abs(p.left - c.placement.left) < 120,
      );
      if (overlaps) {
        applyOverlayPlacement(c.entry, null);
      } else {
        placed.push({ top: c.placement.top, left: c.placement.left });
        applyOverlayPlacement(c.entry, c.placement);
      }
    }
  }

  function startScrollLockstep(durationMs = 380): void {
    if (!isContextValid()) {
      teardown();
      return;
    }
    scrollTrackUntil = performance.now() + durationMs;
    repositionAllNow();
    if (scrollTrackRaf) return;
    const tick = () => {
      if (!isContextValid()) {
        teardown();
        return;
      }
      repositionAllNow();
      if (performance.now() < scrollTrackUntil) {
        scrollTrackRaf = requestAnimationFrame(tick);
      } else {
        scrollTrackRaf = 0;
      }
    };
    scrollTrackRaf = requestAnimationFrame(tick);
  }

  function renderQualityMenu(
    entry: OverlayEntry,
    target: ResolvedMediaTarget,
    analyzed: AnalyzedPayload | undefined,
    isLoading: boolean,
    errMsg?: string,
  ): void {
    const menu = entry.menuEl;
    menu.innerHTML = '';

    const hdr = document.createElement('div');
    hdr.className = 'nf-menu-header';
    hdr.textContent = analyzed?.title || target.title || 'Select Video Quality';
    hdr.title = hdr.textContent;
    menu.appendChild(hdr);

    if (target.unresolvedReason || !target.url) {
      const infoRow = document.createElement('div');
      infoRow.className = 'nf-menu-status nf-menu-warn';
      infoRow.textContent = target.unresolvedReason || 'Open this video post or reel to download it.';
      menu.appendChild(infoRow);
      return;
    }

    const options = buildQualityOptions(target, analyzed);
    for (const opt of options) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'nf-menu-item';

      const left = document.createElement('div');
      left.className = 'nf-menu-item-left';
      const titleEl = document.createElement('div');
      titleEl.className = 'nf-menu-item-label';
      titleEl.textContent = opt.label;
      const subEl = document.createElement('div');
      subEl.className = 'nf-menu-item-sub';
      subEl.textContent = opt.sublabel;
      left.appendChild(titleEl);
      left.appendChild(subEl);

      const badge = document.createElement('span');
      badge.className = `nf-badge ${opt.audioOnly ? 'nf-badge-audio' : ''}`;
      badge.textContent = opt.badge;

      row.appendChild(left);
      row.appendChild(badge);

      row.addEventListener('click', (e) => {
        e.stopPropagation();
        e.preventDefault();
        if (entry.sending) return;
        entry.sending = true;
        closeMenu(entry);
        entry.dlBtn.disabled = true;
        entry.dlBtn.textContent = 'Opening...';
        const clickIdempotencyKey = `ext-click-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        void (async () => {
          try {
            const resp = await safeSendMessage<{ ok?: boolean }>({
              type: 'OPEN_DOWNLOAD_DIALOG',
              url: analyzed?.normalizedUrl || target.url,
              title: analyzed?.title || target.title,
              filename: opt.filename,
              qualityLabel: opt.label,
              formatId: opt.formatId,
              audioFormatId: opt.audioFormatId,
              audioOnly: opt.audioOnly,
              fileSizeBytes: opt.fileSizeBytes,
              thumbnail: analyzed?.thumbnail,
              referer: window.location.href,
              idempotencyKey: clickIdempotencyKey,
            });
            if (tornDown) return;
            entry.dlBtn.textContent = resp?.ok ? 'Opened ✓' : 'Open App';
          } finally {
            setTimeout(() => {
              entry.sending = false;
              if (!tornDown) {
                entry.dlBtn.disabled = false;
                entry.dlBtn.textContent = 'NovaFetch MP4 ▾';
              }
            }, 1500);
          }
        })();
      });

      menu.appendChild(row);
    }

    if (isLoading) {
      const loadingRow = document.createElement('div');
      loadingRow.className = 'nf-menu-status';
      loadingRow.textContent = 'Fetching available qualities...';
      menu.appendChild(loadingRow);
    } else if (errMsg) {
      const errRow = document.createElement('div');
      errRow.className = 'nf-menu-status nf-menu-warn';
      errRow.textContent = errMsg;
      menu.appendChild(errRow);
    }
  }

  async function toggleQualityMenu(entry: OverlayEntry): Promise<void> {
    if (!isContextValid()) {
      teardown();
      return;
    }
    if (entry.menuOpen) {
      closeMenu(entry);
      if (entry.previewHostEl) positionOverlay(entry);
      return;
    }

    closeAllMenus(entry);
    entry.menuOpen = true;
    entry.menuEl.classList.add('open');
    entry.dlBtn.setAttribute('aria-expanded', 'true');
    positionOverlay(entry);

    const liveTarget = entry.mediaEl.isConnected ? getBestDownloadTargetForElement(entry.mediaEl) : null;
    let target =
      liveTarget && !(entry.previewHostEl && !extractYouTubeVideoId(liveTarget.url) && entry.lastTarget)
        ? liveTarget
        : (entry.lastTarget ?? getBestDownloadTargetForElement(entry.mediaEl));

    // On Facebook Home Feed, post timestamp links often stay href="#" until hovered; hydrate on click
    if ((target.unresolvedReason || !target.url) && entry.mediaEl.isConnected) {
      const hydrated = await hydrateFacebookCardTarget(entry.mediaEl);
      if (tornDown || !entry.menuOpen) return;
      if (hydrated) {
        target = hydrated;
      }
    }
    entry.lastTarget = target;

    if (target.unresolvedReason || !target.url) {
      renderQualityMenu(entry, target, undefined, false);
      return;
    }

    const cached = analysisCache.get(target.url);
    if (cached) {
      renderQualityMenu(entry, target, cached, false);
      return;
    }

    renderQualityMenu(entry, target, undefined, true);
    entry.loading = true;
    entry.loadedForUrl = target.url;

    let pending = inFlightAnalyses.get(target.url);
    if (!pending) {
      pending = safeSendMessage<{ ok?: boolean; data?: AnalyzedPayload; error?: { message?: string } }>({
        type: 'ANALYZE_MEDIA',
        url: target.url,
        referer: window.location.href,
      }).finally(() => {
        inFlightAnalyses.delete(target.url);
      });
      inFlightAnalyses.set(target.url, pending);
    }

    const resp = await pending;
    entry.loading = false;
    if (tornDown || !entry.menuOpen || entry.loadedForUrl !== target.url) return;

    if (resp?.ok && resp.data) {
      // Only cache successful, supported analyses so transient failures can be retried
      if (!resp.data.unsupportedReason) {
        if (analysisCache.size >= 50) {
          const oldest = analysisCache.keys().next().value;
          if (oldest) analysisCache.delete(oldest);
        }
        analysisCache.set(target.url, resp.data);
      }
      renderQualityMenu(entry, target, resp.data, false, resp.data.unsupportedReason);
    } else {
      const cleanErr = resp?.error?.message
        ? resp.error.message.slice(0, 120)
        : 'Start NovaFetch desktop to inspect available qualities.';
      renderQualityMenu(entry, target, undefined, false, cleanErr);
    }
  }

  function attachOverlay(media: HTMLMediaElement): void {
    if (tornDown || overlays.has(media) || hiddenForPage || !floatingEnabled) return;
    if (STORE_COMPLIANT && isYouTubeHost(window.location.hostname)) return;

    const previewHostEl = (!document.fullscreenElement
      ? media.closest<HTMLElement>('ytd-video-preview')
      : null);

    // Use a custom tag name so host page `div { ... }` rules never match, and apply !important inline layout styles
    const hostEl = document.createElement('novafetch-overlay');
    hostEl.setAttribute('data-novafetch-overlay', 'true');
    applyHostBaseStyles(hostEl, previewHostEl ? 'absolute' : 'fixed', 'none');

    const shadow = hostEl.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = `
      .nf-wrap {
        all: initial;
        display: block;
        position: relative;
        font-family: "Segoe UI Variable", "Segoe UI", system-ui, sans-serif;
        line-height: 1.3;
        letter-spacing: normal;
        text-transform: none;
        text-align: left;
        direction: ltr;
        font-size: 12px;
        color: #ffffff;
        box-sizing: border-box;
      }
      .nf-pill {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        color: #ffffff;
        background: rgba(15, 23, 42, 0.92);
        border: 1px solid rgba(148, 163, 184, 0.35);
        border-radius: 8px;
        padding: 4px 7px;
        box-shadow: 0 4px 14px rgba(0, 0, 0, 0.35);
        backdrop-filter: blur(8px);
      }
      .nf-btn {
        background: #2563eb;
        color: #fff;
        border: none;
        border-radius: 5px;
        padding: 4px 9px;
        font-size: 11px;
        font-weight: 600;
        cursor: pointer;
        white-space: nowrap;
        transition: background 0.12s;
      }
      .nf-btn:hover { background: #1d4ed8; }
      .nf-close {
        background: transparent;
        color: #cbd5e1;
        border: none;
        cursor: pointer;
        font-size: 14px;
        line-height: 1;
        padding: 1px 4px;
      }
      .nf-close:hover { color: #ffffff; }
      .nf-menu {
        display: none;
        position: absolute;
        top: calc(100% + 6px);
        right: 0;
        width: 248px;
        max-height: 290px;
        overflow-y: auto;
        background: rgba(15, 23, 42, 0.97);
        border: 1px solid rgba(148, 163, 184, 0.32);
        border-radius: 10px;
        box-shadow: 0 12px 28px rgba(0, 0, 0, 0.5);
        backdrop-filter: blur(10px);
        padding: 5px;
        color: #f8fafc;
      }
      .nf-menu.open { display: block; }
      .nf-menu.nf-menu-up {
        top: auto;
        bottom: calc(100% + 6px);
      }
      .nf-menu.nf-menu-left {
        right: auto;
        left: 0;
      }
      .nf-menu-header {
        font-size: 11px;
        font-weight: 600;
        color: #94a3b8;
        padding: 5px 8px 6px;
        border-bottom: 1px solid rgba(148, 163, 184, 0.16);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        margin-bottom: 4px;
      }
      .nf-menu-item {
        width: 100%;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        text-align: left;
        background: transparent;
        border: none;
        border-radius: 6px;
        padding: 6px 8px;
        color: #f8fafc;
        cursor: pointer;
        transition: background 0.1s;
      }
      .nf-menu-item:hover {
        background: rgba(37, 99, 235, 0.28);
      }
      .nf-menu-item-left {
        min-width: 0;
        flex: 1;
      }
      .nf-menu-item-label {
        font-size: 12px;
        font-weight: 600;
        color: #ffffff;
      }
      .nf-menu-item-sub {
        font-size: 10.5px;
        color: #94a3b8;
        margin-top: 1px;
      }
      .nf-badge {
        font-size: 10px;
        font-weight: 700;
        padding: 2px 6px;
        border-radius: 4px;
        background: rgba(37, 99, 235, 0.28);
        color: #93c5fd;
        flex-shrink: 0;
      }
      .nf-badge-audio {
        background: rgba(139, 92, 246, 0.28);
        color: #c4b5fd;
      }
      .nf-menu-status {
        font-size: 11px;
        color: #94a3b8;
        padding: 7px 8px;
        text-align: center;
      }
      .nf-menu-warn {
        color: #fbbf24;
      }
    `;

    const wrap = document.createElement('div');
    wrap.className = 'nf-wrap';

    const pill = document.createElement('div');
    pill.className = 'nf-pill';

    const dlBtn = document.createElement('button');
    dlBtn.type = 'button';
    dlBtn.className = 'nf-btn';
    dlBtn.textContent = 'NovaFetch MP4 ▾';
    dlBtn.title = 'Click to choose video quality and download with NovaFetch';
    dlBtn.setAttribute('aria-haspopup', 'menu');
    dlBtn.setAttribute('aria-expanded', 'false');

    const hideBtn = document.createElement('button');
    hideBtn.type = 'button';
    hideBtn.className = 'nf-close';
    hideBtn.textContent = '×';
    hideBtn.title = 'Hide floating button on this page';

    const menuEl = document.createElement('div');
    menuEl.className = 'nf-menu';
    menuEl.setAttribute('role', 'menu');

    pill.appendChild(dlBtn);
    pill.appendChild(hideBtn);
    wrap.appendChild(pill);
    wrap.appendChild(menuEl);
    shadow.appendChild(style);
    shadow.appendChild(wrap);

    const fsEl = document.fullscreenElement;
    // Replaced elements (<video>, <audio>, <iframe>) do not render child elements in fullscreen
    const canHostInFs = Boolean(fsEl && !['VIDEO', 'AUDIO', 'IFRAME'].includes(fsEl.tagName.toUpperCase()));
    const container = (canHostInFs ? fsEl : null) ?? previewHostEl ?? document.body;
    if (!container) return;
    container.appendChild(hostEl);

    const resizeObserver = new ResizeObserver(() => startScrollLockstep(120));
    resizeObserver.observe(media);
    const playerWrapper = previewHostEl ?? media.closest(PLAYER_CONTAINER_SELECTOR);
    if (playerWrapper && playerWrapper !== media) {
      resizeObserver.observe(playerWrapper);
    }

    const entry: OverlayEntry = {
      mediaEl: media,
      hostEl,
      shadow,
      menuEl,
      dlBtn,
      resizeObserver,
      previewHostEl,
      menuOpen: false,
      pillHovered: false,
      loading: false,
      sending: false,
      loadedForUrl: null,
      lastPlacement: null,
      lastTarget: null,
    };

    // Prevent clicks/pointer events inside our overlay from triggering YouTube's card link underneath
    for (const evType of ['click', 'mousedown', 'mouseup', 'pointerdown', 'pointerup']) {
      hostEl.addEventListener(evType, (e) => {
        e.stopPropagation();
      });
    }

    hostEl.addEventListener('pointerenter', () => {
      entry.pillHovered = true;
      positionOverlay(entry);
      // Smart Prefetch on hover: start analyzing as soon as cursor touches NovaFetch MP4 (no DOM side effects)
      if (prefetchEnabled && !entry.menuOpen && entry.mediaEl.isConnected) {
        const hoverTarget = getBestDownloadTargetForElement(entry.mediaEl);
        if (hoverTarget.url && !hoverTarget.unresolvedReason) {
          void triggerSmartPrefetch(hoverTarget.url);
        }
      }
    });
    hostEl.addEventListener('pointerleave', () => {
      entry.pillHovered = false;
      setTimeout(() => {
        if (!tornDown) repositionAllNow();
      }, 160);
    });

    dlBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      void toggleQualityMenu(entry);
    });

    hideBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      hiddenForPage = true;
      destroyAllOverlays();
    });

    overlays.set(media, entry);
    positionOverlay(entry);
  }

  function getSelectedLinks(): string[] {
    const sel = window.getSelection();
    const urls: string[] = [];
    if (sel && sel.rangeCount > 0) {
      for (let i = 0; i < sel.rangeCount; i++) {
        const range = sel.getRangeAt(i);
        // Handle single-link text selections where cloneContents() only captures the text node inside <a>
        const ancestorEl =
          range.commonAncestorContainer instanceof Element
            ? range.commonAncestorContainer
            : range.commonAncestorContainer.parentElement;
        const enclosingAnchor = ancestorEl?.closest<HTMLAnchorElement>('a[href]');
        if (enclosingAnchor?.getAttribute('href')) {
          try {
            urls.push(new URL(enclosingAnchor.getAttribute('href')!, window.location.href).toString());
          } catch {}
        }
        const container = document.createElement('div');
        container.appendChild(range.cloneContents());
        container.querySelectorAll('a[href]').forEach((a) => {
          const href = (a as HTMLAnchorElement).getAttribute('href');
          if (href) {
            try {
              urls.push(new URL(href, window.location.href).toString());
            } catch {}
          }
        });
      }
    }
    return Array.from(new Set(urls));
  }

  globalWin.__nfCollectMedia = collectDomMedia;
  globalWin.__nfGetSelectedLinks = getSelectedLinks;

  async function triggerSmartPrefetch(url: string): Promise<void> {
    if (!prefetchEnabled || siteExcluded || hiddenForPage || tornDown || document.hidden) return;
    if (!url || !/^https?:\/\//i.test(url)) return;
    if (STORE_COMPLIANT && isYouTubeHost(url)) return;
    if (analysisCache.has(url) || inFlightAnalyses.has(url) || prefetchedUrls.has(url)) return;

    if (prefetchedUrls.size >= 60) {
      const oldest = prefetchedUrls.values().next().value;
      if (oldest) prefetchedUrls.delete(oldest);
    }
    prefetchedUrls.add(url);

    const resp = await safeSendMessage<{ ok?: boolean; skipped?: boolean; data?: AnalyzedPayload }>({
      type: 'PREFETCH_MEDIA',
      url,
      referer: window.location.href,
    });
    if (tornDown) return;

    if (resp?.ok && resp.data && !resp.data.unsupportedReason) {
      if (analysisCache.size >= 50) {
        const oldest = analysisCache.keys().next().value;
        if (oldest) analysisCache.delete(oldest);
      }
      analysisCache.set(url, resp.data);
    } else if (resp?.skipped) {
      // Skipped because another prefetch was busy — allow retry when hovered or played later
      prefetchedUrls.delete(url);
    }
  }

  function scheduleDedicatedPagePrefetch(): void {
    if (!prefetchEnabled || siteExcluded || hiddenForPage || tornDown || window.top !== window) return;
    const knownPage = detectKnownVideoPage(window.location.href, document.title, STORE_COMPLIANT);
    if (!knownPage?.url) return;
    if (analysisCache.has(knownPage.url) || prefetchedUrls.has(knownPage.url)) return;
    if (pagePrefetchTimer) clearTimeout(pagePrefetchTimer);
    pagePrefetchTimer = setTimeout(() => {
      pagePrefetchTimer = null;
      void triggerSmartPrefetch(knownPage.url);
    }, 600);
  }

  function schedulePlayingVideoPrefetch(media: HTMLMediaElement): void {
    if (!prefetchEnabled || siteExcluded || hiddenForPage || tornDown || document.hidden) return;
    if (playPrefetchTimer) clearTimeout(playPrefetchTimer);
    playPrefetchTimer = setTimeout(() => {
      playPrefetchTimer = null;
      if (tornDown || document.hidden || !media.isConnected || media.paused || media.ended) return;
      const target = getBestDownloadTargetForElement(media);
      if (target.url && !target.unresolvedReason) {
        void triggerSmartPrefetch(target.url);
      }
    }, 1500);
  }

  function scanAndSync(): void {
    if (!isContextValid()) {
      teardown();
      return;
    }

    const currentNoHash = stripHash(window.location.href);
    if (currentNoHash !== lastKnownUrlNoHash) {
      lastKnownUrlNoHash = currentNoHash;
      // Advance performance cursor so old SPA page media entries aren't resurrected
      try {
        perfEntryCursor = performance.getEntriesByType('resource').length;
      } catch {}
      // Reset per-page hide on navigation while honoring site-wide exclusion
      hiddenForPage = siteExcluded;
      destroyAllOverlays();
    }

    if (siteExcluded) return;

    const resources = collectDomMedia();
    if (resources.length > 0) {
      void safeSendMessage({ type: 'CONTENT_MEDIA_FOUND', resources });
    }

    if (!hiddenForPage && floatingEnabled) {
      // Attach to all <video> elements so ResizeObserver catches YouTube/SPA videos that start at 0x0
      const mediaEls = queryAllDeep<HTMLMediaElement>('video');
      for (const media of mediaEls) {
        attachOverlay(media);
      }
      repositionAllNow();
    }

    scheduleDedicatedPagePrefetch();
  }

  function scheduleScan(delayMs = 250): void {
    if (!isContextValid()) {
      teardown();
      return;
    }
    if (scanTimer) clearTimeout(scanTimer);
    scanTimer = setTimeout(() => {
      scanTimer = null;
      scanAndSync();
    }, delayMs);
  }

  async function init(): Promise<void> {
    if (STORE_COMPLIANT && isYouTubeHost(window.location.hostname)) return;

    const resp = await safeSendMessage<{
      ok?: boolean;
      settings?: { floatingButtonEnabled: boolean; prefetchQualitiesEnabled?: boolean; excludedSites: string[] };
    }>({
      type: 'GET_SETTINGS',
    });
    if (tornDown) return;

    const settings = resp?.settings;
    if (settings) {
      siteExcluded = isSiteExcluded(window.location.hostname, settings.excludedSites);
      hiddenForPage = siteExcluded;
      floatingEnabled = settings.floatingButtonEnabled;
      prefetchEnabled = settings.prefetchQualitiesEnabled !== false;
    }

    if (!siteExcluded) {
      scanAndSync();
      initialRescanTimer = setTimeout(() => {
        initialRescanTimer = null;
        scanAndSync();
      }, 1200);
    }

    mutationObserver = new MutationObserver(() => {
      if (!siteExcluded) scheduleScan(300);
    });
    if (document.body) {
      mutationObserver.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['src'],
      });
    }

    for (const evName of ['loadedmetadata', 'loadeddata', 'play', 'playing', 'pause']) {
      addTrackedListener(document, evName, (ev) => {
        if (!siteExcluded) scheduleScan(120);
        if (evName === 'playing' && ev.target instanceof HTMLVideoElement) {
          schedulePlayingVideoPrefetch(ev.target);
        }
      }, true);
    }

    let lastHoverCheck = 0;
    addTrackedListener(
      document,
      'pointermove',
      (ev) => {
        if (!isContextValid()) {
          teardown();
          return;
        }
        const e = ev as PointerEvent;
        const now = performance.now();
        if (now - lastHoverCheck < 60) return;
        lastHoverCheck = now;
        let found: HTMLMediaElement | null = null;
        for (const [el, entry] of overlays.entries()) {
          // Clear stale pillHovered if pointer moved outside the pill/menu hostEl
          if (entry.pillHovered && !entry.menuOpen) {
            const hr = entry.hostEl.getBoundingClientRect();
            if (e.clientX < hr.left - 4 || e.clientX > hr.right + 4 || e.clientY < hr.top - 4 || e.clientY > hr.bottom + 4) {
              entry.pillHovered = false;
            }
          }
          const r = getEffectiveAnchorElement(el).getBoundingClientRect();
          if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) {
            found = el;
            break;
          }
        }
        if (found !== hoveredMedia) {
          hoveredMedia = found;
          repositionAllNow();
        }
      },
      { passive: true },
    );

    addTrackedListener(window, 'blur', () => {
      let changed = false;
      for (const entry of overlays.values()) {
        if (entry.pillHovered) {
          entry.pillHovered = false;
          changed = true;
        }
      }
      if (changed) repositionAllNow();
    });

    addTrackedListener(
      document,
      'pointerdown',
      (ev) => {
        const target = ev.target as Node | null;
        if (target instanceof Element && target.hasAttribute('data-novafetch-overlay')) return;
        closeAllMenus();
      },
      true,
    );

    addTrackedListener(document, 'keydown', (ev) => {
      if ((ev as KeyboardEvent).key === 'Escape') closeAllMenus();
    });

    addTrackedListener(document, 'scroll', () => startScrollLockstep(400), { capture: true, passive: true });
    addTrackedListener(document, 'wheel', () => startScrollLockstep(450), { capture: true, passive: true });
    addTrackedListener(document, 'transitionend', () => {
      if (!siteExcluded && overlays.size > 0) repositionAllNow();
    }, { capture: true, passive: true });
    addTrackedListener(document, 'click', () => {
      if (!siteExcluded && overlays.size > 0) startScrollLockstep(550);
    }, { capture: true, passive: true });
    addTrackedListener(window, 'resize', () => startScrollLockstep(250), { passive: true });
    addTrackedListener(window, 'yt-navigate-finish', () => scheduleScan(350));
    addTrackedListener(window, 'popstate', () => scheduleScan(300));
    addTrackedListener(document, 'fullscreenchange', () => {
      destroyAllOverlays();
      scheduleScan(150);
    });
    addTrackedListener(window, 'pagehide', () => teardown());

    // Lightweight drift guard catches SPA CSS transforms/navigation (e.g., Facebook Reels next/prev animations) without polling when idle
    driftTimer = setInterval(() => {
      if (!isContextValid()) {
        teardown();
        return;
      }
      if (document.hidden || siteExcluded) return;
      if (stripHash(window.location.href) !== lastKnownUrlNoHash) {
        scanAndSync();
      } else if (overlays.size > 0) {
        repositionAllNow();
      }
    }, 900);

    // Live-react if user toggles Floating button or Site exclusion in the extension popup
    try {
      const onStorageChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
        if (!isContextValid()) {
          teardown();
          return;
        }
        if (area === 'local' && changes.nf_settings?.newValue) {
          const next = changes.nf_settings.newValue as {
            floatingButtonEnabled?: boolean;
            prefetchQualitiesEnabled?: boolean;
            excludedSites?: string[];
          };
          const excluded = Array.isArray(next.excludedSites)
            ? isSiteExcluded(window.location.hostname, next.excludedSites)
            : false;
          siteExcluded = excluded;
          hiddenForPage = excluded;
          floatingEnabled = next.floatingButtonEnabled !== false;
          prefetchEnabled = next.prefetchQualitiesEnabled !== false;
          if (!floatingEnabled || hiddenForPage) {
            destroyAllOverlays();
          } else {
            scanAndSync();
          }
        }
      };
      chrome.storage.onChanged.addListener(onStorageChanged);
      cleanupListeners.push(() => {
        try {
          chrome.storage.onChanged.removeListener(onStorageChanged);
        } catch {}
      });
    } catch {}
  }

  try {
    chrome.runtime.onMessage.addListener((msg: { type?: string }, _sender, sendResponse) => {
      if (!isContextValid()) {
        teardown();
        return false;
      }
      if (msg.type === 'NF_RESCAN_PAGE') {
        const resources = collectDomMedia();
        if (resources.length > 0) {
          void safeSendMessage({ type: 'CONTENT_MEDIA_FOUND', resources });
        }
        scanAndSync();
        sendResponse({ ok: true, count: resources.length, resources });
        return true;
      }
      if (msg.type === 'NF_GET_SELECTED_LINKS') {
        sendResponse({ urls: getSelectedLinks() });
        return true;
      }
      return false;
    });
  } catch {
    teardown();
    return;
  }

  void init();
}

bootstrapContentScript();
