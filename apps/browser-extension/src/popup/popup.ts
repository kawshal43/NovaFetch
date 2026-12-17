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
const elPermBanner = document.getElementById('permission-banner')!;
const elPolicyBanner = document.getElementById('policy-banner')!;
const elChkFloating = document.getElementById('chk-floating') as HTMLInputElement;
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
    meta.textContent = `${item.kind.toUpperCase()} · ${formatBytesShort(item.sizeBytes)} · ${item.source}`;

    info.appendChild(name);
    info.appendChild(meta);

    const btn = document.createElement('button');
    btn.className = 'nf-btn nf-btn-primary nf-btn-xs';
    btn.textContent = 'Download';
    btn.addEventListener('click', () => {
      btn.disabled = true;
      btn.textContent = 'Sending...';
      chrome.runtime.sendMessage(
        {
          type: 'SEND_DOWNLOAD',
          url: item.url,
          filename: item.filename,
          referer: currentTabUrl,
        },
        (resp: { ok?: boolean } | undefined) => {
          btn.textContent = resp?.ok ? 'Sent ✓' : 'Failed';
          setTimeout(() => {
            btn.disabled = false;
            btn.textContent = 'Download';
          }, 2000);
        },
      );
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
  chrome.runtime.sendMessage({ type: 'PING_DESKTOP' }, (resp: { ok?: boolean } | undefined) => {
    if (resp?.ok) {
      elStatus.textContent = 'Desktop Connected';
      elStatus.className = 'nf-status-pill connected';
    } else {
      elStatus.textContent = 'Desktop Offline';
      elStatus.className = 'nf-status-pill offline';
    }
  });
}

async function refreshTabMedia(): Promise<void> {
  if (currentTabId === null) return;
  chrome.runtime.sendMessage(
    { type: 'GET_TAB_MEDIA', tabId: currentTabId },
    (resp: { ok?: boolean; resources?: DetectedResource[]; storeCompliant?: boolean } | undefined) => {
      if (resp?.storeCompliant && currentHost && isYouTubeHost(currentHost)) {
        elPolicyBanner.classList.remove('nf-hidden');
      }
      renderResources(resp?.resources ?? []);
    },
  );
}

async function initPopup(): Promise<void> {
  void checkDesktopStatus();

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id !== undefined) {
    currentTabId = tab.id;
    currentTabUrl = tab.url ?? '';
    try {
      const parsed = new URL(currentTabUrl);
      currentHost = parsed.hostname;
      elSite.textContent = currentHost;

      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        const originPattern = `${parsed.origin}/*`;
        const hasPerm = await chrome.permissions.contains({ origins: [originPattern] });
        if (!hasPerm) {
          elPermBanner.classList.remove('nf-hidden');
        }
      }
    } catch {
      elSite.textContent = 'Browser internal page';
    }
  }

  chrome.runtime.sendMessage({ type: 'GET_SETTINGS' }, (resp: { settings?: { floatingButtonEnabled: boolean; downloadInterceptionEnabled: boolean; excludedSites: string[] } } | undefined) => {
    const s = resp?.settings;
    if (!s) return;
    elChkFloating.checked = s.floatingButtonEnabled;
    elChkHandover.checked = s.downloadInterceptionEnabled;
    const cleanHost = currentHost.replace(/^www\./, '').toLowerCase();
    elBtnExclude.textContent = s.excludedSites.includes(cleanHost) ? 'Re-enable site' : 'Exclude site';
  });

  await refreshTabMedia();
}

document.getElementById('btn-open-desktop')?.addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'OPEN_DESKTOP' }, () => {
    setTimeout(() => void checkDesktopStatus(), 1000);
  });
});

document.getElementById('btn-rescan')?.addEventListener('click', async () => {
  if (currentTabId === null) return;
  try {
    await chrome.tabs.sendMessage(currentTabId, { type: 'NF_RESCAN_PAGE' });
  } catch {}
  setTimeout(() => void refreshTabMedia(), 200);
});

elBtnDownloadAll.addEventListener('click', () => {
  if (currentResources.length === 0) return;
  elBtnDownloadAll.disabled = true;
  elBtnDownloadAll.textContent = 'Sending...';
  chrome.runtime.sendMessage(
    {
      type: 'SEND_BATCH',
      urls: currentResources.map((r) => r.url),
      referer: currentTabUrl,
    },
    () => {
      elBtnDownloadAll.textContent = 'Queued ✓';
      setTimeout(() => {
        elBtnDownloadAll.disabled = false;
        elBtnDownloadAll.textContent = 'Download All';
      }, 2000);
    },
  );
});

document.getElementById('btn-grant-site')?.addEventListener('click', async () => {
  if (!currentTabUrl) return;
  try {
    const originPattern = `${new URL(currentTabUrl).origin}/*`;
    const granted = await chrome.permissions.request({ origins: [originPattern] });
    if (granted) {
      elPermBanner.classList.add('nf-hidden');
      if (currentTabId !== null) {
        await chrome.scripting.executeScript({
          target: { tabId: currentTabId },
          files: ['content-script.js'],
        });
      }
      setTimeout(() => void refreshTabMedia(), 300);
    }
  } catch {}
});

elChkFloating.addEventListener('change', () => {
  chrome.runtime.sendMessage({
    type: 'UPDATE_SETTINGS',
    patch: { floatingButtonEnabled: elChkFloating.checked },
  });
});

elChkHandover.addEventListener('change', () => {
  chrome.runtime.sendMessage({
    type: 'UPDATE_SETTINGS',
    patch: { downloadInterceptionEnabled: elChkHandover.checked },
  });
});

elBtnExclude.addEventListener('click', () => {
  if (!currentHost) return;
  chrome.runtime.sendMessage({ type: 'TOGGLE_SITE_EXCLUSION', host: currentHost }, (resp: { excluded?: boolean } | undefined) => {
    elBtnExclude.textContent = resp?.excluded ? 'Re-enable site' : 'Exclude site';
  });
});

void initPopup();
