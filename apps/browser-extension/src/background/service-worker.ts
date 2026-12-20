import {
  classifyMediaUrl,
  deduplicateResources,
  detectKnownVideoPage,
  extractFilenameFromUrl,
  isSiteExcluded,
  isYouTubeHost,
  parseContentDispositionFilename,
  type DetectedResource,
} from '../shared/media-detector.js';

declare const __NOVAFETCH_STORE_COMPLIANT__: boolean;

const NATIVE_HOST_NAME = 'com.novafetch.native_host';
const STORE_COMPLIANT = typeof __NOVAFETCH_STORE_COMPLIANT__ === 'boolean' ? __NOVAFETCH_STORE_COMPLIANT__ : true;
const SETTINGS_VERSION = 3;

interface ExtensionSettings {
  settingsVersion?: number;
  mediaDetectionEnabled: boolean;
  floatingButtonEnabled: boolean;
  prefetchQualitiesEnabled: boolean;
  downloadInterceptionEnabled: boolean;
  interceptionMinSizeBytes: number;
  excludedSites: string[];
}

const DEFAULT_SETTINGS: ExtensionSettings = {
  settingsVersion: SETTINGS_VERSION,
  mediaDetectionEnabled: true,
  floatingButtonEnabled: true,
  prefetchQualitiesEnabled: true,
  // External on-demand downloader by default: leave Chrome's built-in downloader untouched unless user opts in
  downloadInterceptionEnabled: false,
  interceptionMinSizeBytes: 0,
  excludedSites: [],
};

let settingsLoaded = false;
let cachedInterceptionEnabled = DEFAULT_SETTINGS.downloadInterceptionEnabled;
const handledDownloadIds = new Set<number>();
const tabMutationQueues = new Map<number, Promise<unknown>>();
const tabGenerations = new Map<number, number>();
const tabUrlNoHash = new Map<number, string>();
const swAnalysisCache = new Map<string, { data: Record<string, unknown>; expiresAt: number }>();
const swInFlightAnalyses = new Map<string, Promise<NativeHostResponse>>();
const lastHostPrefetchAt = new Map<string, number>();
let activeSwPrefetches = 0;
let prefetchOfflineUntil = 0;

function getCachedAnalysis(url: string): Record<string, unknown> | null {
  const entry = swAnalysisCache.get(url);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    swAnalysisCache.delete(url);
    return null;
  }
  swAnalysisCache.delete(url);
  swAnalysisCache.set(url, entry);
  return entry.data;
}

function storeCachedAnalysis(url: string, data: Record<string, unknown>): void {
  if (data.skipped || data.unsupportedReason) return;
  if (swAnalysisCache.size >= 80) {
    const oldest = swAnalysisCache.keys().next().value;
    if (oldest) swAnalysisCache.delete(oldest);
  }
  swAnalysisCache.set(url, { data, expiresAt: Date.now() + 8 * 60 * 1000 });
}

function stripUrlHash(rawUrl: string): string {
  const idx = rawUrl.indexOf('#');
  return idx >= 0 ? rawUrl.slice(0, idx) : rawUrl;
}

function getTabGeneration(tabId: number): number {
  return tabGenerations.get(tabId) ?? 0;
}

function bumpTabGeneration(tabId: number): number {
  const next = getTabGeneration(tabId) + 1;
  tabGenerations.set(tabId, next);
  return next;
}

function enqueueTabOp<T>(tabId: number, op: () => Promise<T>): Promise<T> {
  const prev = tabMutationQueues.get(tabId) ?? Promise.resolve();
  const next = prev.then(op, op);
  const tracked = next.finally(() => {
    if (tabMutationQueues.get(tabId) === tracked) {
      tabMutationQueues.delete(tabId);
    }
  });
  tabMutationQueues.set(tabId, tracked);
  return next;
}

function tabStorageKey(tabId: number): string {
  return `nf_tab_media_${tabId}`;
}

async function getTabResources(tabId: number): Promise<DetectedResource[]> {
  if (tabId < 0) return [];
  try {
    const key = tabStorageKey(tabId);
    const data = await chrome.storage.session.get(key);
    return (data[key] as DetectedResource[] | undefined) ?? [];
  } catch {
    return [];
  }
}

async function setTabResourcesInternal(tabId: number, items: DetectedResource[]): Promise<DetectedResource[]> {
  if (tabId < 0) return [];
  const merged = deduplicateResources(items).slice(0, 80);
  try {
    await chrome.storage.session.set({ [tabStorageKey(tabId)]: merged });
  } catch {}
  const count = merged.length;
  try {
    await chrome.action.setBadgeText({ tabId, text: count > 0 ? String(Math.min(99, count)) : '' });
    await chrome.action.setBadgeBackgroundColor({ tabId, color: '#2563EB' });
  } catch {}
  return merged;
}

function clearTabResources(tabId: number): Promise<void> {
  if (tabId < 0) return Promise.resolve();
  bumpTabGeneration(tabId);
  return enqueueTabOp(tabId, async () => {
    try {
      await chrome.storage.session.remove(tabStorageKey(tabId));
      await chrome.action.setBadgeText({ tabId, text: '' });
    } catch {}
  });
}

