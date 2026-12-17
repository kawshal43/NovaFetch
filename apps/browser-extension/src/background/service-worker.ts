import {
  classifyMediaUrl,
  deduplicateResources,
  extractFilenameFromUrl,
  isSiteExcluded,
  isYouTubeHost,
  type DetectedResource,
} from '../shared/media-detector.js';

declare const __NOVAFETCH_STORE_COMPLIANT__: boolean;

const NATIVE_HOST_NAME = 'com.novafetch.native_host';
const STORE_COMPLIANT = typeof __NOVAFETCH_STORE_COMPLIANT__ === 'boolean' ? __NOVAFETCH_STORE_COMPLIANT__ : true;

interface ExtensionSettings {
  mediaDetectionEnabled: boolean;
  floatingButtonEnabled: boolean;
  downloadInterceptionEnabled: boolean;
  interceptionMinSizeBytes: number;
  excludedSites: string[];
}

const DEFAULT_SETTINGS: ExtensionSettings = {
  mediaDetectionEnabled: true,
  floatingButtonEnabled: true,
  downloadInterceptionEnabled: false,
  interceptionMinSizeBytes: 1024 * 1024,
  excludedSites: [],
};

// Ephemeral per-tab detected media store (cleared automatically on tab close/navigation)
const tabMedia = new Map<number, DetectedResource[]>();
const handledDownloadIds = new Set<number>();

async function getSettings(): Promise<ExtensionSettings> {
  const stored = await chrome.storage.local.get('nf_settings');
  return { ...DEFAULT_SETTINGS, ...(stored.nf_settings as Partial<ExtensionSettings> | undefined) };
}

async function saveSettings(patch: Partial<ExtensionSettings>): Promise<ExtensionSettings> {
  const cur = await getSettings();
  const next = { ...cur, ...patch };
  await chrome.storage.local.set({ nf_settings: next });
  return next;
}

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
  timeoutMs = 5500,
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

function recordTabResource(tabId: number, res: DetectedResource): void {
  if (tabId < 0) return;
  const existing = tabMedia.get(tabId) ?? [];
  const merged = deduplicateResources([res, ...existing]).slice(0, 80);
  tabMedia.set(tabId, merged);
  const count = merged.length;
  void chrome.action.setBadgeText({ tabId, text: count > 0 ? String(Math.min(99, count)) : '' });
  void chrome.action.setBadgeBackgroundColor({ tabId, color: '#2563EB' });
}

// --- Context Menus ---
function registerContextMenus(): void {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'nf-download-link',
      title: 'Download link with NovaFetch',
      contexts: ['link'],
    });
    chrome.contextMenus.create({
      id: 'nf-download-media',
      title: 'Download media with NovaFetch',
      contexts: ['video', 'audio'],
    });
    chrome.contextMenus.create({
      id: 'nf-analyze-page',
      title: 'Analyze this page with NovaFetch',
      contexts: ['page'],
    });
    chrome.contextMenus.create({
      id: 'nf-download-selection',
      title: 'Download eligible selected links with NovaFetch',
      contexts: ['selection'],
    });
  });
}

chrome.runtime.onInstalled.addListener(() => {
  registerContextMenus();
});

