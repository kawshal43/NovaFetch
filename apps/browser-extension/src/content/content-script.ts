import {
  classifyMediaUrl,
  extractFilenameFromUrl,
  isSiteExcluded,
  isYouTubeHost,
  type DetectedResource,
} from '../shared/media-detector.js';

declare const __NOVAFETCH_STORE_COMPLIANT__: boolean;
const STORE_COMPLIANT = typeof __NOVAFETCH_STORE_COMPLIANT__ === 'boolean' ? __NOVAFETCH_STORE_COMPLIANT__ : true;

interface OverlayEntry {
  mediaEl: HTMLMediaElement;
  hostEl: HTMLDivElement;
  resizeObserver: ResizeObserver;
}

const overlays = new Map<HTMLMediaElement, OverlayEntry>();
let hiddenForPage = false;
let floatingEnabled = true;
let mutationObserver: MutationObserver | null = null;
let repositionRaf = 0;

function collectDomMedia(): DetectedResource[] {
  const results: DetectedResource[] = [];
  const seen = new Set<string>();
  const pageUrl = window.location.href;

  const pushUrl = (rawUrl: string | null | undefined, source: DetectedResource['source'], mime?: string) => {
    if (!rawUrl || seen.has(rawUrl)) return;
    let abs: string;
    try {
      abs = new URL(rawUrl, pageUrl).toString();
    } catch {
      return;
    }
    if (seen.has(abs)) return;
    const check = classifyMediaUrl(abs, mime, STORE_COMPLIANT);
    if (!check.eligible || !check.kind) return;
    seen.add(abs);
    results.push({
      id: `dom-${seen.size}`,
      url: abs,
      filename: extractFilenameFromUrl(abs),
      kind: check.kind,
      mimeType: mime,
      source,
      referer: pageUrl,
      detectedAt: Date.now(),
    });
  };

  document.querySelectorAll('video, audio').forEach((el) => {
    const media = el as HTMLMediaElement;
    if (media.currentSrc) pushUrl(media.currentSrc, 'dom');
    if (media.src) pushUrl(media.src, 'dom');
    media.querySelectorAll('source').forEach((src) => {
      pushUrl(src.src || src.getAttribute('src'), 'dom', src.type || undefined);
    });
  });

  document.querySelectorAll('a[href]').forEach((a) => {
    const href = (a as HTMLAnchorElement).href;
    pushUrl(href, 'link');
  });

  return results;
}

function getBestAccessibleSrcForElement(media: HTMLMediaElement): string | null {
  const candidates: string[] = [];
  if (media.currentSrc) candidates.push(media.currentSrc);
  if (media.src) candidates.push(media.src);
  media.querySelectorAll('source').forEach((s) => {
    if (s.src) candidates.push(s.src);
  });
  for (const c of candidates) {
    if (/^https?:\/\//i.test(c) && (!STORE_COMPLIANT || !isYouTubeHost(c))) {
      return c;
    }
  }
  return null;
}

function positionOverlay(entry: OverlayEntry): void {
  const rect = entry.mediaEl.getBoundingClientRect();
  const visible = rect.width >= 180 && rect.height >= 90 && rect.bottom > 0 && rect.top < window.innerHeight;
  if (!visible || hiddenForPage || !floatingEnabled) {
    entry.hostEl.style.display = 'none';
    return;
  }
  entry.hostEl.style.display = 'block';
  entry.hostEl.style.top = `${Math.max(8, rect.top + 10)}px`;
  entry.hostEl.style.left = `${Math.max(8, Math.min(window.innerWidth - 155, rect.right - 148))}px`;
}