function recordTabResources(
  tabId: number,
  incoming: DetectedResource[],
  expectedGeneration?: number,
): Promise<DetectedResource[]> {
  if (tabId < 0 || incoming.length === 0) return getTabResources(tabId);
  const gen = expectedGeneration ?? getTabGeneration(tabId);
  return enqueueTabOp(tabId, async () => {
    if (getTabGeneration(tabId) !== gen) {
      return getTabResources(tabId);
    }
    const existing = await getTabResources(tabId);
    return setTabResourcesInternal(tabId, [...incoming, ...existing]);
  });
}

async function getSettings(): Promise<ExtensionSettings> {
  const stored = await chrome.storage.local.get('nf_settings');
  const raw = stored.nf_settings as Partial<ExtensionSettings> | undefined;
  // Upgrade legacy v1/v2 settings so NovaFetch acts as an external downloader by default (never hijacking Chrome downloads)
  if (raw && (raw.settingsVersion ?? 1) < SETTINGS_VERSION) {
    const migrated: ExtensionSettings = {
      ...DEFAULT_SETTINGS,
      ...raw,
      settingsVersion: SETTINGS_VERSION,
      downloadInterceptionEnabled: false,
    };
    cachedInterceptionEnabled = migrated.downloadInterceptionEnabled;
    settingsLoaded = true;
    await chrome.storage.local.set({ nf_settings: migrated });
    return migrated;
  }
  const resolved: ExtensionSettings = { ...DEFAULT_SETTINGS, ...raw };
  cachedInterceptionEnabled = resolved.downloadInterceptionEnabled;
  settingsLoaded = true;
  return resolved;
}

async function saveSettings(patch: Partial<ExtensionSettings>): Promise<ExtensionSettings> {
  const cur = await getSettings();
  const next: ExtensionSettings = { ...cur, ...patch, settingsVersion: SETTINGS_VERSION };
  cachedInterceptionEnabled = next.downloadInterceptionEnabled;
  settingsLoaded = true;
  await chrome.storage.local.set({ nf_settings: next });
  return next;
}

// Hydrate cached settings immediately when service worker wakes up
void getSettings();

