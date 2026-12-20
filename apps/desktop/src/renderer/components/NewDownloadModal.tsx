import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronRight,
  ClipboardPaste,
  Clock,
  Film,
  FolderOpen,
  ListPlus,
  Loader2,
  Music,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  type AnalyzedSource,
  CONNECTION_PRESETS,
  type ConversionOptions,
  formatBytes,
  validateDownloadUrl,
} from '@novafetch/shared';
import { useAppStore } from '../store/useAppStore';

function parseUniqueUrls(raw: string): { valid: string[]; invalid: number } {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const valid: string[] = [];
  const seen = new Set<string>();
  let invalid = 0;
  for (const line of lines) {
    const res = validateDownloadUrl(line);
    if (res.valid && res.normalized) {
      if (!seen.has(res.normalized)) {
        seen.add(res.normalized);
        valid.push(res.normalized);
      }
    } else {
      invalid++;
    }
  }
  return { valid, invalid };
}

export const NewDownloadModal: React.FC = () => {
  const {
    newDownloadOpen,
    newDownloadInitialUrl,
    closeNewDownload,
    settings,
    presets,
    pushToast,
  } = useAppStore();

  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const titleId = useId();

  const [linksText, setLinksText] = useState('');
  const [engineChoice, setEngineChoice] = useState<'auto' | 'aria2' | 'yt-dlp'>('auto');
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzed, setAnalyzed] = useState<AnalyzedSource | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Optional advanced / analyzed configuration state
  const [downloadType, setDownloadType] = useState<'video' | 'audio' | 'original'>('original');
  const [selectedFormatId, setSelectedFormatId] = useState<string>('');
  const [selectedAudioId, setSelectedAudioId] = useState<string>('');
  const [selectedSubLang, setSelectedSubLang] = useState<string>('');
  const [selectedPlaylistUrls, setSelectedPlaylistUrls] = useState<Record<string, boolean>>({});
  const [presetId, setPresetId] = useState<string>('none');
  const [filename, setFilename] = useState<string>('');
  const [saveDir, setSaveDir] = useState<string>('');
  const [connections, setConnections] = useState<number>(8);
  const [expectedSha256, setExpectedSha256] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const lastChoicesRef = useRef<{
    engineChoice: 'auto' | 'aria2' | 'yt-dlp';
    presetId: string;
    connections: number;
  } | null>(null);

  const parsed = useMemo(() => parseUniqueUrls(linksText), [linksText]);
  const isSingleLink = parsed.valid.length === 1 && parsed.invalid === 0;
  const singleUrl = isSingleLink ? parsed.valid[0]! : '';

  const resetAnalyzedSelections = () => {
    setAnalyzed(null);
    setDownloadType('original');
    setSelectedFormatId('');
    setSelectedAudioId('');
    setSelectedSubLang('');
    setSelectedPlaylistUrls({});
  };

  useEffect(() => {
    if (!newDownloadOpen) return;
    const curSettings = useAppStore.getState().settings;
    const remember = curSettings?.general.rememberLastDialogOptions !== false;
    setLinksText(newDownloadInitialUrl);
    resetAnalyzedSelections();
    setError(null);
    setFilename('');
    setExpectedSha256('');
    setSaveDir(curSettings?.general.defaultDownloadDir ?? '');
    if (remember && lastChoicesRef.current) {
      setEngineChoice(lastChoicesRef.current.engineChoice);
      setPresetId(lastChoicesRef.current.presetId);
      setConnections(lastChoicesRef.current.connections);
    } else {
      setEngineChoice('auto');
      setPresetId('none');
      setConnections(curSettings?.downloads.defaultConnections ?? 8);
    }
  }, [newDownloadOpen, newDownloadInitialUrl]);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (newDownloadOpen && !dlg.open) {
      dlg.showModal();
      requestAnimationFrame(() => textareaRef.current?.focus());
    } else if (!newDownloadOpen && dlg.open) {
      dlg.close();
    }
  }, [newDownloadOpen]);

  // Clear stale single-URL inspection & format selections if user edits links to a different URL or multiple links
  useEffect(() => {
    if (analyzed && (!isSingleLink || (analyzed.url !== singleUrl && analyzed.normalizedUrl !== singleUrl))) {
      resetAnalyzedSelections();
    }
  }, [analyzed, isSingleLink, singleUrl]);

  if (!newDownloadOpen) return null;

  const handlePasteFromClipboard = async () => {
    const clip = await window.novafetch.app.readClipboardUrl();
    if (!clip) {
      pushToast('info', 'No supported link in clipboard', 'Copy an HTTP, HTTPS, FTP, or magnet link first.');
      return;
    }
    setLinksText((prev) => {
      const trimmed = prev.trimEnd();
      return trimmed ? `${trimmed}\n${clip}\n` : `${clip}\n`;
    });
    setError(null);
    requestAnimationFrame(() => textareaRef.current?.focus());
  };

  const handleAnalyze = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const target = singleUrl || linksText.trim().split(/\r?\n/)[0]?.trim() || '';
    const check = validateDownloadUrl(target);
    if (!check.valid) {
      setError(check.reason ?? 'Enter a valid URL to inspect.');
      return;
    }
    setError(null);
    setAnalyzing(true);
    try {
      const res = await window.novafetch.downloads.analyze(target, engineChoice);
      setAnalyzed(res);
      setFilename(res.filename);

      if (res.isPlaylist && res.playlistItems) {
        const initSel: Record<string, boolean> = {};
        for (const item of res.playlistItems.slice(0, 20)) initSel[item.url] = true;
        setSelectedPlaylistUrls(initSel);
        setDownloadType('video');
        setSelectedFormatId('');
        setSelectedAudioId('');
      } else if (res.formats && res.formats.length > 0) {
        const videoFmts = res.formats.filter((f) => f.hasVideo).sort((a, b) => (b.height ?? 0) - (a.height ?? 0));
        const audioFmts = res.formats.filter((f) => !f.hasVideo && f.hasAudio).sort((a, b) => (b.abrKbps ?? 0) - (a.abrKbps ?? 0));
        if (videoFmts.length > 0) {
          setDownloadType('video');
          setSelectedFormatId(videoFmts[0]?.formatId ?? '');
          setSelectedAudioId(audioFmts[0]?.formatId ?? '');
        } else if (audioFmts.length > 0) {
          // Audio-only source (e.g. SoundCloud, podcasts): select audio-only mode cleanly
          setDownloadType('audio');
          setSelectedFormatId('');
          setSelectedAudioId(audioFmts[0]?.formatId ?? '');
        } else {
          setDownloadType('original');
          setSelectedFormatId('');
          setSelectedAudioId('');
        }
      } else {
        setDownloadType('original');
        setSelectedFormatId('');
        setSelectedAudioId('');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setAnalyzing(false);
    }
  };

  const buildConversionConfig = (): ConversionOptions | undefined => {
    if (presetId === 'none') return undefined;
    const preset = presets.find((p) => p.id === presetId);
    if (!preset) return undefined;
    return {
      ...preset.options,
      hardwareAccel: settings?.media.hardwareAccel ?? 'auto',
      allowCpuFallback: settings?.media.allowCpuFallback ?? true,
      keepOriginal: settings?.media.keepOriginalMedia ?? preset.options.keepOriginal,
    };
  };

  const handleSubmit = async (startImmediately: boolean) => {
    if (parsed.valid.length === 0) {
      setError('Paste at least one valid link (HTTP, HTTPS, FTP, or magnet).');
      return;
    }

    if (settings?.general.rememberLastDialogOptions !== false) {
      lastChoicesRef.current = { engineChoice, presetId, connections };
    }

    setSubmitting(true);
    setError(null);
    try {
      const conversion = buildConversionConfig();
      const customSaveDir =
        saveDir.trim() && saveDir.trim() !== (settings?.general.defaultDownloadDir ?? '').trim()
          ? saveDir.trim()
          : undefined;

      if (isSingleLink && analyzed?.isPlaylist && analyzed.playlistItems) {
        const chosen = analyzed.playlistItems.filter((item) => selectedPlaylistUrls[item.url]);
        if (chosen.length === 0) {
          setError('Select at least one playlist item.');
          setSubmitting(false);
          return;
        }
        await window.novafetch.downloads.enqueueBatch(
          chosen.map((item) => ({
            url: item.url,
            title: item.title,
            saveDir: customSaveDir,
            engine: 'yt-dlp',
            audioOnly: downloadType === 'audio',
            conversion,
            startImmediately,
            deferAnalysis: true,
            origin: 'desktop',
          })),
        );
        pushToast('success', `Added ${chosen.length} playlist items to queue`);
      } else if (parsed.valid.length === 1) {
        const targetUrl = analyzed?.normalizedUrl ?? parsed.valid[0]!;
        await window.novafetch.downloads.enqueue({
          url: targetUrl,
          title: analyzed?.title,
          filename: filename.trim() || undefined,
          saveDir: customSaveDir,
          engine: analyzed?.engine ?? engineChoice,
          connections,
          startImmediately,
          deferAnalysis: !analyzed,
          formatId: downloadType === 'video' && selectedFormatId ? selectedFormatId : undefined,
          audioFormatId: (downloadType === 'video' || downloadType === 'audio') && selectedAudioId ? selectedAudioId : undefined,
          audioOnly: downloadType === 'audio',
          subtitleLanguages: selectedSubLang ? [selectedSubLang] : undefined,
          conversion,
          expectedHash:
            expectedSha256.trim().length === 64
              ? { algorithm: 'sha256', value: expectedSha256.trim() }
              : undefined,
          origin: 'desktop',
        });
        pushToast('success', startImmediately ? 'Added to download queue' : 'Added to queue (paused)', filename || targetUrl);
      } else {
        await window.novafetch.downloads.enqueueBatch(
          parsed.valid.map((link) => ({
            url: link,
            saveDir: customSaveDir,
            engine: engineChoice,
            connections,
            conversion,
            startImmediately,
            deferAnalysis: true,
            origin: 'desktop',
          })),
        );
        pushToast(
          'success',
          `Added ${parsed.valid.length} links to queue`,
          startImmediately ? 'Videos auto-save as MP4 · Other files as original' : 'Added paused',
        );
      }

      closeNewDownload();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const videoFormats = (analyzed?.formats ?? []).filter((f) => f.hasVideo).sort((a, b) => (b.height ?? 0) - (a.height ?? 0));
  const audioFormats = (analyzed?.formats ?? []).filter((f) => !f.hasVideo && f.hasAudio).sort((a, b) => (b.abrKbps ?? 0) - (a.abrKbps ?? 0));

  const queueButtonLabel =
    parsed.valid.length > 1 ? `Add ${parsed.valid.length} Links to Queue` : 'Add to Queue';

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: 'any' } as Record<string, string>)}
      aria-labelledby={titleId}
      data-testid="new-download-modal"
      onClose={closeNewDownload}
      onCancel={(e) => {
        e.preventDefault();
        closeNewDownload();
      }}
      className="m-auto w-[min(40rem,calc(100vw-2rem))] max-h-[88vh] p-0 rounded-xl bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden open:flex open:flex-col"
    >
      {/* Header */}
      <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
        <div>
          <h1 id={titleId} className="text-sm font-semibold text-slate-900 dark:text-white">
            Add Downloads
          </h1>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Paste a link and press Enter to add more. Videos save as MP4 automatically; other files download normally.
          </p>
        </div>
        <button
          type="button"
          aria-label="Close"
          onClick={closeNewDownload}
          className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-5 space-y-3.5 text-xs">
        {/* Multi-link Paste Area */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="nf-new-download-urls" className="font-medium text-slate-700 dark:text-slate-300">
              Download Link(s)
            </label>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handlePasteFromClipboard()}
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                title="Append link(s) from clipboard"
              >
                <ClipboardPaste className="w-3 h-3" />
                <span>Paste</span>
              </button>
              <button
                type="button"
                data-testid="btn-analyze-url"
                disabled={analyzing || parsed.valid.length !== 1}
                onClick={() => void handleAnalyze()}
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-[11px] font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-45 cursor-pointer"
                title="Optional: inspect formats, quality, or subtitles for a single link"
              >
                {analyzing ? <Loader2 className="w-3 h-3 animate-spin" /> : <Search className="w-3 h-3" />}
                <span>Inspect</span>
              </button>
            </div>
          </div>

          <textarea
            id="nf-new-download-urls"
            ref={textareaRef}
            data-testid="input-new-download-url"
            rows={4}
            autoFocus
            value={linksText}
            onChange={(e) => {
              setLinksText(e.target.value);
              if (error) setError(null);
            }}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && parsed.valid.length > 0 && !submitting) {
                e.preventDefault();
                void handleSubmit(true);
              }
            }}
            placeholder={
              'Paste a link here, then press Enter to add another link...\nhttps://www.youtube.com/watch?v=...\nhttps://example.com/file.zip'
            }
            className="w-full px-3 py-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 font-mono text-[12px] leading-relaxed resize-y min-h-[96px]"
          />

          <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
            <span>
              {parsed.valid.length > 0 ? (
                <>
                  <strong className="text-blue-600 dark:text-blue-400">
                    {parsed.valid.length} link{parsed.valid.length === 1 ? '' : 's'} ready
                  </strong>
                  {parsed.invalid > 0 && (
                    <span className="text-amber-600 dark:text-amber-400"> · {parsed.invalid} invalid line{parsed.invalid === 1 ? '' : 's'} ignored</span>
                  )}
                </>
              ) : parsed.invalid > 0 ? (
                <span className="text-amber-600 dark:text-amber-400">
                  {parsed.invalid} invalid line{parsed.invalid === 1 ? '' : 's'} — paste full http://, https://, ftp://, or magnet: links
                </span>
              ) : (
                'Press Enter after each link to add as many links as you want'
              )}
            </span>
            <span className="hidden sm:inline text-slate-400">Ctrl+Enter to queue</span>
          </div>
        </div>

        {error && (
          <div className="p-3 rounded-md bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {/* Optional Discovered Source Preview (only shown if user clicked Inspect) */}
        {analyzed && (
          <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 space-y-2.5">
            <div className="flex items-start gap-3">
              {analyzed.thumbnail && (
                <img
                  src={analyzed.thumbnail}
                  alt=""
                  className="w-24 h-14 rounded object-cover bg-slate-200 dark:bg-slate-800 shrink-0"
                />
              )}
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {analyzed.title}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5">
                  <span>Site: {analyzed.site}</span>
                  <span>Engine: {analyzed.engine}</span>
                  {analyzed.fileSizeBytes && <span>Size: {formatBytes(analyzed.fileSizeBytes)}</span>}
                  {analyzed.durationSec && (
                    <span>
                      Duration: {Math.floor(analyzed.durationSec / 60)}:{String(Math.floor(analyzed.durationSec % 60)).padStart(2, '0')}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {analyzed.unsupportedReason && (
              <div className="p-2.5 rounded bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-300 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{analyzed.unsupportedReason}</span>
              </div>
            )}

            {analyzed.isPlaylist && analyzed.playlistItems && (
              <div className="space-y-1.5">
                <div className="font-medium text-slate-700 dark:text-slate-300">
                  Playlist Items ({analyzed.playlistCount})
                </div>
                <div className="max-h-36 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
                  {analyzed.playlistItems.map((item) => (
                    <label
                      key={item.url}
                      className="flex items-center gap-2 px-2.5 py-1.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50"
                    >
                      <input
                        type="checkbox"
                        checked={Boolean(selectedPlaylistUrls[item.url])}
                        onChange={(e) =>
                          setSelectedPlaylistUrls((prev) => ({ ...prev, [item.url]: e.target.checked }))
                        }
                      />
                      <span className="truncate flex-1 text-slate-800 dark:text-slate-200">
                        {item.index}. {item.title}
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            )}

            {(videoFormats.length > 0 || audioFormats.length > 0) && !analyzed.isPlaylist && (
              <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div className="flex gap-2">
                  {videoFormats.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setDownloadType('video')}
                      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md border font-medium cursor-pointer ${
                        downloadType === 'video'
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      <Film className="w-3.5 h-3.5" />
                      <span>Video (MP4)</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setDownloadType('audio')}
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-md border font-medium cursor-pointer ${
                      downloadType === 'audio'
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    <Music className="w-3.5 h-3.5" />
                    <span>Audio Only</span>
                  </button>
                </div>

                {downloadType === 'video' && videoFormats.length > 0 && (
                  <div>
                    <label className="block text-slate-500 dark:text-slate-400 mb-1">
                      Video Quality ({videoFormats.length} streams — saves as MP4)
                    </label>
                    <select
                      value={selectedFormatId}
                      onChange={(e) => setSelectedFormatId(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100"
                    >
                      {videoFormats.map((f) => (
                        <option key={f.formatId} value={f.formatId}>
                          {f.height ? `${f.height}p` : f.resolution || f.formatNote || f.formatId}
                          {f.fps ? ` ${f.fps}fps` : ''} · {f.ext.toUpperCase()} · {f.vcodec || 'video'}
                          {f.hasAudio ? ' (muxed)' : ' (auto-merges audio)'}
                          {f.filesizeBytes || f.filesizeApproxBytes
                            ? ` · ~${formatBytes(f.filesizeBytes ?? f.filesizeApproxBytes)}`
                            : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {audioFormats.length > 0 && (
                  <div>
                    <label className="block text-slate-500 dark:text-slate-400 mb-1">Audio Track</label>
                    <select
                      value={selectedAudioId}
                      onChange={(e) => setSelectedAudioId(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100"
                    >
                      <option value="">Best available audio</option>
                      {audioFormats.map((f) => (
                        <option key={f.formatId} value={f.formatId}>
                          {f.acodec || 'audio'} · {f.abrKbps ? `${f.abrKbps} kbps` : f.ext}
                          {f.language ? ` [${f.language}]` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {analyzed.subtitles && analyzed.subtitles.length > 0 && (
                  <div>
                    <label className="block text-slate-500 dark:text-slate-400 mb-1">Subtitles (Optional)</label>
                    <select
                      value={selectedSubLang}
                      onChange={(e) => setSelectedSubLang(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100"
                    >
                      <option value="">None</option>
                      {analyzed.subtitles.slice(0, 30).map((s) => (
                        <option key={`${s.language}-${s.isAutoGenerated}`} value={s.language}>
                          {s.name || s.language} ({s.ext}){s.isAutoGenerated ? ' [auto]' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Collapsible Advanced Options (hidden by default for zero-friction workflow) */}
        <details className="group rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40">
          <summary className="list-none px-3.5 py-2.5 flex items-center justify-between cursor-pointer select-none text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white">
            <span className="inline-flex items-center gap-2 font-medium">
              <SlidersHorizontal className="w-3.5 h-3.5 text-slate-400" />
              <span>Advanced Options</span>
              <span className="text-[11px] font-normal text-slate-400">
                (Folder, engine, conversion, connections)
              </span>
            </span>
            <ChevronRight className="w-3.5 h-3.5 text-slate-400 transition-transform group-open:rotate-90" />
          </summary>

          <div className="px-3.5 pb-3.5 pt-2 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Engine</label>
              <select
                aria-label="Download engine"
                value={engineChoice}
                onChange={(e) => setEngineChoice(e.target.value as 'auto' | 'aria2' | 'yt-dlp')}
                className="w-full px-2.5 py-1.5 rounded-md bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100"
              >
                <option value="auto">Auto (Videos → MP4, Files → Direct)</option>
                <option value="aria2">Direct File (aria2)</option>
                <option value="yt-dlp">Media Video (yt-dlp)</option>
              </select>
            </div>

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Post-Download Conversion</label>
              <select
                value={presetId}
                onChange={(e) => setPresetId(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-md bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100"
              >
                <option value="none">Default (MP4 for videos, original for files)</option>
                {presets.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.options.outputFormat.toUpperCase()})
                  </option>
                ))}
              </select>
            </div>

            {parsed.valid.length <= 1 && (
              <div className="md:col-span-2">
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Custom File Name</label>
                <input
                  type="text"
                  value={filename}
                  onChange={(e) => setFilename(e.target.value)}
                  placeholder="Auto-detected from source"
                  className="w-full px-2.5 py-1.5 rounded-md bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100"
                />
              </div>
            )}

            <div className="md:col-span-2">
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Save Location</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={saveDir}
                  onChange={(e) => setSaveDir(e.target.value)}
                  className="flex-1 px-2.5 py-1.5 rounded-md bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const picked = await window.novafetch.app.selectDirectory(saveDir);
                    if (picked) setSaveDir(picked);
                  }}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>Browse</span>
                </button>
              </div>
            </div>

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Connections (aria2)</label>
              <div className="flex gap-1.5">
                {CONNECTION_PRESETS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setConnections(c)}
                    className={`flex-1 py-1 rounded border text-center font-medium cursor-pointer tabular-nums ${
                      connections === c
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-white dark:bg-slate-950 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>
            </div>

            {parsed.valid.length <= 1 && (
              <div>
                <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Optional SHA-256 Checksum
                </label>
                <input
                  type="text"
                  value={expectedSha256}
                  onChange={(e) => setExpectedSha256(e.target.value)}
                  placeholder="64-character hex hash to verify"
                  className="w-full px-2.5 py-1.5 rounded-md bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 font-mono text-[11px]"
                />
              </div>
            )}
          </div>
        </details>
      </div>

      {/* Footer */}
      <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50/70 dark:bg-slate-950/60 shrink-0">
        <button
          type="button"
          onClick={closeNewDownload}
          className="px-3.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
        >
          Cancel
        </button>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={submitting || parsed.valid.length === 0 || Boolean(analyzed?.unsupportedReason)}
            onClick={() => void handleSubmit(false)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
          >
            <Clock className="w-3.5 h-3.5" />
            <span>Add Paused</span>
          </button>
          <button
            type="button"
            data-testid="btn-confirm-download"
            disabled={submitting || parsed.valid.length === 0 || Boolean(analyzed?.unsupportedReason)}
            onClick={() => void handleSubmit(true)}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium disabled:opacity-50 cursor-pointer"
          >
            {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ListPlus className="w-3.5 h-3.5" />}
            <span>{queueButtonLabel}</span>
          </button>
        </div>
      </div>
    </dialog>
  );
};
