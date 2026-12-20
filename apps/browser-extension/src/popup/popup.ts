import { formatBytesShort, isYouTubeHost, type DetectedResource } from '../shared/media-detector.js';

let currentTabId: number | null = null;
let currentTabUrl = '';
let currentHost = '';
let currentResources: DetectedResource[] = [];

const elSite = document.getElementById('current-site')!;
const elStatus = document.getElementById('desktop-status')!;
const elListVideo = document.getElementById('list-video')!;
const elListAudio = document.getElementById('list-audio')!;
const elListFile = document.getElementById('list-file')!;
const elCountVideo = document.getElementById('count-video')!;
const elCountAudio = document.getElementById('count-audio')!;
const elCountFile = document.getElementById('count-file')!;
const elBtnDownloadAll = document.getElementById('btn-download-all') as HTMLButtonElement;
const elBtnRescan = document.getElementById('btn-rescan') as HTMLButtonElement;
const elPermBanner = document.getElementById('permission-banner')!;
const elPolicyBanner = document.getElementById('policy-banner')!;
const elChkFloating = document.getElementById('chk-floating') as HTMLInputElement;
const elChkPrefetch = document.getElementById('chk-prefetch') as HTMLInputElement;
const elChkHandover = document.getElementById('chk-handover') as HTMLInputElement;
const elBtnExclude = document.getElementById('btn-exclude-site') as HTMLButtonElement;