function repositionAll(): void {
  if (repositionRaf) return;
  repositionRaf = requestAnimationFrame(() => {
    repositionRaf = 0;
    for (const [el, entry] of overlays.entries()) {
      if (!document.contains(el)) {
        destroyOverlay(el);
      } else {
        positionOverlay(entry);
      }
    }
  });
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

function attachOverlay(media: HTMLMediaElement): void {
  if (overlays.has(media) || hiddenForPage || !floatingEnabled) return;
  if (STORE_COMPLIANT && isYouTubeHost(window.location.hostname)) return;

  const hostEl = document.createElement('div');
  hostEl.setAttribute('data-novafetch-overlay', 'true');
  hostEl.style.position = 'fixed';
  hostEl.style.zIndex = '2147483640';
  hostEl.style.pointerEvents = 'auto';

  const shadow = hostEl.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = `
    .nf-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      font-family: "Segoe UI", system-ui, sans-serif;
      font-size: 12px;
      font-weight: 600;
      color: #ffffff;
      background: rgba(15, 23, 42, 0.88);
      border: 1px solid rgba(148, 163, 184, 0.35);
      border-radius: 8px;
      padding: 5px 8px;
      box-shadow: 0 4px 12px rgba(0, 0, 0, 0.28);
      backdrop-filter: blur(6px);
    }
    .nf-btn {
      background: #2563eb;
      color: #fff;
      border: none;
      border-radius: 5px;
      padding: 3px 8px;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
    }
    .nf-btn:hover { background: #1d4ed8; }
    .nf-close {
      background: transparent;
      color: #cbd5e1;
      border: none;
      cursor: pointer;
      font-size: 13px;
      line-height: 1;
      padding: 2px 3px;
    }
    .nf-close:hover { color: #ffffff; }
  `;

  const pill = document.createElement('div');
  pill.className = 'nf-pill';

  const dlBtn = document.createElement('button');
  dlBtn.className = 'nf-btn';
  dlBtn.textContent = 'NovaFetch';
  dlBtn.title = 'Download with NovaFetch';
  dlBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    e.preventDefault();
    const directSrc = getBestAccessibleSrcForElement(media);
    const targetUrl = directSrc || window.location.href;
    dlBtn.textContent = 'Sending...';
    chrome.runtime.sendMessage(
      {
        type: 'SEND_DOWNLOAD',
        url: targetUrl,
        referer: window.location.href,
      },
      (resp: { ok?: boolean } | undefined) => {
        dlBtn.textContent = resp?.ok ? 'Sent ✓' : 'Open App';
        setTimeout(() => {
          dlBtn.textContent = 'NovaFetch';
        }, 2000);
      },
    );
  });

  const hideBtn = document.createElement('button');
  hideBtn.className = 'nf-close';
  hideBtn.textContent = '×';
  hideBtn.title = 'Hide floating button on this page';
  hideBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    e.preventDefault();
    hiddenForPage = true;
    destroyAllOverlays();
  });

  pill.appendChild(dlBtn);
  pill.appendChild(hideBtn);
  shadow.appendChild(style);
  shadow.appendChild(pill);

  const container = document.fullscreenElement ?? document.body;
  container.appendChild(hostEl);

  const resizeObserver = new ResizeObserver(() => repositionAll());
  resizeObserver.observe(media);

  const entry: OverlayEntry = { mediaEl: media, hostEl, resizeObserver };
  overlays.set(media, entry);
  positionOverlay(entry);
}

function scanAndSync(): void {
  const resources = collectDomMedia();
  if (resources.length > 0) {
    chrome.runtime.sendMessage({ type: 'CONTENT_MEDIA_FOUND', resources }, () => {
      void chrome.runtime.lastError;
    });
  }
  if (!hiddenForPage && floatingEnabled) {
    document.querySelectorAll('video, audio').forEach((el) => {
      const media = el as HTMLMediaElement;
      const rect = media.getBoundingClientRect();
      if (rect.width >= 180 && rect.height >= 90) {
        attachOverlay(media);
      }
    });
    repositionAll();
  }
}

async function init(): Promise<void> {
  if (STORE_COMPLIANT && isYouTubeHost(window.location.hostname)) return;

  chrome.runtime.sendMessage({ type: 'GET_SETTINGS' }, (resp: { ok?: boolean; settings?: { floatingButtonEnabled: boolean; excludedSites: string[] } } | undefined) => {
    void chrome.runtime.lastError;
    const settings = resp?.settings;
    if (settings) {
      if (isSiteExcluded(window.location.hostname, settings.excludedSites)) {
        hiddenForPage = true;
        return;
      }
      floatingEnabled = settings.floatingButtonEnabled;
    }

    scanAndSync();

    mutationObserver = new MutationObserver(() => {
      scanAndSync();
    });
    if (document.body) {
      mutationObserver.observe(document.body, { childList: true, subtree: true });
    }

    window.addEventListener('scroll', repositionAll, { passive: true });
    window.addEventListener('resize', repositionAll, { passive: true });
    document.addEventListener('fullscreenchange', () => {
      destroyAllOverlays();
      scanAndSync();
    });
    window.addEventListener('pagehide', () => {
      mutationObserver?.disconnect();
      destroyAllOverlays();
    });
  });
}

chrome.runtime.onMessage.addListener((msg: { type?: string }, _sender, sendResponse) => {
  if (msg.type === 'NF_RESCAN_PAGE') {
    const resources = collectDomMedia();
    chrome.runtime.sendMessage({ type: 'CONTENT_MEDIA_FOUND', resources }, () => {
      void chrome.runtime.lastError;
    });
    sendResponse({ ok: true, count: resources.length });
    return true;
  }
  if (msg.type === 'NF_GET_SELECTED_LINKS') {
    const sel = window.getSelection();
    const urls: string[] = [];
    if (sel && sel.rangeCount > 0) {
      const container = document.createElement('div');
      container.appendChild(sel.getRangeAt(0).cloneContents());
      container.querySelectorAll('a[href]').forEach((a) => {
        const href = (a as HTMLAnchorElement).getAttribute('href');
        if (href) {
          try {
            urls.push(new URL(href, window.location.href).toString());
          } catch {}
        }
      });
    }
    sendResponse({ urls: Array.from(new Set(urls)) });
    return true;
  }
  return false;
});

void init();
