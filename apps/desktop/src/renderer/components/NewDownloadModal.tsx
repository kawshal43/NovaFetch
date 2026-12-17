import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Clock,
  Download,
  Film,
  FolderOpen,
  Loader2,
  Music,
  Search,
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

export const NewDownloadModal: React.FC = () => {
  const {
    newDownloadOpen,
    newDownloadInitialUrl,
    closeNewDownload,
    settings,
    presets,
    pushToast,
  } = useAppStore();

  const [url, setUrl] = useState('');
  const [engineChoice, setEngineChoice] = useState<'auto' | 'aria2' | 'yt-dlp'>('auto');
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzed, setAnalyzed] = useState<AnalyzedSource | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Configuration state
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

  useEffect(() => {
    if (!newDownloadOpen) return;
    setUrl(newDownloadInitialUrl);
    setAnalyzed(null);
    setError(null);
    setEngineChoice('auto');
    setPresetId('none');
    setFilename('');
    setExpectedSha256('');
    setSaveDir(settings?.general.defaultDownloadDir ?? '');
    setConnections(settings?.downloads.defaultConnections ?? 8);
  }, [newDownloadOpen, newDownloadInitialUrl, settings]);

  if (!newDownloadOpen) return null;

  const handleAnalyze = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const check = validateDownloadUrl(url);
    if (!check.valid) {
      setError(check.reason ?? 'Invalid URL');
      return;
    }
    setError(null);
    setAnalyzing(true);
    try {
      const res = await window.novafetch.downloads.analyze(url.trim(), engineChoice);
      setAnalyzed(res);
      setFilename(res.filename);

      if (res.isPlaylist && res.playlistItems) {
        const initSel: Record<string, boolean> = {};
        for (const item of res.playlistItems.slice(0, 20)) initSel[item.url] = true;
        setSelectedPlaylistUrls(initSel);
      } else if (res.formats && res.formats.length > 0) {
        setDownloadType('video');
        const videoFmts = res.formats.filter((f) => f.hasVideo).sort((a, b) => (b.height ?? 0) - (a.height ?? 0));
        const audioFmts = res.formats.filter((f) => !f.hasVideo && f.hasAudio).sort((a, b) => (b.abrKbps ?? 0) - (a.abrKbps ?? 0));
        setSelectedFormatId(videoFmts[0]?.formatId ?? res.formats[0]?.formatId ?? '');
        setSelectedAudioId(audioFmts[0]?.formatId ?? '');
      } else {
        setDownloadType('original');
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
    };
  };

  const handleSubmit = async (startImmediately: boolean) => {
    const targetUrl = analyzed?.normalizedUrl ?? url.trim();
    const check = validateDownloadUrl(targetUrl);
    if (!check.valid) {
      setError(check.reason ?? 'Invalid URL');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const conversion = buildConversionConfig();

      if (analyzed?.isPlaylist && analyzed.playlistItems) {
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
            saveDir: saveDir || undefined,
            engine: 'yt-dlp',
            audioOnly: downloadType === 'audio',
            conversion,
            startImmediately,
            origin: 'desktop',
          })),
        );
        pushToast('success', `Queued ${chosen.length} playlist items`);
      } else {
        await window.novafetch.downloads.enqueue({
          url: targetUrl,
          title: analyzed?.title,
          filename: filename.trim() || undefined,
          saveDir: saveDir || undefined,
          engine: analyzed?.engine ?? engineChoice,
          connections,
          startImmediately,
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
        pushToast('success', startImmediately ? 'Download started' : 'Added to queue (paused)', filename || targetUrl);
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

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="New Download"
      data-testid="new-download-modal"
      className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div className="w-full max-w-2xl max-h-[88vh] flex flex-col rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">New Download</h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Analyze direct files, media links, HLS/DASH streams, playlists, or magnet links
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
        <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
          {/* Step 1: URL & Analyze */}
          <form onSubmit={(e) => void handleAnalyze(e)} className="space-y-2">
            <label className="block font-medium text-slate-700 dark:text-slate-300">Source URL</label>
            <div className="flex gap-2">
              <input
                data-testid="input-new-download-url"
                type="text"
                autoFocus
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://example.com/file.zip or video page URL"
                className="flex-1 px-3 py-2 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 text-[13px]"
              />
              <select
                aria-label="Download engine"
                value={engineChoice}
                onChange={(e) => setEngineChoice(e.target.value as 'auto' | 'aria2' | 'yt-dlp')}
                className="px-2.5 py-2 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200"
              >
                <option value="auto">Auto Engine</option>
                <option value="aria2">Direct (aria2)</option>
                <option value="yt-dlp">Media (yt-dlp)</option>
              </select>
              <button
                type="submit"
                data-testid="btn-analyze-url"
                disabled={analyzing || !url.trim()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-medium hover:opacity-90 disabled:opacity-50 cursor-pointer shrink-0"
              >
                {analyzing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                <span>Analyze</span>
              </button>
            </div>
          </form>

          {error && (
            <div className="p-3 rounded-md bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-red-700 dark:text-red-300 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Step 2: Discovered Source Preview */}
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
                    {analyzed.durationSec && <span>Duration: {Math.floor(analyzed.durationSec / 60)}:{String(Math.floor(analyzed.durationSec % 60)).padStart(2, '0')}</span>}
                    <span>Resume: {analyzed.supportsResume ? 'Supported' : 'Not advertised'}</span>
                  </div>
                </div>
              </div>

              {analyzed.unsupportedReason && (
                <div className="p-2.5 rounded bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-300 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{analyzed.unsupportedReason}</span>
                </div>
              )}

              {/* Playlist selector */}
              {analyzed.isPlaylist && analyzed.playlistItems && (
                <div className="space-y-1.5">
                  <div className="font-medium text-slate-700 dark:text-slate-300">
                    Playlist Items ({analyzed.playlistCount})
                  </div>
                  <div className="max-h-36 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
                    {analyzed.playlistItems.map((item) => (
                      <label key={item.url} className="flex items-center gap-2 px-2.5 py-1.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/50">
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

              {/* Media quality selector (ONLY real discovered formats) */}
              {videoFormats.length > 0 && !analyzed.isPlaylist && (
                <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div className="flex gap-2">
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
                      <span>Video + Audio</span>
                    </button>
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

                  {downloadType === 'video' && (
                    <div>
                      <label className="block text-slate-500 dark:text-slate-400 mb-1">
                        Discovered Source Video Quality ({videoFormats.length} streams)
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
                            {f.hasAudio ? ' (muxed)' : ' (video-only, auto-merges audio)'}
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

          {/* Step 3: Output, Conversion Preset, Connections & Folder */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">File Name</label>
              <input
                type="text"
                value={filename}
                onChange={(e) => setFilename(e.target.value)}
                placeholder="Auto-detected from source"
                className="w-full px-2.5 py-1.5 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Post-Download Conversion</label>
              <select
                value={presetId}
                onChange={(e) => setPresetId(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100"
              >
                <option value="none">Original (No conversion)</option>
                {presets.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.options.outputFormat.toUpperCase()})
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2">
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">Save Location</label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={saveDir}
                  onChange={(e) => setSaveDir(e.target.value)}
                  className="flex-1 px-2.5 py-1.5 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100"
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
                        : 'bg-slate-50 dark:bg-slate-950 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                Optional SHA-256 Checksum
              </label>
              <input
                type="text"
                value={expectedSha256}
                onChange={(e) => setExpectedSha256(e.target.value)}
                placeholder="64-character hex hash to verify"
                className="w-full px-2.5 py-1.5 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 font-mono text-[11px]"
              />
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50/70 dark:bg-slate-950/60">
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
              disabled={submitting || !url.trim() || Boolean(analyzed?.unsupportedReason)}
              onClick={() => void handleSubmit(false)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              <Clock className="w-3.5 h-3.5" />
              <span>Add Paused</span>
            </button>
            <button
              type="button"
              data-testid="btn-confirm-download"
              disabled={submitting || !url.trim() || Boolean(analyzed?.unsupportedReason)}
              onClick={() => void handleSubmit(true)}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium disabled:opacity-50 cursor-pointer"
            >
              {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : analyzed ? <Check className="w-3.5 h-3.5" /> : <Download className="w-3.5 h-3.5" />}
              <span>Download Now</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