function makeRequestId(): string {
  return `ext-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

interface NativeHostResponse {
  protocolVersion: number;
  requestId: string;
  ok: boolean;
  data?: Record<string, unknown>;
  error?: { code: string; message: string };
}

function sendNativeCommand(
  command: string,
  payload?: Record<string, unknown>,
  idempotencyKey?: string,
  timeoutMs = 25000,
): Promise<NativeHostResponse> {
  const requestId = makeRequestId();
  const msg = {
    protocolVersion: 1,
    requestId,
    idempotencyKey,
    command,
    originExtensionId: chrome.runtime.id,
    payload,
  };

  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve({
        protocolVersion: 1,
        requestId,
        ok: false,
        error: { code: 'TIMEOUT', message: 'NovaFetch desktop did not respond in time' },
      });
    }, timeoutMs);

    try {
      chrome.runtime.sendNativeMessage(NATIVE_HOST_NAME, msg, (response) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (chrome.runtime.lastError) {
          resolve({
            protocolVersion: 1,
            requestId,
            ok: false,
            error: {
              code: 'NATIVE_HOST_ERROR',
              message: chrome.runtime.lastError.message || 'Native messaging host unreachable',
            },
          });
          return;
        }
        resolve(
          (response as NativeHostResponse) || {
            protocolVersion: 1,
            requestId,
            ok: false,
            error: { code: 'EMPTY_RESPONSE', message: 'Empty native host response' },
          },
        );
      });
    } catch (err) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        protocolVersion: 1,
        requestId,
        ok: false,
        error: { code: 'SEND_FAILED', message: err instanceof Error ? err.message : String(err) },
      });
    }
  });
}

const DYNAMIC_CS_ID = 'nf-dynamic-content';

async function syncDynamicContentScripts(): Promise<void> {
  if (!STORE_COMPLIANT || !chrome.scripting?.registerContentScripts) return;
  try {
    const perms = await chrome.permissions.getAll();
    const origins = (perms.origins ?? []).filter(
      (o) => /^https?:\/\//i.test(o) && !o.startsWith('http://127.0.0.1/') && !o.startsWith('http://localhost/'),
    );
    try {
      await chrome.scripting.unregisterContentScripts({ ids: [DYNAMIC_CS_ID] });
    } catch {}
    if (origins.length > 0) {
      await chrome.scripting.registerContentScripts([
        {
          id: DYNAMIC_CS_ID,
          matches: origins,
          js: ['content-script.js'],
          runAt: 'document_idle',
          allFrames: true,
        },
      ]);
    }
  } catch {}
}

async function injectIntoOpenTabs(): Promise<void> {
  try {
    const settings = await getSettings();
    const tabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] });
    for (const tab of tabs) {
      if (tab.id === undefined || tab.incognito || !tab.url) continue;
      if (STORE_COMPLIANT && isYouTubeHost(tab.url)) continue;
      try {
        const host = new URL(tab.url).hostname;
        if (isSiteExcluded(host, settings.excludedSites)) continue;
      } catch {}
      try {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id, allFrames: true },
          files: ['content-script.js'],
        });
      } catch {}
      const pageRes = detectKnownVideoPage(tab.url, tab.title, STORE_COMPLIANT);
      if (pageRes) {
        await recordTabResources(tab.id, [{ ...pageRes, tabId: tab.id }]);
      }
    }
  } catch {}
}

function registerContextMenus(): void {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'nf-download-link',
      title: 'Download link with NovaFetch',
      contexts: ['link'],
    });
    chrome.contextMenus.create({
      id: 'nf-download-media',
      title: 'Download media with NovaFetch (MP4)',
      contexts: ['video', 'audio'],
    });
    chrome.contextMenus.create({
      id: 'nf-analyze-page',
      title: 'Download page video with NovaFetch (MP4)',
      contexts: ['page'],
    });
    chrome.contextMenus.create({
      id: 'nf-download-selection',
      title: 'Download selected links with NovaFetch',
      contexts: ['selection'],
    });
  });
}

async function flashTabBadge(tabId: number | undefined, text: string, color: string): Promise<void> {
  if (tabId === undefined || tabId < 0) return;
  try {
    await chrome.action.setBadgeText({ tabId, text });
    await chrome.action.setBadgeBackgroundColor({ tabId, color });
    setTimeout(() => {
      void (async () => {
        const items = await getTabResources(tabId);
        try {
          await chrome.action.setBadgeText({ tabId, text: items.length > 0 ? String(Math.min(99, items.length)) : '' });
          await chrome.action.setBadgeBackgroundColor({ tabId, color: '#2563EB' });
        } catch {}
      })();
    }, 1800);
  } catch {}
}

chrome.runtime.onInstalled.addListener(() => {
  registerContextMenus();
  void getSettings();
  void syncDynamicContentScripts();
  void injectIntoOpenTabs();
});

chrome.runtime.onStartup.addListener(() => {
  registerContextMenus();
  void getSettings();
  void syncDynamicContentScripts();
  void injectIntoOpenTabs();
});

if (chrome.permissions?.onAdded) {
  chrome.permissions.onAdded.addListener(() => {
    void (async () => {
      await syncDynamicContentScripts();
      await injectIntoOpenTabs();
    })();
  });
}

if (chrome.permissions?.onRemoved) {
  chrome.permissions.onRemoved.addListener(() => {
    void syncDynamicContentScripts();
  });
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const referer =
    (info.frameUrl && /^https?:\/\//i.test(info.frameUrl) ? info.frameUrl : undefined) ??
    (tab?.url && /^https?:\/\//i.test(tab.url) ? tab.url : undefined);
  const userAgent = navigator.userAgent;

  if (info.menuItemId === 'nf-download-link' && info.linkUrl) {
    if (STORE_COMPLIANT && isYouTubeHost(info.linkUrl)) return;
    const res = await sendNativeCommand('open_download_dialog', {
      url: info.linkUrl,
      filename: extractFilenameFromUrl(info.linkUrl),
      headers: { referer, userAgent },
    });
    await flashTabBadge(tab?.id, res.ok ? '✓' : '!', res.ok ? '#16A34A' : '#DC2626');
  } else if (info.menuItemId === 'nf-download-media' && info.srcUrl) {
    const targetUrl = /^https?:\/\//i.test(info.srcUrl)
      ? info.srcUrl
      : (info.frameUrl && /^https?:\/\//i.test(info.frameUrl) ? info.frameUrl : tab?.url);
    if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) return;
    // Enforce CWS YouTube guard AFTER resolving blob: -> frameUrl/tab.url
    if (
      STORE_COMPLIANT &&
      (isYouTubeHost(targetUrl) ||
        (tab?.url && isYouTubeHost(tab.url)) ||
        (info.frameUrl && isYouTubeHost(info.frameUrl)))
    ) {
      return;
    }
    const isAudio = info.mediaType === 'audio';
    const res = await sendNativeCommand('open_download_dialog', {
      url: targetUrl,
      filename: extractFilenameFromUrl(targetUrl, tab?.title, isAudio ? 'mp3' : 'mp4'),
      qualityLabel: isAudio ? 'Audio' : 'MP4 Video',
      audioOnly: isAudio,
      headers: { referer, userAgent },
    });
    await flashTabBadge(tab?.id, res.ok ? '✓' : '!', res.ok ? '#16A34A' : '#DC2626');
  } else if (info.menuItemId === 'nf-analyze-page' && tab?.url) {
    if (STORE_COMPLIANT && isYouTubeHost(tab.url)) return;
    const pageVideo = detectKnownVideoPage(tab.url, tab.title, STORE_COMPLIANT);
    const res = await sendNativeCommand('open_download_dialog', {
      url: pageVideo?.url ?? tab.url,
      title: tab.title,
      filename: pageVideo?.filename,
      qualityLabel: 'Best MP4',
      headers: { referer, userAgent },
    });
    await flashTabBadge(tab?.id, res.ok ? '✓' : '!', res.ok ? '#16A34A' : '#DC2626');
  } else if (info.menuItemId === 'nf-download-selection' && tab?.id !== undefined) {
    try {
      const collected = new Set<string>();
      // Query ALL frames via scripting so iframe selections and single-link selections work reliably
      try {
        const frameResults = await chrome.scripting.executeScript({
          target: { tabId: tab.id, allFrames: true },
          func: () => {
            const win = window as unknown as { __nfGetSelectedLinks?: () => string[] };
            if (typeof win.__nfGetSelectedLinks === 'function') {
              return win.__nfGetSelectedLinks();
            }
            const sel = window.getSelection();
            const urls: string[] = [];
            if (sel && sel.rangeCount > 0) {
              for (let i = 0; i < sel.rangeCount; i++) {
                const range = sel.getRangeAt(i);
                const anc =
                  range.commonAncestorContainer instanceof Element
                    ? range.commonAncestorContainer
                    : range.commonAncestorContainer.parentElement;
                const a = anc?.closest('a[href]');
                if (a?.getAttribute('href')) {
                  try {
                    urls.push(new URL(a.getAttribute('href')!, window.location.href).toString());
                  } catch {}
                }
                const div = document.createElement('div');
                div.appendChild(range.cloneContents());
                div.querySelectorAll('a[href]').forEach((el) => {
                  const href = el.getAttribute('href');
                  if (href) {
                    try {
                      urls.push(new URL(href, window.location.href).toString());
                    } catch {}
                  }
                });
              }
            }
            return urls;
          },
        });
        for (const fr of frameResults) {
          if (Array.isArray(fr.result)) {
            for (const u of fr.result) {
              if (typeof u === 'string') collected.add(u);
            }
          }
        }
      } catch {
        const resp = (await chrome.tabs.sendMessage(tab.id, { type: 'NF_GET_SELECTED_LINKS' })) as { urls?: string[] };
        for (const u of resp?.urls ?? []) collected.add(u);
      }

      const eligible = Array.from(collected).filter(
        (u) => /^https?:\/\//i.test(u) && (!STORE_COMPLIANT || !isYouTubeHost(u)),
      );
      if (eligible.length === 1) {
        const res = await sendNativeCommand('open_download_dialog', {
          url: eligible[0],
          filename: extractFilenameFromUrl(eligible[0]!),
          headers: { referer, userAgent },
        });
        await flashTabBadge(tab.id, res.ok ? '✓' : '!', res.ok ? '#16A34A' : '#DC2626');
      } else if (eligible.length > 1) {
        // Batch download -> ONLY ONE batch popup window!
        const res = await sendNativeCommand('open_batch_dialog', {
          items: eligible.map((url) => ({
            url,
            filename: extractFilenameFromUrl(url),
            headers: { referer, userAgent },
          })),
        });
        await flashTabBadge(tab.id, res.ok ? '✓' : '!', res.ok ? '#16A34A' : '#DC2626');
      }
    } catch {}
  }
});

function parseTotalSizeFromHeaders(headers: chrome.webRequest.HttpHeader[] | undefined): number | undefined {
  if (!headers) return undefined;
  const rangeHeader = headers.find((h) => h.name.toLowerCase() === 'content-range')?.value;
  if (rangeHeader) {
    const match = rangeHeader.match(/\/(\d+)$/);
    if (match?.[1]) {
      const total = Number(match[1]);
      if (Number.isFinite(total) && total > 0) return total;
    }
  }
  const lenHeader = headers.find((h) => h.name.toLowerCase() === 'content-length')?.value;
  if (lenHeader && /^\d+$/.test(lenHeader)) {
    const total = Number(lenHeader);
    if (Number.isFinite(total) && total > 0) return total;
  }
  return undefined;
}

// --- Network Observation (non-blocking MV3 webRequest) ---
chrome.webRequest.onHeadersReceived.addListener(
  (details) => {
    if (details.tabId < 0) return undefined;
    // Ignore CORS preflights, redirects (301/302/307), and error responses (403/404/5xx)
    if (details.method !== 'GET' || details.statusCode < 200 || details.statusCode >= 300) {
      return undefined;
    }
    const gen = getTabGeneration(details.tabId);
    void (async () => {
      try {
        const tab = await chrome.tabs.get(details.tabId);
        if (tab.incognito) return;
        const settings = await getSettings();
        if (!settings.mediaDetectionEnabled) return;
        const pageHost = tab.url ? new URL(tab.url).hostname : '';
        if (pageHost && isSiteExcluded(pageHost, settings.excludedSites)) return;
        if (STORE_COMPLIANT && pageHost && isYouTubeHost(pageHost)) return;

        const mimeHeader = details.responseHeaders?.find((h) => h.name.toLowerCase() === 'content-type')?.value;
        const dispHeader = details.responseHeaders?.find((h) => h.name.toLowerCase() === 'content-disposition')?.value;
        const sizeBytes = parseTotalSizeFromHeaders(details.responseHeaders);

        const defaultKind = details.type === 'media' ? 'video' : undefined;
        const classified = classifyMediaUrl(details.url, mimeHeader, STORE_COMPLIANT, {
          contentDisposition: dispHeader,
          defaultKind,
        });
        if (!classified.eligible || !classified.kind) return;

        if (classified.kind !== 'stream' && sizeBytes !== undefined && sizeBytes < 15 * 1024) return;

        const dispName = parseContentDispositionFilename(dispHeader);
        const defaultExt = classified.kind === 'video' ? 'mp4' : classified.kind === 'audio' ? 'mp3' : undefined;
        const docUrl = (details as chrome.webRequest.OnHeadersReceivedDetails & { documentUrl?: string }).documentUrl;
        const frameReferer =
          (docUrl && /^https?:\/\//i.test(docUrl) ? docUrl : undefined) ??
          (details.initiator && /^https?:\/\//i.test(details.initiator) ? details.initiator : undefined) ??
          tab.url;

        await recordTabResources(
          details.tabId,
          [
            {
              id: `net-${details.requestId}`,
              url: details.url,
              filename: dispName || extractFilenameFromUrl(details.url, tab.title, defaultExt),
              kind: classified.kind,
              mimeType: mimeHeader?.split(';')[0]?.trim(),
              sizeBytes,
              source: 'network',
              referer: frameReferer,
              tabId: details.tabId,
              frameId: details.frameId,
              detectedAt: Date.now(),
            },
          ],
          gen,
        );
      } catch {}
    })();
    return undefined;
  },
  { urls: ['<all_urls>'] },
  ['responseHeaders'],
);

chrome.tabs.onRemoved.addListener((tabId) => {
  tabUrlNoHash.delete(tabId);
  tabGenerations.delete(tabId);
  void clearTabResources(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.url) {
    const prevNoHash = tabUrlNoHash.get(tabId);
    const nextNoHash = stripUrlHash(changeInfo.url);
    if (prevNoHash === nextNoHash) {
      // Pure #hash anchor jump — do NOT wipe detected media
      return;
    }
    tabUrlNoHash.set(tabId, nextNoHash);
    void (async () => {
      await clearTabResources(tabId);
      const settings = await getSettings();
      try {
        const host = new URL(changeInfo.url!).hostname;
        if (isSiteExcluded(host, settings.excludedSites)) return;
      } catch {}
      const pageRes = detectKnownVideoPage(changeInfo.url!, tab.title, STORE_COMPLIANT);
      if (pageRes) {
        await recordTabResources(tabId, [{ ...pageRes, tabId }]);
      }
    })();
  } else if (changeInfo.status === 'loading' && tab.url && !changeInfo.url) {
    // Same-URL page reload (F5) -> clear stale signed/expiring streams
    const nextNoHash = stripUrlHash(tab.url);
    tabUrlNoHash.set(tabId, nextNoHash);
    void (async () => {
      await clearTabResources(tabId);
      const settings = await getSettings();
      try {
        const host = new URL(tab.url!).hostname;
        if (isSiteExcluded(host, settings.excludedSites)) return;
      } catch {}
      const pageRes = detectKnownVideoPage(tab.url!, tab.title, STORE_COMPLIANT);
      if (pageRes) {
        await recordTabResources(tabId, [{ ...pageRes, tabId }]);
      }
    })();
  } else if (changeInfo.title && tab.url) {
    void (async () => {
      const settings = await getSettings();
      try {
        const host = new URL(tab.url!).hostname;
        if (isSiteExcluded(host, settings.excludedSites)) return;
      } catch {}
      const pageRes = detectKnownVideoPage(tab.url!, changeInfo.title, STORE_COMPLIANT);
      if (pageRes) {
        await recordTabResources(tabId, [{ ...pageRes, tabId }]);
      }
    })();
  }
});

async function scanTabNow(tabId: number): Promise<DetectedResource[]> {
  let tab: chrome.tabs.Tab;
  try {
    tab = await chrome.tabs.get(tabId);
  } catch {
    return getTabResources(tabId);
  }

  if (tab.incognito || !tab.url || !/^https?:\/\//i.test(tab.url)) {
    return getTabResources(tabId);
  }

  const settings = await getSettings();
  try {
    const host = new URL(tab.url).hostname;
    if (isSiteExcluded(host, settings.excludedSites)) {
      await clearTabResources(tabId);
      return [];
    }
  } catch {}

  const gen = getTabGeneration(tabId);
  const collected: DetectedResource[] = [];

  const knownPage = detectKnownVideoPage(tab.url, tab.title, STORE_COMPLIANT);
  if (knownPage) {
    collected.push({ ...knownPage, tabId });
  }

  if (!STORE_COMPLIANT || !isYouTubeHost(tab.url)) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId, allFrames: true },
        files: ['content-script.js'],
      });
    } catch {}

    // Collect media from EVERY frame (top frame + embedded video iframes) without multi-frame sendMessage race
    try {
      const frameResults = await chrome.scripting.executeScript({
        target: { tabId, allFrames: true },
        func: () => {
          const win = window as unknown as { __nfCollectMedia?: () => DetectedResource[] };
          return typeof win.__nfCollectMedia === 'function' ? win.__nfCollectMedia() : [];
        },
      });
      for (const fr of frameResults) {
        if (Array.isArray(fr.result)) {
          for (const r of fr.result as DetectedResource[]) {
            collected.push({ ...r, tabId, frameId: fr.frameId });
          }
        }
      }
    } catch {
      try {
        const resp = (await chrome.tabs.sendMessage(tabId, { type: 'NF_RESCAN_PAGE' })) as
          | { ok?: boolean; resources?: DetectedResource[] }
          | undefined;
        if (resp?.resources) {
          for (const r of resp.resources) {
            collected.push({ ...r, tabId });
          }
        }
      } catch {}
    }
  }

  if (collected.length > 0) {
    return recordTabResources(tabId, collected, gen);
  }
  return getTabResources(tabId);
}

const SKIP_HANDOVER_MIMES = new Set([
  'application/x-chrome-extension',
  'application/x-xpinstall',
  'application/crx',
]);

// --- Optional Opt-In Browser Download Handover (OFF by default; NovaFetch runs as an external downloader) ---
chrome.downloads.onCreated.addListener((item) => {
  // Fast path: when opt-in handover is OFF, never pause or touch Chrome's normal downloads
  if (settingsLoaded && !cachedInterceptionEnabled) return;
  if (handledDownloadIds.has(item.id)) return;
  handledDownloadIds.add(item.id);
  setTimeout(() => handledDownloadIds.delete(item.id), 30000);

  if (item.incognito || item.byExtensionId || item.state === 'complete') return;
  if (item.mime && SKIP_HANDOVER_MIMES.has(item.mime.toLowerCase())) return;
  const targetUrl = item.finalUrl || item.url;
  if (!targetUrl || !/^(https?|ftp):\/\//i.test(targetUrl)) return;
  if (STORE_COMPLIANT && isYouTubeHost(targetUrl)) return;

  // Only pause immediately on tick 0 if we already know the user explicitly opted in
  const prePausePromise =
    settingsLoaded && cachedInterceptionEnabled
      ? chrome.downloads.pause(item.id).then(() => true).catch(() => false)
      : Promise.resolve(false);

  void (async () => {
    let paused = await prePausePromise;
    const settings = await getSettings();

    const shouldResumeAndSkip = async () => {
      if (paused) {
        try {
          await chrome.downloads.resume(item.id);
        } catch {}
      }
    };

    if (!settings.downloadInterceptionEnabled) {
      await shouldResumeAndSkip();
      return;
    }

    // Re-query download item to get fresh state, filename, and totalBytes
    let freshItem = item;
    try {
      const [found] = await chrome.downloads.search({ id: item.id });
      if (found) freshItem = found;
    } catch {}

    // Never hijack or delete a download that already finished before SW woke up
    if (freshItem.state === 'complete' || freshItem.state === 'interrupted') {
      return;
    }

    if (!paused) {
      paused = await chrome.downloads.pause(item.id).then(() => true).catch(() => false);
    }

    const effectiveUrl = freshItem.finalUrl || freshItem.url || targetUrl;
    try {
      const host = new URL(effectiveUrl).hostname;
      if (isSiteExcluded(host, settings.excludedSites)) {
        await shouldResumeAndSkip();
        return;
      }
    } catch {
      await shouldResumeAndSkip();
      return;
    }

    if (
      settings.interceptionMinSizeBytes > 0 &&
      freshItem.totalBytes > 0 &&
      freshItem.totalBytes < settings.interceptionMinSizeBytes
    ) {
      await shouldResumeAndSkip();
      return;
    }

    const baseName = freshItem.filename ? freshItem.filename.split(/[/\\]/).pop() : undefined;
    // Durably enqueue and verify source handling in NovaFetch BEFORE cancelling Chrome's download
    const resp = await sendNativeCommand(
      'enqueue_download',
      {
        url: effectiveUrl,
        filename: baseName || extractFilenameFromUrl(effectiveUrl),
        engine: 'auto',
        startImmediately: true,
        deferAnalysis: false,
        showPopup: true,
        headers: {
          referer: freshItem.referrer || undefined,
          userAgent: navigator.userAgent,
        },
      },
      `chrome-handover-${item.id}`,
      15000,
    );

    if (resp.ok && resp.data?.accepted === true) {
      try {
        const [latest] = await chrome.downloads.search({ id: item.id });
        // Only cancel an in-progress download; never delete an already-completed user file
        if (latest && latest.state === 'in_progress') {
          await chrome.downloads.cancel(item.id).catch(() => {});
          await chrome.downloads.erase({ id: item.id }).catch(() => {});
        }
      } catch {}
    } else {
      // Desktop offline, auth-required, or rejected -> safely resume Chrome's built-in download
      await shouldResumeAndSkip();
    }
  })();
});

// --- Messages from Popup and Content Script ---
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  void (async () => {
    try {
      const msg = message as Record<string, unknown>;
      switch (msg.type) {
        case 'CONTENT_MEDIA_FOUND': {
          const tabId = sender.tab?.id;
          if (tabId === undefined || sender.tab?.incognito) {
            sendResponse({ ok: true });
            return;
          }
          const gen = getTabGeneration(tabId);
          const settings = await getSettings();
          if (!settings.mediaDetectionEnabled) {
            sendResponse({ ok: true, resources: [] });
            return;
          }
          if (sender.tab?.url) {
            try {
              const host = new URL(sender.tab.url).hostname;
              if (isSiteExcluded(host, settings.excludedSites)) {
                sendResponse({ ok: true, resources: [] });
                return;
              }
            } catch {}
          }
          const items = (msg.resources as DetectedResource[] | undefined) ?? [];
          const accepted: DetectedResource[] = [];
          for (const item of items) {
            if (item.source === 'page') {
              if (!STORE_COMPLIANT || !isYouTubeHost(item.url)) {
                accepted.push({ ...item, tabId, frameId: sender.frameId, detectedAt: Date.now() });
              }
              continue;
            }
            const check = classifyMediaUrl(item.url, item.mimeType, STORE_COMPLIANT, {
              defaultKind: item.source === 'dom' ? item.kind : undefined,
            });
            if (check.eligible && check.kind) {
              accepted.push({
                ...item,
                kind: check.kind,
                tabId,
                frameId: sender.frameId,
                detectedAt: Date.now(),
              });
            }
          }
          const resources = await recordTabResources(tabId, accepted, gen);
          sendResponse({ ok: true, resources });
          return;
        }

        case 'GET_TAB_MEDIA': {
          const tabId = Number(msg.tabId);
          sendResponse({
            ok: true,
            resources: await getTabResources(tabId),
            storeCompliant: STORE_COMPLIANT,
          });
          return;
        }

        case 'SCAN_TAB_NOW': {
          const tabId = Number(msg.tabId);
          const resources = await scanTabNow(tabId);
          sendResponse({
            ok: true,
            resources,
            storeCompliant: STORE_COMPLIANT,
          });
          return;
        }

        case 'PING_DESKTOP': {
          const res = await sendNativeCommand('ping', undefined, undefined, 2500);
          sendResponse(res);
          return;
        }

        case 'OPEN_DESKTOP': {
          const res = await sendNativeCommand('open_app', undefined, undefined, 14000);
          sendResponse(res);
          return;
        }

        case 'ANALYZE_MEDIA': {
          const url = String(msg.url ?? '');
          if (STORE_COMPLIANT && isYouTubeHost(url)) {
            sendResponse({
              ok: false,
              error: { code: 'POLICY_EXCLUDED', message: 'YouTube downloading is disabled in the Chrome Web Store build.' },
            });
            return;
          }
          const cached = getCachedAnalysis(url);
          if (cached) {
            sendResponse({ protocolVersion: 1, requestId: 'sw-cache', ok: true, data: cached });
            return;
          }
          const existing = swInFlightAnalyses.get(url);
          if (existing) {
            const joined = await existing;
            if (joined.ok && joined.data && !joined.data.skipped) {
              sendResponse(joined);
              return;
            }
          }
          const pending = sendNativeCommand(
            'analyze_url',
            {
              url,
              headers: {
                referer: msg.referer ? String(msg.referer) : undefined,
                userAgent: navigator.userAgent,
              },
            },
            undefined,
            30000,
          ).finally(() => {
            if (swInFlightAnalyses.get(url) === pending) {
              swInFlightAnalyses.delete(url);
            }
          });
          swInFlightAnalyses.set(url, pending);
          const res = await pending;
          if (res.ok && res.data) {
            prefetchOfflineUntil = 0;
            storeCachedAnalysis(url, res.data);
          }
          sendResponse(res);
          return;
        }

        case 'PREFETCH_MEDIA': {
          const url = String(msg.url ?? '');
          const settings = await getSettings();
          if (!settings.prefetchQualitiesEnabled || !url || !/^https?:\/\//i.test(url)) {
            sendResponse({ ok: false, skipped: true });
            return;
          }
          if (STORE_COMPLIANT && isYouTubeHost(url)) {
            sendResponse({ ok: false, skipped: true });
            return;
          }
          const cached = getCachedAnalysis(url);
          if (cached) {
            sendResponse({ ok: true, data: cached, cached: true });
            return;
          }
          if (swInFlightAnalyses.has(url)) {
            sendResponse({ ok: false, skipped: true });
            return;
          }
          const now = Date.now();
          if (now < prefetchOfflineUntil || activeSwPrefetches >= 1) {
            sendResponse({ ok: false, skipped: true });
            return;
          }
          let host = '';
          try {
            host = new URL(url).hostname.toLowerCase();
          } catch {
            sendResponse({ ok: false, skipped: true });
            return;
          }
          if (now - (lastHostPrefetchAt.get(host) ?? 0) < 2500) {
            sendResponse({ ok: false, skipped: true });
            return;
          }

          activeSwPrefetches += 1;
          lastHostPrefetchAt.set(host, now);
          const pending = sendNativeCommand(
            'analyze_url',
            {
              url,
              prefetch: true,
              headers: {
                referer: msg.referer ? String(msg.referer) : undefined,
                userAgent: navigator.userAgent,
              },
            },
            undefined,
            25000,
          ).finally(() => {
            activeSwPrefetches = Math.max(0, activeSwPrefetches - 1);
            if (swInFlightAnalyses.get(url) === pending) {
              swInFlightAnalyses.delete(url);
            }
          });
          swInFlightAnalyses.set(url, pending);

          const res = await pending;
          if (res.ok && res.data && !res.data.skipped) {
            prefetchOfflineUntil = 0;
            storeCachedAnalysis(url, res.data);
            sendResponse({ ok: true, data: res.data });
            return;
          }
          if (!res.ok && (res.error?.code === 'DESKTOP_OFFLINE' || res.error?.code === 'NATIVE_HOST_ERROR')) {
            prefetchOfflineUntil = Date.now() + 45_000;
          }
          sendResponse({ ok: false, skipped: true });
          return;
        }

        case 'OPEN_DOWNLOAD_DIALOG': {
          const url = String(msg.url ?? '');
          if (STORE_COMPLIANT && isYouTubeHost(url)) {
            sendResponse({
              ok: false,
              error: { code: 'POLICY_EXCLUDED', message: 'YouTube downloading is disabled in the Chrome Web Store build.' },
            });
            return;
          }
          const clickKey = typeof msg.idempotencyKey === 'string' ? msg.idempotencyKey : undefined;
          const res = await sendNativeCommand(
            'open_download_dialog',
            {
              url,
              title: msg.title ? String(msg.title) : undefined,
              filename: msg.filename ? String(msg.filename) : undefined,
              qualityLabel: msg.qualityLabel ? String(msg.qualityLabel) : undefined,
              formatId: msg.formatId ? String(msg.formatId) : undefined,
              audioFormatId: msg.audioFormatId ? String(msg.audioFormatId) : undefined,
              audioOnly: typeof msg.audioOnly === 'boolean' ? msg.audioOnly : undefined,
              fileSizeBytes: typeof msg.fileSizeBytes === 'number' ? msg.fileSizeBytes : undefined,
              thumbnail: msg.thumbnail ? String(msg.thumbnail) : undefined,
              headers: {
                referer: msg.referer ? String(msg.referer) : undefined,
                userAgent: navigator.userAgent,
              },
            },
            clickKey,
            15000,
          );
          sendResponse(res);
          return;
        }

        case 'OPEN_BATCH_DIALOG': {
          const rawItems = (msg.items as Array<{ url: string; filename?: string; sizeBytes?: number }> | undefined) ?? [];
          const eligible = rawItems.filter(
            (it) => /^https?:\/\//i.test(it.url) && (!STORE_COMPLIANT || !isYouTubeHost(it.url)),
          );
          const referer = msg.referer ? String(msg.referer) : undefined;
          const res = await sendNativeCommand(
            'open_batch_dialog',
            {
              items: eligible.map((it) => ({
                url: it.url,
                filename: it.filename,
                fileSizeBytes: it.sizeBytes,
                headers: { referer, userAgent: navigator.userAgent },
              })),
            },
            undefined,
            15000,
          );
          sendResponse(res);
          return;
        }

        case 'SEND_DOWNLOAD': {
          const url = String(msg.url ?? '');
          if (STORE_COMPLIANT && isYouTubeHost(url)) {
            sendResponse({
              ok: false,
              error: { code: 'POLICY_EXCLUDED', message: 'YouTube downloading is disabled in the Chrome Web Store extension build.' },
            });
            return;
          }
          const res = await sendNativeCommand(
            'enqueue_download',
            {
              url,
              filename: msg.filename ? String(msg.filename) : undefined,
              engine: 'auto',
              startImmediately: true,
              deferAnalysis: true,
              headers: {
                referer: msg.referer ? String(msg.referer) : undefined,
                userAgent: navigator.userAgent,
              },
            },
            undefined,
            25000,
          );
          sendResponse(res);
          return;
        }

        case 'SEND_BATCH': {
          const urls = ((msg.urls as string[] | undefined) ?? []).filter(
            (u) => /^https?:\/\//i.test(u) && (!STORE_COMPLIANT || !isYouTubeHost(u)),
          );
          const referer = msg.referer ? String(msg.referer) : undefined;
          const res = await sendNativeCommand(
            'enqueue_batch',
            {
              items: urls.map((url) => ({
                url,
                engine: 'auto',
                startImmediately: true,
                deferAnalysis: true,
                headers: { referer, userAgent: navigator.userAgent },
              })),
            },
            undefined,
            25000,
          );
          sendResponse(res);
          return;
        }

        case 'GET_SETTINGS': {
          sendResponse({ ok: true, settings: await getSettings() });
          return;
        }

        case 'UPDATE_SETTINGS': {
          const updated = await saveSettings((msg.patch as Partial<ExtensionSettings>) ?? {});
          sendResponse({ ok: true, settings: updated });
          return;
        }

        case 'TOGGLE_SITE_EXCLUSION': {
          const host = String(msg.host ?? '').trim().toLowerCase().replace(/^www\./, '');
          if (!host || !host.includes('.')) {
            sendResponse({ ok: false, error: { code: 'INVALID_HOST', message: 'Invalid website hostname' } });
            return;
          }
          const cur = await getSettings();
          const exists = cur.excludedSites.includes(host);
          const nextList = exists
            ? cur.excludedSites.filter((h) => h !== host)
            : [...cur.excludedSites, host];
          const updated = await saveSettings({ excludedSites: nextList });
          if (!exists) {
            // Clear detected resources for tabs matching the newly excluded site
            try {
              const tabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] });
              for (const t of tabs) {
                if (t.id !== undefined && t.url) {
                  try {
                    const th = new URL(t.url).hostname;
                    if (isSiteExcluded(th, [host])) {
                      await clearTabResources(t.id);
                    }
                  } catch {}
                }
              }
            } catch {}
          }
          sendResponse({ ok: true, excluded: !exists, settings: updated });
          return;
        }

        default:
          sendResponse({ ok: false, error: { code: 'UNKNOWN_MSG', message: 'Unknown extension message' } });
      }
    } catch (err) {
      sendResponse({ ok: false, error: { code: 'INTERNAL', message: err instanceof Error ? err.message : String(err) } });
    }
  })();
  return true;
});
