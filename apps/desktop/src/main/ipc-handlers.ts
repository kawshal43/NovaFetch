import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, clipboard, dialog, ipcMain, type IpcMainInvokeEvent, shell } from 'electron';
import { z } from 'zod';
import {
  APP_BRANDING,
  AppSettingsSchema,
  ConversionOptionsSchema,
  EnqueueBatchRequestSchema,
  EnqueueDownloadRequestSchema,
  ScheduledJobSchema,
  StandaloneConversionRequestSchema,
  isDangerousFile,
  validateDownloadUrl,
  type MediaPreset,
} from '@novafetch/shared';
import type { NovaFetchDatabase, NovaFetchRepository } from '@novafetch/database';
import {
  checkAllEnginesHealth,
  type DownloadController,
  type ResolvedEnginePaths,
} from '@novafetch/download-core';
import { probeMediaFile } from '@novafetch/media-core';
import {
  getExtensionSetupInfo,
  openBrowserExtensionsPage,
  openChromeSetupGuideTab,
  openExtensionFolderInExplorer,
} from './browser-extension-helper.js';
import type { DownloadPopupManager } from './download-popup-manager.js';
import type { RotatingLogger } from './logger.js';
import {
  getDefaultNativeManifestDir,
  getNativeMessagingRegistrationStatus,
  registerNativeMessagingHost,
  unregisterNativeMessagingHost,
} from './native-messaging-registry.js';
import type { SecureNamedPipeServer } from './pipe-server.js';

export interface IpcContext {
  getWindow: () => BrowserWindow | null;
  popupManager: DownloadPopupManager;
  db: NovaFetchDatabase;
  repo: NovaFetchRepository;
  controller: DownloadController;
  enginePaths: ResolvedEnginePaths;
  pipeServer: SecureNamedPipeServer;
  logger: RotatingLogger;
  userDataDir: string;
  resourceRoot: string;
  prodHtmlPath: string;
  isPortable: boolean;
  allowedDevOrigin: string | null;
  getAllowedExtensionIds: () => string[];
  saveCustomExtensionIds: (ids: string[]) => void;
  onClipboardWritten?: (text: string) => void;
  consumePendingAction?: () => string | null;
}

function assertAuthorizedSender(
  event: IpcMainInvokeEvent,
  allowedDevOrigin: string | null,
  prodHtmlPath: string,
): void {
  const frameUrl = event.senderFrame?.url ?? '';
  try {
    const parsed = new URL(frameUrl);
    if (allowedDevOrigin) {
      const expectedOrigin = new URL(allowedDevOrigin).origin;
      if (parsed.origin === expectedOrigin) return;
    }
    if (parsed.protocol === 'file:') {
      const senderPath = path.resolve(fileURLToPath(parsed));
      const expectedPath = path.resolve(prodHtmlPath);
      const matches =
        process.platform === 'win32'
          ? senderPath.toLowerCase() === expectedPath.toLowerCase()
          : senderPath === expectedPath;
      if (matches) return;
    }
  } catch {
    // Fall through to rejection
  }
  throw new Error(`Unauthorized IPC sender origin blocked: ${frameUrl}`);
}

function handleSecure<T>(
  channel: string,
  ctx: IpcContext,
  handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => Promise<T> | T,
): void {
  ipcMain.handle(channel, async (event, ...args) => {
    assertAuthorizedSender(event, ctx.allowedDevOrigin, ctx.prodHtmlPath);
    try {
      return await handler(event, ...args);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      ctx.logger.error('ipc', `Handler ${channel} failed: ${msg}`);
      throw new Error(msg, { cause: err });
    }
  });
}

const IdSchema = z.string().min(1).max(128);
const UrlPayloadSchema = z.object({
  url: z.string().min(1).max(8192),
  engine: z.enum(['auto', 'aria2', 'yt-dlp']).optional(),
});

const PresetInputSchema = z.object({
  id: z.string().min(1).max(128).optional(),
  name: z.string().min(1).max(120),
  description: z.string().max(400).default(''),
  category: z.enum(['compatibility', 'editing', 'broadcast', 'audio', 'social', 'efficiency', 'lossless', 'custom']).default('custom'),
  options: ConversionOptionsSchema,
  honestNotice: z.string().max(400).optional(),
});

