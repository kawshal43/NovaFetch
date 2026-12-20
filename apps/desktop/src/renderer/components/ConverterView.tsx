import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Cpu,
  Download,
  FilePlus,
  FolderOpen,
  Info,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  AUDIO_FORMATS,
  type AudioCodec,
  type ConversionMode,
  type ConversionOptions,
  type HardwareAccelPreference,
  type MediaProbeResult,
  type OutputFormat,
  VIDEO_CONTAINERS,
  type VideoCodec,
  formatBytes,
  formatEta,
} from '@novafetch/shared';
import {
  CONTAINER_COMPATIBILITY_MATRIX,
  isAudioOnlyFormat,
  validateConversionOptions,
} from '@novafetch/media-core/compatibility';
import { useAppStore } from '../store/useAppStore';

interface QueuedInputFile {
  path: string;
  name: string;
  probe?: MediaProbeResult;
  probeError?: string;
}

export const ConverterView: React.FC = () => {
  const {
    conversions,
    presets,
    hwReport,
    settings,
    refreshEnginesAndHardware,
    refreshPresets,
    pushToast,
  } = useAppStore();

  const [files, setFiles] = useState<QueuedInputFile[]>([]);
  const [selectedPresetId, setSelectedPresetId] = useState<string>('max-compatibility');
  const [mode, setMode] = useState<ConversionMode>('smart');
  const [outputFormat, setOutputFormat] = useState<OutputFormat>('mp4');
  const [videoCodec, setVideoCodec] = useState<VideoCodec>('h264');
  const [audioCodec, setAudioCodec] = useState<AudioCodec>('aac');
  const [resolution, setResolution] = useState<string>('original');
  const [fps, setFps] = useState<string>('original');
  const [cfr, setCfr] = useState<boolean>(false);
  const [crf, setCrf] = useState<number>(20);
  const [audioBitrate, setAudioBitrate] = useState<number>(192);
  const [sampleRate, setSampleRate] = useState<number>(48000);
  const [channels, setChannels] = useState<number>(2);
  const [bitDepth, setBitDepth] = useState<16 | 24>(24);
  const [proresProfile, setProresProfile] = useState<ConversionOptions['proresProfile']>(undefined);
  const [dnxhdProfile, setDnxhdProfile] = useState<string | undefined>(undefined);
  const [mxfBroadcastProfile, setMxfBroadcastProfile] = useState<ConversionOptions['mxfBroadcastProfile']>(undefined);
  const [videoBitrateKbps, setVideoBitrateKbps] = useState<number | undefined>(undefined);
  const [encoderPreset, setEncoderPreset] = useState<string | undefined>(undefined);
  const [hwAccel, setHwAccel] = useState<HardwareAccelPreference>(settings?.media.hardwareAccel ?? 'auto');
  const [allowFallback, setAllowFallback] = useState<boolean>(settings?.media.allowCpuFallback ?? true);
  const [keepOriginal, setKeepOriginal] = useState<boolean>(true);
  const [outputDir, setOutputDir] = useState<string>(settings?.general.defaultDownloadDir ?? '');
  const outputDirEditedRef = useRef(false);
  const [customPresetName, setCustomPresetName] = useState<string>('');
  const [probingHw, setProbingHw] = useState(false);

  useEffect(() => {
    if (!outputDirEditedRef.current && settings?.general.defaultDownloadDir) {
      setOutputDir(settings.general.defaultDownloadDir);
    }
  }, [settings?.general.defaultDownloadDir]);

  const rule = CONTAINER_COMPATIBILITY_MATRIX[outputFormat];
  const audioOnly = isAudioOnlyFormat(outputFormat);

  const applyPreset = (id: string) => {
    setSelectedPresetId(id);
    const p = presets.find((x) => x.id === id);
    if (!p) return;
    setMode(p.options.mode);
    setOutputFormat(p.options.outputFormat);
    if (p.options.videoCodec) setVideoCodec(p.options.videoCodec);
    if (p.options.audioCodec) setAudioCodec(p.options.audioCodec);
    setResolution(p.options.resolution ?? 'original');
    setFps(p.options.fps !== undefined ? String(p.options.fps) : 'original');
    setCfr(Boolean(p.options.constantFrameRate));
    if (p.options.crf !== undefined) setCrf(p.options.crf);
    if (p.options.audioBitrateKbps !== undefined) setAudioBitrate(p.options.audioBitrateKbps);
    if (p.options.sampleRate !== undefined) setSampleRate(p.options.sampleRate);
    if (p.options.channels !== undefined) setChannels(p.options.channels);
    if (p.options.bitDepth !== undefined) setBitDepth(p.options.bitDepth);
    setProresProfile(p.options.proresProfile);
    setDnxhdProfile(p.options.dnxhdProfile);
    setMxfBroadcastProfile(p.options.mxfBroadcastProfile);
    setVideoBitrateKbps(p.options.videoBitrateKbps);
    setEncoderPreset(p.options.encoderPreset);
    setHwAccel(p.options.hardwareAccel);
    setKeepOriginal(p.options.keepOriginal);
  };

  const handleFormatChange = (nextFmt: OutputFormat) => {
    setOutputFormat(nextFmt);
    const nextRule = CONTAINER_COMPATIBILITY_MATRIX[nextFmt];
    if (!nextRule.audioOnly && nextRule.defaultVideoCodec && !nextRule.allowedVideoCodecs.includes(videoCodec)) {
      setVideoCodec(nextRule.defaultVideoCodec);
    }
    if (!nextRule.allowedAudioCodecs.includes(audioCodec)) {
      setAudioCodec(nextRule.defaultAudioCodec);
    }
  };

  const isPcmOutput =
    audioCodec === 'pcm_s24le' ||
    audioCodec === 'pcm_s24be' ||
    audioCodec === 'pcm_s16le' ||
    outputFormat === 'wav' ||
    outputFormat === 'aiff';

  const buildOptions = (): ConversionOptions => ({
    mode,
    presetId: selectedPresetId !== 'custom' ? selectedPresetId : undefined,
    outputFormat,
    audioOnly,
    videoCodec: audioOnly ? undefined : videoCodec,
    audioCodec,
    resolution: audioOnly ? undefined : resolution,
    fps: audioOnly ? undefined : fps === 'original' ? 'original' : Number(fps),
    constantFrameRate: audioOnly ? undefined : cfr,
    crf: audioOnly || videoBitrateKbps ? undefined : crf,
    videoBitrateKbps: audioOnly ? undefined : videoBitrateKbps,
    encoderPreset: audioOnly ? undefined : encoderPreset,
    proresProfile: audioOnly ? undefined : proresProfile,
    dnxhdProfile: audioOnly ? undefined : dnxhdProfile,
    mxfBroadcastProfile: audioOnly ? undefined : mxfBroadcastProfile,
    audioBitrateKbps: audioBitrate,
    sampleRate,
    channels,
    bitDepth: isPcmOutput ? bitDepth : undefined,
    fastStart: rule.supportsFastStart,
    hardwareAccel: hwAccel,
    allowCpuFallback: allowFallback,
    keepOriginal,
  });

  const validation = useMemo(
    () => validateConversionOptions(buildOptions(), files[0]?.probe, hwReport ?? undefined),
    [
      mode,
      outputFormat,
      videoCodec,
      audioCodec,
      resolution,
      fps,
      cfr,
      crf,
      videoBitrateKbps,
      encoderPreset,
      proresProfile,
      dnxhdProfile,
      mxfBroadcastProfile,
      audioBitrate,
      sampleRate,
      channels,
      bitDepth,
      hwAccel,
      allowFallback,
      files,
      hwReport,
    ],
  );

  const addFilePaths = async (paths: string[]) => {
    const newItems: QueuedInputFile[] = [];
    for (const p of paths) {
      if (files.some((f) => f.path === p)) continue;
      const name = p.split(/[/\\]/).pop() ?? p;
      try {
        const probe = await window.novafetch.converter.probeFile(p);
        newItems.push({ path: p, name, probe });
      } catch (err) {
        newItems.push({ path: p, name, probeError: err instanceof Error ? err.message : String(err) });
      }
    }
    if (newItems.length > 0) setFiles((prev) => [...prev, ...newItems]);
  };

  const handleBrowseFiles = async () => {
    const picked = await window.novafetch.app.selectFiles([
      {
        name: 'Media Files',
        extensions: ['mp4', 'mkv', 'mov', 'webm', 'avi', 'm4v', 'mxf', 'ts', 'flv', 'mp3', 'wav', 'flac', 'm4a', 'aac', 'ogg', 'opus', 'aiff'],
      },
      { name: 'All Files', extensions: ['*'] },
    ]);
    if (picked.length > 0) await addFilePaths(picked);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    const dropped = Array.from(e.dataTransfer.files)
      .map((f) => window.novafetch.app.getPathForFile(f) || (f as File & { path?: string }).path || '')
      .filter((p): p is string => Boolean(p));
    if (dropped.length > 0) await addFilePaths(dropped);
  };

  const handleStartConversion = async () => {
    if (files.length === 0) {
      pushToast('warning', 'Add at least one media file first');
      return;
    }
    if (!validation.valid) {
      pushToast('error', 'Fix incompatible codec/container settings before converting');
      return;
    }
    const targetDir = outputDir.trim() || settings?.general.defaultDownloadDir || '';
    if (!targetDir) {
      pushToast('error', 'Choose an output directory');
      return;
    }

    const opts = buildOptions();
    let queuedCount = 0;
    const remaining: QueuedInputFile[] = [];
    for (const f of files) {
      if (f.probeError) {
        remaining.push(f);
        continue;
      }
      try {
        await window.novafetch.converter.enqueue({
          inputPath: f.path,
          outputDir: targetDir,
          options: opts,
        });
        queuedCount++;
      } catch (err) {
        remaining.push(f);
        pushToast('error', `Failed to queue ${f.name}`, err instanceof Error ? err.message : String(err));
      }
    }
    if (queuedCount > 0) {
      pushToast('success', `Queued ${queuedCount} file${queuedCount > 1 ? 's' : ''} for conversion`);
      setFiles(remaining);
    } else {
      pushToast('warning', 'No valid media files were queued', 'Remove files with probe errors before converting.');
    }
  };

  const handleSaveCustomPreset = async () => {
    if (!customPresetName.trim()) return;
    await window.novafetch.converter.savePreset({
      name: customPresetName.trim(),
      description: `Custom ${outputFormat.toUpperCase()} (${audioOnly ? audioCodec : `${videoCodec}/${audioCodec}`})`,
      category: 'custom',
      options: buildOptions(),
    });
    await refreshPresets();
    setCustomPresetName('');
    pushToast('success', 'Custom preset saved');
  };

  const activePreset = presets.find((p) => p.id === selectedPresetId);
  const verifiedHwList = hwReport ? Object.entries(hwReport.availableHardwareCodecs) : [];

  return (
    <div
      data-testid="converter-view"
      className="h-full overflow-y-auto p-5 space-y-5"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => void handleDrop(e)}
    >
      {/* Top Hardware Banner */}
      <div className="p-3.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-blue-600/10 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
            <Cpu className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="text-[13px] font-semibold text-slate-900 dark:text-slate-100">
              Media Conversion Engine (FFmpeg + FFprobe)
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {!hwReport
                ? 'Probing GPU encoders...'
                : verifiedHwList.length > 0
                  ? `Verified GPU Encoders: ${verifiedHwList.map(([k, v]) => `${k.toUpperCase()} (${v})`).join(', ')} · CPU fallback ready`
                  : 'No hardware GPU encoders verified on this PC — CPU software encoding active'}
            </div>
          </div>
        </div>
        <button
          type="button"
          disabled={probingHw}
          onClick={async () => {
            setProbingHw(true);
            await refreshEnginesAndHardware(true);
            setProbingHw(false);
            pushToast('info', 'Hardware encoder probe completed');
          }}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${probingHw ? 'animate-spin' : ''}`} />
          <span>Re-probe GPU</span>
        </button>
      </div>

      {/* Main Two-Column Converter Workbench */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left: Input Dropzone + File List */}
        <div className="lg:col-span-5 space-y-3">
          <div className="p-5 rounded-lg border-2 border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-center">
            <FilePlus className="w-7 h-7 mx-auto text-blue-600 dark:text-blue-400 mb-2" />
            <div className="text-[13px] font-medium text-slate-800 dark:text-slate-200">
              Drag &amp; drop local video or audio files here
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              Works 100% offline. Every file is inspected with FFprobe before encoding.
            </p>
            <button
              type="button"
              data-testid="btn-add-converter-files"
              onClick={() => void handleBrowseFiles()}
              className="mt-3 px-3.5 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium cursor-pointer"
            >
              Browse Local Files
            </button>
          </div>

          {files.length > 0 && (
            <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800">
              {files.map((f) => (
                <div key={f.path} className="p-3 flex items-start justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 dark:text-slate-100 truncate">{f.name}</div>
                    {f.probe ? (
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                        {f.probe.videoStream
                          ? `${f.probe.videoStream.width}x${f.probe.videoStream.height} ${f.probe.videoStream.codecName.toUpperCase()} ${f.probe.videoStream.fps ? `${Math.round(f.probe.videoStream.fps)}fps` : ''}`
                          : 'Audio only'}
                        {f.probe.audioStream ? ` · ${f.probe.audioStream.codecName.toUpperCase()} ${f.probe.audioStream.sampleRate ?? ''}Hz` : ''}
                        {` · ${f.probe.durationSec.toFixed(1)}s · ${formatBytes(f.probe.sizeBytes)}`}
                      </div>
                    ) : (
                      <div className="text-[11px] text-red-600 dark:text-red-400">{f.probeError}</div>
                    )}
                  </div>
                  <button
                    type="button"
                    aria-label={`Remove ${f.name}`}
                    onClick={() => setFiles((prev) => prev.filter((x) => x.path !== f.path))}
                    className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-400 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Right: Presets + Compatibility-Guarded Conversion Controls */}
        <div className="lg:col-span-7 p-4 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4 text-xs">
          {/* Preset Picker & Export/Import */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="font-semibold text-slate-800 dark:text-slate-200">Production Preset</label>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={async () => {
                    const p = await window.novafetch.converter.exportPresets();
                    if (p) pushToast('success', 'Custom presets exported', p);
                  }}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-[11px] hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  <span>Export</span>
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const imported = await window.novafetch.converter.importPresets();
                    if (imported.length > 0) {
                      await refreshPresets();
                      pushToast('success', `Imported ${imported.length} custom preset(s)`);
                    }
                  }}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-200 dark:border-slate-700 text-[11px] hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Upload className="w-3 h-3" />
                  <span>Import</span>
                </button>
              </div>
            </div>
            <select
              data-testid="select-converter-preset"
              value={selectedPresetId}
              onChange={(e) => applyPreset(e.target.value)}
              className="w-full px-2.5 py-2 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100"
            >
              {presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} — {p.description}
                </option>
              ))}
            </select>
            {activePreset?.honestNotice && (
              <div className="p-2.5 rounded bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900 text-blue-800 dark:text-blue-200 flex items-start gap-2 text-[11px]">
                <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{activePreset.honestNotice}</span>
              </div>
            )}
          </div>

          {/* Controls Grid */}
          <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
            <div>
              <label className="block text-slate-500 dark:text-slate-400 mb-1">Mode</label>
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as ConversionMode)}
                className="w-full px-2 py-1.5 rounded bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
              >
                <option value="original">Original (Keep)</option>
                <option value="smart">Smart (Remux if compatible)</option>
                <option value="custom">Custom Encode</option>
              </select>
            </div>

            <div>
              <label className="block text-slate-500 dark:text-slate-400 mb-1">Output Format</label>
              <select
                data-testid="select-output-format"
                value={outputFormat}
                onChange={(e) => handleFormatChange(e.target.value as OutputFormat)}
                className="w-full px-2 py-1.5 rounded bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
              >
                <optgroup label="Video Containers">
                  {VIDEO_CONTAINERS.map((c) => (
                    <option key={c} value={c}>{c.toUpperCase()}</option>
                  ))}
                </optgroup>
                <optgroup label="Audio Formats">
                  {AUDIO_FORMATS.map((a) => (
                    <option key={a} value={a}>{a.toUpperCase()}</option>
                  ))}
                </optgroup>
              </select>
            </div>

            {!audioOnly && (
              <div>
                <label className="block text-slate-500 dark:text-slate-400 mb-1">Video Codec</label>
                <select
                  value={videoCodec}
                  onChange={(e) => setVideoCodec(e.target.value as VideoCodec)}
                  className="w-full px-2 py-1.5 rounded bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
                >
                  {rule.allowedVideoCodecs.map((vc) => (
                    <option key={vc} value={vc}>{vc.toUpperCase()}</option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block text-slate-500 dark:text-slate-400 mb-1">Audio Codec</label>
              <select
                value={audioCodec}
                onChange={(e) => setAudioCodec(e.target.value as AudioCodec)}
                className="w-full px-2 py-1.5 rounded bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
              >
                {rule.allowedAudioCodecs.map((ac) => (
                  <option key={ac} value={ac}>{ac.toUpperCase()}</option>
                ))}
              </select>
            </div>

            {!audioOnly && (
              <>
                <div>
                  <label className="block text-slate-500 dark:text-slate-400 mb-1">Resolution</label>
                  <select
                    value={resolution}
                    onChange={(e) => setResolution(e.target.value)}
                    className="w-full px-2 py-1.5 rounded bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
                  >
                    <option value="original">Original</option>
                    <option value="3840x2160">4K (3840×2160)</option>
                    <option value="2560x1440">1440p (2560×1440)</option>
                    <option value="1920x1080">1080p (1920×1080)</option>
                    <option value="1280x720">720p (1280×720)</option>
                    <option value="854x480">480p (854×480)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-slate-500 dark:text-slate-400 mb-1">Frame Rate</label>
                  <select
                    value={fps}
                    onChange={(e) => setFps(e.target.value)}
                    className="w-full px-2 py-1.5 rounded bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
                  >
                    <option value="original">Original</option>
                    <option value="24">24 fps</option>
                    <option value="25">25 fps (PAL)</option>
                    <option value="29.97">29.97 fps (NTSC)</option>
                    <option value="30">30 fps</option>
                    <option value="60">60 fps</option>
                  </select>
                </div>

                <div>
                  <label className="block text-slate-500 dark:text-slate-400 mb-1">Quality (CRF / CQ: {crf})</label>
                  <input
                    type="range"
                    min={14}
                    max={34}
                    value={crf}
                    onChange={(e) => setCrf(Number(e.target.value))}
                    className="w-full accent-blue-600"
                  />
                </div>
              </>
            )}

            <div>
              <label className="block text-slate-500 dark:text-slate-400 mb-1">Sample Rate</label>
              <select
                value={sampleRate}
                onChange={(e) => setSampleRate(Number(e.target.value))}
                className="w-full px-2 py-1.5 rounded bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
              >
                <option value={44100}>44.1 kHz</option>
                <option value={48000}>48 kHz</option>
                <option value={96000}>96 kHz</option>
              </select>
            </div>

            <div>
              <label className="block text-slate-500 dark:text-slate-400 mb-1">Hardware Acceleration</label>
              <select
                value={hwAccel}
                onChange={(e) => setHwAccel(e.target.value as HardwareAccelPreference)}
                className="w-full px-2 py-1.5 rounded bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
              >
                <option value="auto">Automatic (GPU if verified)</option>
                <option value="hardware">Prefer Hardware GPU</option>
                <option value="software">CPU Software Only</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap gap-4 pt-1">
            {!audioOnly && (
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={cfr} onChange={(e) => setCfr(e.target.checked)} />
                <span>Constant Frame Rate (CFR)</span>
              </label>
            )}
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={allowFallback} onChange={(e) => setAllowFallback(e.target.checked)} />
              <span>CPU Fallback if GPU fails</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input type="checkbox" checked={keepOriginal} onChange={(e) => setKeepOriginal(e.target.checked)} />
              <span>Keep Original File</span>
            </label>
          </div>

          {/* Validation errors / honest quality advisories */}
          {validation.issues.length > 0 && (
            <div className="space-y-1.5">
              {validation.issues.map((issue) => (
                <div
                  key={issue.code}
                  className={`p-2 rounded border flex items-start gap-2 text-[11px] ${
                    issue.severity === 'error'
                      ? 'bg-red-50 dark:bg-red-950/50 border-red-200 dark:border-red-900 text-red-700 dark:text-red-300'
                      : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-200'
                  }`}
                >
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{issue.message}</span>
                </div>
              ))}
            </div>
          )}

          {/* Output folder + Save custom preset + Start */}
          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex gap-2">
              <input
                type="text"
                value={outputDir}
                onChange={(e) => {
                  outputDirEditedRef.current = true;
                  setOutputDir(e.target.value);
                }}
                placeholder="Output directory"
                className="flex-1 px-2.5 py-1.5 rounded bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700"
              />
              <button
                type="button"
                onClick={async () => {
                  const picked = await window.novafetch.app.selectDirectory(outputDir);
                  if (picked) {
                    outputDirEditedRef.current = true;
                    setOutputDir(picked);
                  }
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>Output Folder</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={customPresetName}
                  onChange={(e) => setCustomPresetName(e.target.value)}
                  placeholder="Save settings as preset..."
                  className="px-2.5 py-1.5 rounded bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 w-44"
                />
                <button
                  type="button"
                  disabled={!customPresetName.trim()}
                  onClick={() => void handleSaveCustomPreset()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Save Preset</span>
                </button>
              </div>

              <button
                type="button"
                data-testid="btn-start-conversion"
                disabled={files.length === 0 || !validation.valid}
                onClick={() => void handleStartConversion()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-blue-600 hover:bg-blue-700 text-white font-medium disabled:opacity-50 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                <span>Convert {files.length > 0 ? `(${files.length})` : ''}</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Conversion Queue */}
      <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h3 className="text-[13px] font-semibold text-slate-800 dark:text-slate-200">
            Conversion Queue ({conversions.length})
          </h3>
        </div>
        {conversions.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
            No conversion jobs yet. Add files above and click Convert.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {conversions.map((c) => (
              <div key={c.id} className="p-3.5 flex items-center justify-between gap-4">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                      {c.outputPath ? c.outputPath.split(/[/\\]/).pop() : c.inputPath.split(/[/\\]/).pop()}
                    </span>
                    {c.encoderUsed && (
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                          c.hardwareAccelerated
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {c.hardwareAccelerated ? `GPU: ${c.encoderUsed}` : `CPU: ${c.encoderUsed}`}
                      </span>
                    )}
                    <span className="capitalize text-[11px] text-slate-500">{c.state}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="flex-1 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${c.state === 'completed' ? 'bg-emerald-500' : c.state === 'failed' ? 'bg-red-500' : 'bg-blue-600'}`}
                        style={{ width: `${Math.min(100, c.progress)}%` }}
                      />
                    </div>
                    <span className="tabular-nums text-[11px] text-slate-500 w-24 text-right">
                      {c.progress.toFixed(0)}% {c.speedRatio > 0 ? `(${c.speedRatio.toFixed(1)}x)` : ''}
                    </span>
                    {c.etaSec !== null && c.state === 'converting' && (
                      <span className="tabular-nums text-[11px] text-slate-400">{formatEta(c.etaSec)}</span>
                    )}
                  </div>
                  {c.fallbackReason && (
                    <div className="text-[11px] text-amber-600 dark:text-amber-400">{c.fallbackReason}</div>
                  )}
                  {c.errorMessage && (
                    <div className="text-[11px] text-red-600 dark:text-red-400">{c.errorMessage}</div>
                  )}
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {(c.state === 'converting' || c.state === 'queued' || c.state === 'probing') && (
                    <button
                      type="button"
                      onClick={() => void window.novafetch.converter.cancel(c.id)}
                      className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
                      title="Cancel"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {(c.state === 'failed' || c.state === 'cancelled') && (
                    <button
                      type="button"
                      onClick={() => void window.novafetch.converter.retry(c.id)}
                      className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-blue-600 cursor-pointer"
                      title="Retry"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {c.state === 'completed' && c.outputPath && (
                    <button
                      type="button"
                      onClick={() => void window.novafetch.app.showInFolder(c.outputPath!)}
                      className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
                      title="Open output folder"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={async () => {
                      await window.novafetch.converter.remove(c.id);
                      const next = await window.novafetch.converter.list();
                      useAppStore.setState({ conversions: next });
                    }}
                    className="p-1.5 rounded hover:bg-red-100 dark:hover:bg-red-950/60 text-slate-400 hover:text-red-600 cursor-pointer"
                    title="Remove from queue"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