chrome.runtime.onStartup.addListener(() => {
  registerContextMenus();
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const referer = tab?.url && /^https?:\/\//i.test(tab.url) ? tab.url : undefined;
  const userAgent = navigator.userAgent;

  if (info.menuItemId === 'nf-download-link' && info.linkUrl) {
    if (STORE_COMPLIANT && isYouTubeHost(info.linkUrl)) return;
    await sendNativeCommand('enqueue_download', {
      url: info.linkUrl,
      engine: 'auto',
      startImmediately: true,
      headers: { referer, userAgent },
    });
  } else if (info.menuItemId === 'nf-download-media' && info.srcUrl) {
    if (STORE_COMPLIANT && isYouTubeHost(info.srcUrl)) return;
    if (!/^https?:\/\//i.test(info.srcUrl)) return;
    await sendNativeCommand('enqueue_download', {
      url: info.srcUrl,
      engine: 'auto',
      startImmediately: true,
      headers: { referer, userAgent },
    });
  } else if (info.menuItemId === 'nf-analyze-page' && tab?.url) {
    if (STORE_COMPLIANT && isYouTubeHost(tab.url)) return;
    await sendNativeCommand('open_app');
    await sendNativeCommand('enqueue_download', {
      url: tab.url,
      engine: 'auto',
      startImmediately: false,
      headers: { referer, userAgent },
    });
  } else if (info.menuItemId === 'nf-download-selection' && tab?.id !== undefined) {
    try {
      const resp = (await chrome.tabs.sendMessage(tab.id, { type: 'NF_GET_SELECTED_LINKS' })) as { urls?: string[] };
      const eligible = (resp?.urls ?? []).filter((u) => /^https?:\/\//i.test(u) && (!STORE_COMPLIANT || !isYouTubeHost(u)));
      if (eligible.length > 0) {
        await sendNativeCommand('enqueue_batch', {
          items: eligible.map((url) => ({ url, engine: 'auto', startImmediately: true, headers: { referer, userAgent } })),
        });
      }
    } catch {
      // Tab may not have content script injected
    }
  }
});

// --- Permitted Network Observation (non-blocking MV3 webRequest) ---
chrome.webRequest.onHeadersReceived.addListener(
  (details) => {
    if (details.tabId < 0) return undefined;
    void (async () => {
      try {
        const tab = await chrome.tabs.get(details.tabId);
        // Privacy rule: do not monitor incognito browsing by default
        if (tab.incognito) return;
        const settings = await getSettings();
        if (!settings.mediaDetectionEnabled) return;
        const pageHost = tab.url ? new URL(tab.url).hostname : '';
        if (pageHost && isSiteExcluded(pageHost, settings.excludedSites)) return;
        if (STORE_COMPLIANT && pageHost && isYouTubeHost(pageHost)) return;

        const mimeHeader = details.responseHeaders?.find((h) => h.name.toLowerCase() === 'content-type')?.value;
        const lenHeader = details.responseHeaders?.find((h) => h.name.toLowerCase() === 'content-length')?.value;
        const sizeBytes = lenHeader && /^\d+$/.test(lenHeader) ? Number(lenHeader) : undefined;

        const classified = classifyMediaUrl(details.url, mimeHeader, STORE_COMPLIANT);
        if (!classified.eligible || !classified.kind) return;

        // Filter out tiny audio/video probes (< 15 KB) except playlists/manifests
        if (classified.kind !== 'stream' && sizeBytes !== undefined && sizeBytes < 15 * 1024) return;

        recordTabResource(details.tabId, {
          id: `net-${details.requestId}`,
          url: details.url,
          filename: extractFilenameFromUrl(details.url),
          kind: classified.kind,
          mimeType: mimeHeader?.split(';')[0]?.trim(),
          sizeBytes,
          source: 'network',
          referer: tab.url,
          tabId: details.tabId,
          frameId: details.frameId,
          detectedAt: Date.now(),
        });
      } catch {
        // Ignore closed tabs or restricted origins
      }
    })();
    return undefined;
  },
  { urls: ['<all_urls>'] },
  ['responseHeaders'],
);

// Clear temporary per-tab data when tab closes or navigates
chrome.tabs.onRemoved.addListener((tabId) => {
  tabMedia.delete(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === 'loading' && changeInfo.url) {
    tabMedia.delete(tabId);
    void chrome.action.setBadgeText({ tabId, text: '' });
  }
});

// --- Opt-in Safe MV3 Browser Download Handover ---
chrome.downloads.onCreated.addListener((item) => {
  if (handledDownloadIds.has(item.id)) return;
  handledDownloadIds.add(item.id);
  setTimeout(() => handledDownloadIds.delete(item.id), 30000);

  void (async () => {
    const settings = await getSettings();
    if (!settings.downloadInterceptionEnabled) return;

    // Never intercept incognito, extension-initiated, blob:, data:, or browser-internal downloads
    if (item.incognito) return;
    if (item.byExtensionId) return;
    const targetUrl = item.finalUrl || item.url;
    if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) return;
    if (STORE_COMPLIANT && isYouTubeHost(targetUrl)) return;

    try {
      const host = new URL(targetUrl).hostname;
      if (isSiteExcluded(host, settings.excludedSites)) return;
    } catch {
      return;
    }

    // Skip tiny files that complete faster than handover roundtrip
    if (item.totalBytes > 0 && item.totalBytes < settings.interceptionMinSizeBytes) {
      return;
    }

    // Pause browser download while handing over to NovaFetch desktop
    try {
      await chrome.downloads.pause(item.id);
    } catch {
      // Download already finished or cannot be paused; never interfere
      return;
    }

    const resp = await sendNativeCommand(
      'enqueue_download',
      {
        url: targetUrl,
        filename: item.filename ? item.filename.split(/[/\\]/).pop() : undefined,
        engine: 'auto',
        startImmediately: true,
        headers: {
          referer: item.referrer || undefined,
          userAgent: navigator.userAgent,
        },
      },
      `chrome-handover-${item.id}-${Date.now()}`,
      4500,
    );

    if (resp.ok && resp.data?.accepted === true) {
      // Desktop durably accepted the job -> safely cancel & erase browser entry
      try {
        await chrome.downloads.cancel(item.id);
        await chrome.downloads.erase({ id: item.id });
      } catch {}
    } else {
      // Desktop offline, rejected, or timed out -> ALWAYS resume native browser download
      try {
        await chrome.downloads.resume(item.id);
      } catch {}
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
          const items = (msg.resources as DetectedResource[] | undefined) ?? [];
          for (const item of items) {
            const check = classifyMediaUrl(item.url, item.mimeType, STORE_COMPLIANT);
            if (check.eligible && check.kind) {
              recordTabResource(tabId, {
                ...item,
                kind: check.kind,
                tabId,
                frameId: sender.frameId,
                detectedAt: Date.now(),
              });
            }
          }
          sendResponse({ ok: true, resources: tabMedia.get(tabId) ?? [] });
          return;
        }

        case 'GET_TAB_MEDIA': {
          const tabId = Number(msg.tabId);
          sendResponse({
            ok: true,
            resources: tabMedia.get(tabId) ?? [],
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
          const res = await sendNativeCommand('open_app', undefined, undefined, 6000);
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
          const res = await sendNativeCommand('enqueue_download', {
            url,
            filename: msg.filename ? String(msg.filename) : undefined,
            engine: 'auto',
            startImmediately: true,
            headers: {
              referer: msg.referer ? String(msg.referer) : undefined,
              userAgent: navigator.userAgent,
            },
          });
          sendResponse(res);
          return;
        }

        case 'SEND_BATCH': {
          const urls = ((msg.urls as string[] | undefined) ?? []).filter(
            (u) => /^https?:\/\//i.test(u) && (!STORE_COMPLIANT || !isYouTubeHost(u)),
          );
          const referer = msg.referer ? String(msg.referer) : undefined;
          const res = await sendNativeCommand('enqueue_batch', {
            items: urls.map((url) => ({
              url,
              engine: 'auto',
              startImmediately: true,
              headers: { referer, userAgent: navigator.userAgent },
            })),
          });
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
          const cur = await getSettings();
          const exists = cur.excludedSites.includes(host);
          const nextList = exists
            ? cur.excludedSites.filter((h) => h !== host)
            : [...cur.excludedSites, host];
          const updated = await saveSettings({ excludedSites: nextList });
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