function renderList(container: HTMLElement, items: DetectedResource[], emptyText: string): void {
  container.innerHTML = '';
  if (items.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'nf-empty';
    empty.textContent = emptyText;
    container.appendChild(empty);
    return;
  }

  for (const item of items) {
    const row = document.createElement('div');
    row.className = 'nf-item';

    const info = document.createElement('div');
    info.className = 'nf-item-info';

    const name = document.createElement('div');
    name.className = 'nf-item-name';
    name.textContent = item.filename;
    name.title = item.url;

    const meta = document.createElement('div');
    meta.className = 'nf-item-meta';
    const sourceLabel = item.source === 'page' ? 'Page Video' : item.source;
    const sizeLabel =
      item.sizeBytes && item.sizeBytes > 0
        ? formatBytesShort(item.sizeBytes)
        : item.kind === 'video' || item.kind === 'stream'
          ? 'Auto MP4'
          : 'Direct';
    meta.textContent = `${item.kind.toUpperCase()} · ${sizeLabel} · ${sourceLabel}`;

    info.appendChild(name);
    info.appendChild(meta);

    const btn = document.createElement('button');
    btn.className = 'nf-btn nf-btn-primary nf-btn-xs';
    btn.textContent = 'Download';
    btn.addEventListener('click', () => {
      void (async () => {
        btn.disabled = true;
        btn.textContent = 'Sending...';
        try {
          const resp = (await chrome.runtime.sendMessage({
            type: 'OPEN_DOWNLOAD_DIALOG',
            url: item.url,
            filename: item.filename,
            qualityLabel: item.kind === 'video' || item.kind === 'stream' ? 'Auto MP4' : item.kind.toUpperCase(),
            audioOnly: item.kind === 'audio',
            fileSizeBytes: item.sizeBytes,
            referer: item.referer || currentTabUrl,
            idempotencyKey: `popup-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          })) as { ok?: boolean; error?: { message?: string } } | undefined;
          btn.textContent = resp?.ok ? 'Opened ✓' : 'Failed';
          if (!resp?.ok && resp?.error?.message) {
            btn.title = resp.error.message;
          }
        } catch {
          btn.textContent = 'Failed';
        }
        setTimeout(() => {
          btn.disabled = false;
          btn.textContent = 'Download';
        }, 2000);
      })();
    });

    row.appendChild(info);
    row.appendChild(btn);
    container.appendChild(row);
  }
}

function renderResources(resources: DetectedResource[]): void {
  currentResources = resources;
  const videos = resources.filter((r) => r.kind === 'video' || r.kind === 'stream');
  const audio = resources.filter((r) => r.kind === 'audio');
  const files = resources.filter((r) => r.kind === 'file');

  elCountVideo.textContent = String(videos.length);
  elCountAudio.textContent = String(audio.length);
  elCountFile.textContent = String(files.length);

  renderList(elListVideo, videos, 'No video or HLS/DASH streams detected on this tab.');
  renderList(elListAudio, audio, 'No audio streams detected.');
  renderList(elListFile, files, 'No direct downloadable files detected.');

  elBtnDownloadAll.disabled = resources.length === 0;
}

async function checkDesktopStatus(): Promise<void> {
  try {
    const resp = (await chrome.runtime.sendMessage({ type: 'PING_DESKTOP' })) as { ok?: boolean } | undefined;
    if (resp?.ok) {
      elStatus.textContent = 'Desktop Connected';
      elStatus.className = 'nf-status-pill connected';
    } else {
      elStatus.textContent = 'Desktop Offline';
      elStatus.className = 'nf-status-pill offline';
    }
  } catch {
    elStatus.textContent = 'Desktop Offline';
    elStatus.className = 'nf-status-pill offline';
  }
}

async function scanAndRefreshTabMedia(): Promise<void> {
  if (currentTabId === null) return;
  try {
    const resp = (await chrome.runtime.sendMessage({
      type: 'SCAN_TAB_NOW',
      tabId: currentTabId,
    })) as { ok?: boolean; resources?: DetectedResource[]; storeCompliant?: boolean } | undefined;
    if (resp?.storeCompliant && currentHost && isYouTubeHost(currentHost)) {
      elPolicyBanner.classList.remove('nf-hidden');
    } else {
      elPolicyBanner.classList.add('nf-hidden');
    }
    renderResources(resp?.resources ?? []);
  } catch {
    renderResources([]);
  }
}

async function initPopup(): Promise<void> {
  void checkDesktopStatus();

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id !== undefined) {
    currentTabId = tab.id;
    currentTabUrl = tab.url ?? '';
    try {
      const parsed = new URL(currentTabUrl);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        currentHost = parsed.hostname;
        elSite.textContent = currentHost;
        elBtnExclude.disabled = false;
        const hasAll = await chrome.permissions.contains({ origins: ['http://*/*', 'https://*/*'] });
        const hasOrigin = hasAll || (await chrome.permissions.contains({ origins: [`${parsed.origin}/*`] }));
        if (!hasOrigin) {
          elPermBanner.classList.remove('nf-hidden');
        } else {
          elPermBanner.classList.add('nf-hidden');
        }
      } else {
        currentHost = '';
        elSite.textContent = 'Browser internal page';
        elBtnExclude.disabled = true;
      }
    } catch {
      currentHost = '';
      elSite.textContent = 'Browser internal page';
      elBtnExclude.disabled = true;
    }
  } else {
    elBtnExclude.disabled = true;
  }

  try {
    const resp = (await chrome.runtime.sendMessage({ type: 'GET_SETTINGS' })) as
      | {
          settings?: {
            floatingButtonEnabled: boolean;
            prefetchQualitiesEnabled?: boolean;
            downloadInterceptionEnabled: boolean;
            excludedSites: string[];
          };
        }
      | undefined;
    const s = resp?.settings;
    if (s) {
      elChkFloating.checked = s.floatingButtonEnabled;
      elChkPrefetch.checked = s.prefetchQualitiesEnabled !== false;
      elChkHandover.checked = s.downloadInterceptionEnabled;
      const cleanHost = currentHost.replace(/^www\./, '').toLowerCase();
      elBtnExclude.textContent = s.excludedSites.includes(cleanHost) ? 'Re-enable site' : 'Exclude site';
    }
  } catch {}

  await scanAndRefreshTabMedia();
}

document.getElementById('btn-open-desktop')?.addEventListener('click', () => {
  void (async () => {
    await chrome.runtime.sendMessage({ type: 'OPEN_DESKTOP' });
    setTimeout(() => void checkDesktopStatus(), 1000);
  })();
});

elBtnRescan.addEventListener('click', () => {
  void (async () => {
    if (currentTabId === null) return;
    elBtnRescan.disabled = true;
    elBtnRescan.textContent = 'Scanning...';
    try {
      await scanAndRefreshTabMedia();
    } finally {
      elBtnRescan.disabled = false;
      elBtnRescan.textContent = 'Rescan';
    }
  })();
});

elBtnDownloadAll.addEventListener('click', () => {
  void (async () => {
    if (currentResources.length === 0) return;
    elBtnDownloadAll.disabled = true;
    elBtnDownloadAll.textContent = 'Sending...';
    try {
      // Batch download -> ONLY ONE batch popup window!
      const resp = (await chrome.runtime.sendMessage({
        type: 'OPEN_BATCH_DIALOG',
        items: currentResources.map((r) => ({
          url: r.url,
          filename: r.filename,
          sizeBytes: r.sizeBytes,
        })),
        referer: currentTabUrl,
      })) as { ok?: boolean } | undefined;
      elBtnDownloadAll.textContent = resp?.ok ? 'Opened ✓' : 'Failed';
    } catch {
      elBtnDownloadAll.textContent = 'Failed';
    }
    setTimeout(() => {
      elBtnDownloadAll.disabled = false;
      elBtnDownloadAll.textContent = 'Download All';
    }, 2000);
  })();
});

document.getElementById('btn-grant-site')?.addEventListener('click', () => {
  void (async () => {
    try {
      const granted = await chrome.permissions.request({ origins: ['http://*/*', 'https://*/*'] });
      if (granted) {
        elPermBanner.classList.add('nf-hidden');
        await scanAndRefreshTabMedia();
      }
    } catch {}
  })();
});

elChkFloating.addEventListener('change', () => {
  void chrome.runtime.sendMessage({
    type: 'UPDATE_SETTINGS',
    patch: { floatingButtonEnabled: elChkFloating.checked },
  });
});

elChkPrefetch.addEventListener('change', () => {
  void chrome.runtime.sendMessage({
    type: 'UPDATE_SETTINGS',
    patch: { prefetchQualitiesEnabled: elChkPrefetch.checked },
  });
});

elChkHandover.addEventListener('change', () => {
  void chrome.runtime.sendMessage({
    type: 'UPDATE_SETTINGS',
    patch: { downloadInterceptionEnabled: elChkHandover.checked },
  });
});

elBtnExclude.addEventListener('click', () => {
  void (async () => {
    if (!currentHost) return;
    const resp = (await chrome.runtime.sendMessage({
      type: 'TOGGLE_SITE_EXCLUSION',
      host: currentHost,
    })) as { excluded?: boolean } | undefined;
    elBtnExclude.textContent = resp?.excluded ? 'Re-enable site' : 'Exclude site';
    await scanAndRefreshTabMedia();
  })();
});

void initPopup();