const ExclusionInputSchema = z.object({
  id: z.string().min(1).max(128).optional(),
  pattern: z.string().min(1).max(255),
  excludeFloatingButton: z.boolean().default(true),
  excludeMediaDetection: z.boolean().default(true),
  excludeInterception: z.boolean().default(true),
});

export function registerIpcHandlers(ctx: IpcContext): void {
  // --- Application & System ---

  handleSecure('app:getInfo', ctx, () => ({
    branding: APP_BRANDING,
    version: APP_BRANDING.version,
    electronVersion: process.versions.electron,
    nodeVersion: process.versions.node,
    chromeVersion: process.versions.chrome,
    platform: process.platform,
    arch: process.arch,
    isPortable: ctx.isPortable,
    userDataDir: ctx.userDataDir,
    logPath: ctx.logger.getLogPath(),
    browserIpc: ctx.pipeServer.getConnectionInfo(),
  }));

  handleSecure('app:openExternalUrl', ctx, async (_ev, rawUrl) => {
    const url = z.string().min(1).max(4096).parse(rawUrl);
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error(`Blocked opening unsafe external protocol: ${parsed.protocol}`);
    }
    await shell.openExternal(parsed.toString());
    return { ok: true };
  });

  handleSecure('app:openDownloadedFile', ctx, async (_ev, rawArg) => {
    const arg = z.object({ filePath: z.string().min(1), confirmedExecutable: z.boolean().default(false) }).parse(rawArg);
    if (!fs.existsSync(arg.filePath)) {
      throw new Error('File no longer exists on disk.');
    }
    const settings = ctx.controller.getSettings();
    const dangerous = isDangerousFile(arg.filePath);
    if (dangerous && settings.privacy.warnBeforeOpeningExecutables && !arg.confirmedExecutable) {
      return {
        opened: false,
        requiresConfirmation: true,
        warning: `This file (${path.basename(arg.filePath)}) is an executable or script. NovaFetch has NOT scanned it for malware. Only open files from sources you trust.`,
      };
    }
    const errStr = await shell.openPath(arg.filePath);
    if (errStr) throw new Error(errStr);
    return { opened: true, requiresConfirmation: false };
  });

  handleSecure('app:showInFolder', ctx, (_ev, rawPath) => {
    const filePath = z.string().min(1).parse(rawPath);
    if (fs.existsSync(filePath)) {
      shell.showItemInFolder(filePath);
      return { ok: true };
    }
    const dir = path.dirname(filePath);
    if (fs.existsSync(dir)) {
      void shell.openPath(dir);
      return { ok: true };
    }
    throw new Error('Target file and directory no longer exist.');
  });

  handleSecure('app:selectDirectory', ctx, async (ev, defaultPath) => {
    const win = BrowserWindow.fromWebContents(ev.sender) ?? ctx.getWindow();
    const opts: Electron.OpenDialogOptions = {
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: typeof defaultPath === 'string' && defaultPath ? defaultPath : undefined,
    };
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    return res.canceled ? null : (res.filePaths[0] ?? null);
  });

  handleSecure('app:selectFiles', ctx, async (_ev, rawFilters) => {
    const filters = z
      .array(z.object({ name: z.string(), extensions: z.array(z.string()) }))
      .optional()
      .parse(rawFilters);
    const win = ctx.getWindow();
    const opts: Electron.OpenDialogOptions = {
      properties: ['openFile', 'multiSelections'],
      filters,
    };
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
    return res.canceled ? [] : res.filePaths;
  });

  handleSecure('app:exportLogs', ctx, async () => {
    const win = ctx.getWindow();
    const opts: Electron.SaveDialogOptions = {
      defaultPath: `novafetch-logs-${new Date().toISOString().slice(0, 10)}.log`,
      filters: [{ name: 'Log Files', extensions: ['log', 'txt'] }],
    };
    const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
    if (res.canceled || !res.filePath) return null;
    const redact = ctx.controller.getSettings().privacy.redactLogsOnExport;
    return ctx.logger.exportSanitizedLogs(res.filePath, redact);
  });

  handleSecure('app:readClipboardUrl', ctx, async () => {
    const text = (await Promise.resolve(clipboard.readText())).trim();
    if (!text) return null;
    const validLines = text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => validateDownloadUrl(line))
      .filter((res) => res.valid && res.normalized)
      .map((res) => res.normalized as string);
    return validLines.length > 0 ? validLines.join('\n') : null;
  });

  handleSecure('app:writeClipboard', ctx, (_ev, text) => {
    const safe = z.string().max(8192).parse(text);
    ctx.onClipboardWritten?.(safe);
    clipboard.writeText(safe);
    return { ok: true };
  });

  handleSecure('app:consumePendingAction', ctx, () => ctx.consumePendingAction?.() ?? null);

  // --- Downloads ---

  handleSecure('downloads:list', ctx, (_ev, rawFilter) => {
    const filter = z
      .object({
        category: z.string().optional(),
        search: z.string().optional(),
      })
      .optional()
      .parse(rawFilter);
    return ctx.repo.listDownloads(filter);
  });

  handleSecure('downloads:get', ctx, (_ev, id) => ctx.repo.getDownload(IdSchema.parse(id)));
  handleSecure('downloads:history', ctx, (_ev, id) => ctx.repo.getDownloadHistory(IdSchema.parse(id)));
  handleSecure('downloads:speedHistory', ctx, (_ev, id) =>
    id ? ctx.controller.getJobSpeedHistory(IdSchema.parse(id)) : ctx.controller.getGlobalSpeedHistory(),
  );
  handleSecure('downloads:stats', ctx, () => ({
    ...ctx.repo.getStatistics(),
    freeDiskBytes: ctx.controller.checkDiskSpaceBytes(ctx.controller.getSettings().general.defaultDownloadDir),
    browserIpc: ctx.pipeServer.getConnectionInfo(),
  }));

  handleSecure('downloads:analyze', ctx, async (_ev, rawPayload) => {
    const payload = UrlPayloadSchema.parse(rawPayload);
    return ctx.controller.analyzeUrl(payload.url, undefined, payload.engine);
  });

  handleSecure('downloads:enqueue', ctx, async (_ev, rawPayload) => {
    const req = EnqueueDownloadRequestSchema.parse(rawPayload);
    return ctx.controller.enqueueDownload(req);
  });

  handleSecure('downloads:enqueueBatch', ctx, async (_ev, rawPayload) => {
    const batch = EnqueueBatchRequestSchema.parse(rawPayload);
    const created = [];
    for (const item of batch.items) {
      created.push(await ctx.controller.enqueueDownload({ ...item, deferAnalysis: item.deferAnalysis ?? true }));
    }
    return created;
  });

  handleSecure('downloads:enqueueTorrent', ctx, async (_ev, rawArg) => {
    const arg = z.object({ filePath: z.string().min(1), saveDir: z.string().optional() }).parse(rawArg);
    return ctx.controller.enqueueLocalTorrentFile(arg.filePath, arg.saveDir);
  });

  handleSecure('downloads:pause', ctx, (_ev, id) => ctx.controller.pauseDownload(IdSchema.parse(id)));
  handleSecure('downloads:resume', ctx, (_ev, id) => ctx.controller.resumeDownload(IdSchema.parse(id)));
  handleSecure('downloads:retry', ctx, (_ev, id) => ctx.controller.retryDownload(IdSchema.parse(id)));
  handleSecure('downloads:redownload', ctx, (_ev, id) => ctx.controller.redownload(IdSchema.parse(id)));
  handleSecure('downloads:cancel', ctx, (_ev, id) => ctx.controller.cancelDownload(IdSchema.parse(id)));
  handleSecure('downloads:remove', ctx, async (_ev, rawArg) => {
    const arg = z.object({ id: IdSchema, deleteFile: z.boolean().default(false) }).parse(rawArg);
    await ctx.controller.removeDownload(arg.id, arg.deleteFile);
    return { ok: true };
  });
  handleSecure('downloads:pauseAll', ctx, async () => {
    await ctx.controller.pauseAll();
    return { ok: true };
  });
  handleSecure('downloads:resumeAll', ctx, async () => {
    await ctx.controller.resumeAll();
    return { ok: true };
  });
  handleSecure('downloads:setSpeedLimit', ctx, async (_ev, rawArg) => {
    const arg = z.object({ id: IdSchema, speedLimitBps: z.number().int().min(0) }).parse(rawArg);
    await ctx.controller.setJobSpeedLimit(arg.id, arg.speedLimitBps);
    return { ok: true };
  });
  handleSecure('downloads:clearHistory', ctx, () => ({ removed: ctx.repo.clearCompletedHistory() }));
  handleSecure('downloads:exportHistory', ctx, async () => {
    const win = ctx.getWindow();
    const opts: Electron.SaveDialogOptions = {
      defaultPath: `novafetch-history-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: 'JSON', extensions: ['json'] }],
    };
    const res = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts);
    if (res.canceled || !res.filePath) return null;
    const all = ctx.repo.listDownloads();
    fs.writeFileSync(res.filePath, JSON.stringify({ exportedAt: new Date().toISOString(), downloads: all }, null, 2), 'utf8');
    return res.filePath;
  });

  // --- Media Converter & Presets ---

  handleSecure('converter:list', ctx, () => ctx.repo.listConversionJobs());
  handleSecure('converter:probeFile', ctx, async (_ev, rawPath) => {
    const filePath = z.string().min(1).parse(rawPath);
    if (!fs.existsSync(filePath)) throw new Error('File does not exist');
    return probeMediaFile(ctx.enginePaths.ffprobe, filePath);
  });
  handleSecure('converter:enqueue', ctx, (_ev, rawReq) =>
    ctx.controller.enqueueStandaloneConversion(StandaloneConversionRequestSchema.parse(rawReq)),
  );
  handleSecure('converter:cancel', ctx, (_ev, id) => {
    ctx.controller.cancelConversion(IdSchema.parse(id));
    return { ok: true };
  });
  handleSecure('converter:retry', ctx, (_ev, id) => ctx.controller.retryConversion(IdSchema.parse(id)));
  handleSecure('converter:remove', ctx, (_ev, id) => {
    ctx.controller.deleteConversionJob(IdSchema.parse(id));
    return { ok: true };
  });
  handleSecure('converter:getHwReport', ctx, () => ctx.controller.getHardwareProbe(false));
  handleSecure('converter:refreshHwReport', ctx, () => ctx.controller.getHardwareProbe(true));

  handleSecure('converter:listPresets', ctx, () => ctx.repo.listPresets());
  handleSecure('converter:savePreset', ctx, (_ev, rawPreset) => {
    const input = PresetInputSchema.parse(rawPreset);
    const preset: MediaPreset = {
      id: input.id || `custom-${crypto.randomUUID().slice(0, 8)}`,
      name: input.name,
      description: input.description,
      category: input.category,
      builtIn: false,
      options: input.options,
      honestNotice: input.honestNotice,
    };
    ctx.repo.upsertPreset(preset);
    return preset;
  });
  handleSecure('converter:deletePreset', ctx, (_ev, id) => ({ deleted: ctx.repo.deleteCustomPreset(IdSchema.parse(id)) }));
  handleSecure('converter:exportPresets', ctx, async () => {
    const win = ctx.getWindow();
    const res = win
      ? await dialog.showSaveDialog(win, { defaultPath: 'novafetch-presets.json', filters: [{ name: 'JSON', extensions: ['json'] }] })
      : await dialog.showSaveDialog({ defaultPath: 'novafetch-presets.json' });
    if (res.canceled || !res.filePath) return null;
    const custom = ctx.repo.listPresets().filter((p) => !p.builtIn);
    fs.writeFileSync(res.filePath, JSON.stringify({ version: 1, presets: custom }, null, 2), 'utf8');
    return res.filePath;
  });
  handleSecure('converter:importPresets', ctx, async () => {
    const win = ctx.getWindow();
    const res = win
      ? await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] })
      : await dialog.showOpenDialog({ properties: ['openFile'] });
    if (res.canceled || !res.filePaths[0]) return [];
    const parsed = JSON.parse(fs.readFileSync(res.filePaths[0], 'utf8')) as { presets?: unknown[] };
    const imported: MediaPreset[] = [];
    for (const raw of parsed.presets ?? []) {
      const p = PresetInputSchema.parse(raw);
      const preset: MediaPreset = {
        id: p.id?.startsWith('custom-') ? p.id : `custom-${crypto.randomUUID().slice(0, 8)}`,
        name: p.name,
        description: p.description,
        category: 'custom',
        builtIn: false,
        options: p.options,
        honestNotice: p.honestNotice,
      };
      ctx.repo.upsertPreset(preset);
      imported.push(preset);
    }
    return imported;
  });

  // --- Scheduler ---

  handleSecure('scheduler:list', ctx, () => ctx.repo.listScheduledJobs());
  handleSecure('scheduler:save', ctx, (_ev, rawJob) => {
    const parsed = ScheduledJobSchema.parse(rawJob);
    ctx.repo.upsertScheduledJob(parsed);
    return parsed;
  });
  handleSecure('scheduler:delete', ctx, (_ev, id) => {
    ctx.repo.deleteScheduledJob(IdSchema.parse(id));
    return { ok: true };
  });

  // --- Settings & Privacy ---

  handleSecure('settings:get', ctx, () => ctx.controller.getSettings());
  handleSecure('settings:save', ctx, async (_ev, rawSettings) => {
    const parsed = AppSettingsSchema.parse(rawSettings);
    const saved = await ctx.controller.applySettings(parsed);
    ctx.logger.setLevel(saved.advanced.logLevel);
    if (app.isPackaged && (process.platform === 'win32' || process.platform === 'darwin')) {
      // Never write an ephemeral NSIS Portable %TEMP% path into Windows Startup
      if (!ctx.isPortable) {
        try {
          app.setLoginItemSettings({ openAtLogin: saved.general.launchAtStartup });
        } catch {}
      } else if (process.env.PORTABLE_EXECUTABLE_FILE) {
        try {
          app.setLoginItemSettings({
            openAtLogin: saved.general.launchAtStartup,
            path: process.env.PORTABLE_EXECUTABLE_FILE,
          });
        } catch {}
      }
    }
    return saved;
  });

  handleSecure('settings:export', ctx, async () => {
    const win = ctx.getWindow();
    const res = win
      ? await dialog.showSaveDialog(win, { defaultPath: 'novafetch-settings.json', filters: [{ name: 'JSON', extensions: ['json'] }] })
      : await dialog.showSaveDialog({ defaultPath: 'novafetch-settings.json' });
    if (res.canceled || !res.filePath) return null;
    fs.writeFileSync(res.filePath, JSON.stringify({ version: 1, settings: ctx.controller.getSettings() }, null, 2), 'utf8');
    return res.filePath;
  });

  handleSecure('settings:import', ctx, async () => {
    const win = ctx.getWindow();
    const res = win
      ? await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] })
      : await dialog.showOpenDialog({ properties: ['openFile'] });
    if (res.canceled || !res.filePaths[0]) return null;
    const raw = JSON.parse(fs.readFileSync(res.filePaths[0], 'utf8')) as { settings?: unknown };
    const validated = AppSettingsSchema.parse(raw.settings);
    return ctx.controller.applySettings(validated);
  });

  handleSecure('settings:getExclusions', ctx, () => ctx.repo.listSiteExclusions());
  handleSecure('settings:saveExclusion', ctx, (_ev, rawExcl) => {
    const parsed = ExclusionInputSchema.parse(rawExcl);
    const rec = {
      id: parsed.id || `excl-${crypto.randomUUID().slice(0, 8)}`,
      pattern: parsed.pattern.trim().toLowerCase(),
      excludeFloatingButton: parsed.excludeFloatingButton,
      excludeMediaDetection: parsed.excludeMediaDetection,
      excludeInterception: parsed.excludeInterception,
      createdAt: new Date().toISOString(),
    };
    ctx.repo.upsertSiteExclusion(rec);
    return rec;
  });
  handleSecure('settings:deleteExclusion', ctx, (_ev, id) => {
    ctx.repo.deleteSiteExclusion(IdSchema.parse(id));
    return { ok: true };
  });
  handleSecure('settings:dbMaintenance', ctx, () => {
    const integrity = ctx.db.integrityCheck();
    ctx.db.vacuum();
    const pruned = ctx.repo.pruneOldHistory(ctx.controller.getSettings().privacy.historyRetentionDays);
    return { integrity, pruned };
  });

  // --- Engine Manager & Native Host ---

  handleSecure('engines:health', ctx, async () => {
    const items = await checkAllEnginesHealth(ctx.enginePaths);
    for (const item of items) {
      ctx.repo.saveEngineHealth(item);
    }
    return items;
  });

  handleSecure('engines:nativeHostStatus', ctx, () => ({
    ...getNativeMessagingRegistrationStatus(ctx.enginePaths.nativeHost),
    browserIpc: ctx.pipeServer.getConnectionInfo(),
  }));

  handleSecure('engines:registerNativeHost', ctx, (_ev, rawExtraIds) => {
    const extraIds = z.array(z.string()).optional().parse(rawExtraIds) ?? [];
    const cleanedExtra: string[] = [];
    for (const rawId of extraIds) {
      const normalized = rawId.trim().toLowerCase();
      if (!normalized) continue;
      if (!/^[a-p]{32}$/.test(normalized)) {
        throw new Error(`Invalid Chrome Extension ID "${rawId}". Extension IDs must be exactly 32 characters (a-p).`);
      }
      cleanedExtra.push(normalized);
    }
    if (cleanedExtra.length > 0) {
      ctx.saveCustomExtensionIds(cleanedExtra);
    }
    const ids = Array.from(new Set([...ctx.getAllowedExtensionIds(), ...cleanedExtra]));
    return registerNativeMessagingHost({
      manifestDir: getDefaultNativeManifestDir(path.join(ctx.userDataDir, 'native-messaging')),
      hostExePath: ctx.enginePaths.nativeHost,
      allowedExtensionIds: ids,
    });
  });

  handleSecure('engines:unregisterNativeHost', ctx, () => {
    unregisterNativeMessagingHost();
    return getNativeMessagingRegistrationStatus(ctx.enginePaths.nativeHost);
  });

  // --- Add to Chrome / Browser Extension Setup ---

  handleSecure('extension:getInfo', ctx, () => {
    const extId = ctx.getAllowedExtensionIds()[0] ?? APP_BRANDING.devExtensionId;
    return getExtensionSetupInfo(ctx.resourceRoot, extId);
  });

  handleSecure('extension:openExtensionsPage', ctx, async (_ev, rawArg) => {
    const arg = z
      .object({
        browserId: z.enum(['chrome', 'edge', 'brave', 'vivaldi', 'opera']).optional(),
        alsoOpenGuide: z.boolean().optional(),
      })
      .optional()
      .parse(rawArg);
    return openBrowserExtensionsPage(ctx.resourceRoot, arg?.browserId, Boolean(arg?.alsoOpenGuide));
  });

  handleSecure('extension:openFolder', ctx, async () => openExtensionFolderInExplorer(ctx.resourceRoot));

  handleSecure('extension:openSetupTab', ctx, async () => openChromeSetupGuideTab(ctx.resourceRoot));

  // --- Standalone Download Popup Windows ---

  handleSecure('popup:getSession', ctx, (_ev, popupId) => ctx.popupManager.getSession(IdSchema.parse(popupId)));

  handleSecure('popup:close', ctx, (_ev, popupId) => {
    ctx.popupManager.closePopup(IdSchema.parse(popupId));
    return { ok: true };
  });

  handleSecure('popup:showMainApp', ctx, () => {
    ctx.popupManager.showMainApp();
    return { ok: true };
  });

  handleSecure('popup:openJobProgress', ctx, (_ev, rawJobId) => {
    const job = ctx.repo.getDownload(IdSchema.parse(rawJobId));
    if (!job) throw new Error('Download job not found');
    return ctx.popupManager.openJobProgressPopup(job.id, job.filename, job.saveDir, job.url);
  });
}
