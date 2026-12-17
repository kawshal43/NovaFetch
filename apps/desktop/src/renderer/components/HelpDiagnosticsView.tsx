import React from 'react';
import { CheckCircle2, Cpu, Download, RefreshCw, Shield, XCircle } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';

export const HelpDiagnosticsView: React.FC = () => {
  const { engines, hwReport, appInfo, nativeHostStatus, refreshEnginesAndHardware, pushToast } = useAppStore();

  return (
    <div data-testid="diagnostics-view" className="h-full overflow-y-auto p-5 space-y-5 text-xs">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">Help &amp; System Diagnostics</h2>
          <p className="text-slate-500 dark:text-slate-400">
            Real-time engine health, GPU hardware encoder verification, and Chrome Native Messaging status
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={async () => {
              await refreshEnginesAndHardware(true);
              pushToast('success', 'Diagnostics refreshed');
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 font-medium cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Re-run Probes</span>
          </button>
          <button
            type="button"
            onClick={async () => {
              const out = await window.novafetch.app.exportLogs();
              if (out) pushToast('success', 'Sanitized logs saved', out);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-blue-600 text-white font-medium cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export Logs</span>
          </button>
        </div>
      </div>

      {/* Hardware Encoder Verification Matrix */}
      <div className="rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2 font-semibold text-[13px]">
            <Cpu className="w-4 h-4 text-blue-600" />
            <span>Hardware &amp; Software Encoder Probe ({hwReport?.gpuDevices.join(', ') || 'Detecting GPU...'})</span>
          </div>
          <span className="text-[11px] text-slate-500">
            Recommended: {hwReport?.recommendedVendor.toUpperCase() ?? '—'}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 uppercase">
              <tr>
                <th className="py-2 px-4">Encoder</th>
                <th className="py-2 px-3">Codec</th>
                <th className="py-2 px-3">Type</th>
                <th className="py-2 px-3">Verified on This PC</th>
                <th className="py-2 px-4">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {(hwReport?.encoders ?? []).map((enc) => (
                <tr key={`${enc.ffmpegName}-${enc.codec}`}>
                  <td className="py-2 px-4 font-mono font-medium">{enc.ffmpegName}</td>
                  <td className="py-2 px-3 uppercase">{enc.codec}</td>
                  <td className="py-2 px-3">{enc.hardware ? `GPU (${enc.vendor.toUpperCase()})` : 'CPU Software'}</td>
                  <td className="py-2 px-3">
                    {enc.verified ? (
                      <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-medium">
                        <CheckCircle2 className="w-3.5 h-3.5" /> Available
                        {enc.testLatencyMs !== undefined ? ` (${enc.testLatencyMs}ms)` : ''}
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-slate-400">
                        <XCircle className="w-3.5 h-3.5" /> Unavailable
                      </span>
                    )}
                  </td>
                  <td className="py-2 px-4 text-[11px] text-slate-500 truncate max-w-xs" title={enc.error ?? ''}>
                    {enc.error || (enc.hardware ? 'Real 1-frame encode succeeded' : 'Universal software fallback')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Engine Status Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
        {engines.map((eng) => (
          <div key={eng.name} className="p-3.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-1">
            <div className="flex items-center justify-between">
              <span className="font-semibold uppercase text-slate-900 dark:text-white">{eng.name}</span>
              <span className={eng.healthy ? 'text-emerald-600 font-medium' : 'text-red-600 font-medium'}>
                {eng.healthy ? 'Healthy' : 'Error'}
              </span>
            </div>
            <div className="text-[11px] text-slate-600 dark:text-slate-300 truncate">{eng.version || eng.error}</div>
            <div className="text-[10px] text-slate-400 font-mono truncate">{eng.path}</div>
          </div>
        ))}
      </div>

      {/* Chrome Extension Setup Guide */}
      <div className="p-4 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2">
        <div className="flex items-center gap-2 font-semibold text-[13px]">
          <Shield className="w-4 h-4 text-blue-600" />
          <span>Chrome Extension Installation (Unpacked Developer Workflow)</span>
        </div>
        <ol className="list-decimal list-inside space-y-1 text-slate-600 dark:text-slate-300">
          <li>Open Google Chrome and navigate to <code className="px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800">chrome://extensions</code>.</li>
          <li>Enable <strong>Developer mode</strong> in the top-right corner.</li>
          <li>Click <strong>Load unpacked</strong> and select the <code className="px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800">chrome-extension-unpacked</code> folder from the NovaFetch release package.</li>
          <li>Ensure Native Messaging Host is registered under <strong>Settings → Browser Integration</strong> (current status: <strong>{nativeHostStatus?.registered ? 'Registered' : 'Not Registered'}</strong>).</li>
        </ol>
        <div className="text-[11px] text-slate-500 pt-1">
          User Data Directory: <span className="font-mono">{appInfo?.userDataDir}</span>
        </div>
      </div>
    </div>
  );
};
