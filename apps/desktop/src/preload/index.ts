import { contextBridge, ipcRenderer, webUtils } from 'electron';

function subscribe(channel: string, listener: (payload: unknown) => void): () => void {
  const wrapped = (_event: Electron.IpcRendererEvent, payload: unknown) => listener(payload);
  ipcRenderer.on(channel, wrapped);
  return () => ipcRenderer.removeListener(channel, wrapped);
}

const api = {
  app: {
    getInfo: () => ipcRenderer.invoke('app:getInfo'),
    openExternalUrl: (url: string) => ipcRenderer.invoke('app:openExternalUrl', url),
    openDownloadedFile: (filePath: string, confirmedExecutable = false) =>
      ipcRenderer.invoke('app:openDownloadedFile', { filePath, confirmedExecutable }),
    showInFolder: (filePath: string) => ipcRenderer.invoke('app:showInFolder', filePath),
    selectDirectory: (defaultPath?: string) => ipcRenderer.invoke('app:selectDirectory', defaultPath),
    selectFiles: (filters?: Array<{ name: string; extensions: string[] }>) =>
      ipcRenderer.invoke('app:selectFiles', filters),
    exportLogs: () => ipcRenderer.invoke('app:exportLogs'),
    readClipboardUrl: () => ipcRenderer.invoke('app:readClipboardUrl'),
    writeClipboard: (text: string) => ipcRenderer.invoke('app:writeClipboard', text),
    getPathForFile: (file: File) => {
      try {
        return webUtils.getPathForFile(file);
      } catch {
        return '';
      }
    },
    consumePendingAction: () => ipcRenderer.invoke('app:consumePendingAction'),
  },
  downloads: {
    list: (filter?: { category?: string; search?: string }) => ipcRenderer.invoke('downloads:list', filter),
    get: (id: string) => ipcRenderer.invoke('downloads:get', id),
    history: (id: string) => ipcRenderer.invoke('downloads:history', id),
    speedHistory: (id?: string) => ipcRenderer.invoke('downloads:speedHistory', id),
    stats: () => ipcRenderer.invoke('downloads:stats'),
    analyze: (url: string, engine?: 'auto' | 'aria2' | 'yt-dlp') =>
      ipcRenderer.invoke('downloads:analyze', { url, engine }),
    enqueue: (payload: unknown) => ipcRenderer.invoke('downloads:enqueue', payload),
    enqueueBatch: (items: unknown[]) => ipcRenderer.invoke('downloads:enqueueBatch', { items }),
    enqueueTorrent: (filePath: string, saveDir?: string) =>
      ipcRenderer.invoke('downloads:enqueueTorrent', { filePath, saveDir }),
    pause: (id: string) => ipcRenderer.invoke('downloads:pause', id),
    resume: (id: string) => ipcRenderer.invoke('downloads:resume', id),
    retry: (id: string) => ipcRenderer.invoke('downloads:retry', id),
    redownload: (id: string) => ipcRenderer.invoke('downloads:redownload', id),
    cancel: (id: string) => ipcRenderer.invoke('downloads:cancel', id),
    remove: (id: string, deleteFile = false) => ipcRenderer.invoke('downloads:remove', { id, deleteFile }),
    pauseAll: () => ipcRenderer.invoke('downloads:pauseAll'),
    resumeAll: () => ipcRenderer.invoke('downloads:resumeAll'),
    setSpeedLimit: (id: string, speedLimitBps: number) =>
      ipcRenderer.invoke('downloads:setSpeedLimit', { id, speedLimitBps }),
    clearHistory: () => ipcRenderer.invoke('downloads:clearHistory'),
    exportHistory: () => ipcRenderer.invoke('downloads:exportHistory'),
  },
  converter: {
    list: () => ipcRenderer.invoke('converter:list'),
    probeFile: (filePath: string) => ipcRenderer.invoke('converter:probeFile', filePath),
    enqueue: (payload: unknown) => ipcRenderer.invoke('converter:enqueue', payload),
    cancel: (id: string) => ipcRenderer.invoke('converter:cancel', id),
    retry: (id: string) => ipcRenderer.invoke('converter:retry', id),
    remove: (id: string) => ipcRenderer.invoke('converter:remove', id),
    getHwReport: () => ipcRenderer.invoke('converter:getHwReport'),
    refreshHwReport: () => ipcRenderer.invoke('converter:refreshHwReport'),
    listPresets: () => ipcRenderer.invoke('converter:listPresets'),
    savePreset: (preset: unknown) => ipcRenderer.invoke('converter:savePreset', preset),
    deletePreset: (id: string) => ipcRenderer.invoke('converter:deletePreset', id),
    exportPresets: () => ipcRenderer.invoke('converter:exportPresets'),
    importPresets: () => ipcRenderer.invoke('converter:importPresets'),
  },
  scheduler: {
    list: () => ipcRenderer.invoke('scheduler:list'),
    save: (job: unknown) => ipcRenderer.invoke('scheduler:save', job),
    delete: (id: string) => ipcRenderer.invoke('scheduler:delete', id),
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    save: (settings: unknown) => ipcRenderer.invoke('settings:save', settings),
    export: () => ipcRenderer.invoke('settings:export'),
    import: () => ipcRenderer.invoke('settings:import'),
    getExclusions: () => ipcRenderer.invoke('settings:getExclusions'),
    saveExclusion: (excl: unknown) => ipcRenderer.invoke('settings:saveExclusion', excl),
    deleteExclusion: (id: string) => ipcRenderer.invoke('settings:deleteExclusion', id),
    dbMaintenance: () => ipcRenderer.invoke('settings:dbMaintenance'),
  },
  engines: {
    health: () => ipcRenderer.invoke('engines:health'),
    nativeHostStatus: () => ipcRenderer.invoke('engines:nativeHostStatus'),
    registerNativeHost: (extraIds?: string[]) => ipcRenderer.invoke('engines:registerNativeHost', extraIds),
    unregisterNativeHost: () => ipcRenderer.invoke('engines:unregisterNativeHost'),
  },
  extension: {
    getInfo: () => ipcRenderer.invoke('extension:getInfo'),
    openExtensionsPage: (browserId?: string, alsoOpenGuide = false) =>
      ipcRenderer.invoke('extension:openExtensionsPage', { browserId, alsoOpenGuide }),
    openFolder: () => ipcRenderer.invoke('extension:openFolder'),
    openSetupTab: () => ipcRenderer.invoke('extension:openSetupTab'),
  },
  popup: {
    getSession: (popupId: string) => ipcRenderer.invoke('popup:getSession', popupId),
    close: (popupId: string) => ipcRenderer.invoke('popup:close', popupId),
    showMainApp: () => ipcRenderer.invoke('popup:showMainApp'),
    openJobProgress: (jobId: string) => ipcRenderer.invoke('popup:openJobProgress', jobId),
  },
  events: {
    onDownloadUpdated: (cb: (job: unknown) => void) => subscribe('event:downloadUpdated', cb),
    onDownloadRemoved: (cb: (jobId: unknown) => void) => subscribe('event:downloadRemoved', cb),
    onDownloadCompleted: (cb: (job: unknown) => void) => subscribe('event:downloadCompleted', cb),
    onConversionUpdated: (cb: (job: unknown) => void) => subscribe('event:conversionUpdated', cb),
    onConversionRemoved: (cb: (id: unknown) => void) => subscribe('event:conversionRemoved', cb),
    onStatsTick: (cb: (tick: unknown) => void) => subscribe('event:statsTick', cb),
    onBrowserStatus: (cb: (status: unknown) => void) => subscribe('event:browserStatus', cb),
    onClipboardUrlDetected: (cb: (url: unknown) => void) => subscribe('event:clipboardUrlDetected', cb),
    onOpenNewDownload: (cb: () => void) => subscribe('event:openNewDownload', () => cb()),
    onOpenAddToChrome: (cb: () => void) => subscribe('event:openAddToChrome', () => cb()),
  },
};

contextBridge.exposeInMainWorld('novafetch', api);
export type NovaFetchApi = typeof api;
