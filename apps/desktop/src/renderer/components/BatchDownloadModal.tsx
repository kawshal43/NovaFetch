import React, { useEffect, useState } from 'react';
import { FolderOpen, ListPlus, Loader2, X } from 'lucide-react';
import { validateDownloadUrl } from '@novafetch/shared';
import { useAppStore } from '../store/useAppStore';

export const BatchDownloadModal: React.FC = () => {
  const { batchModalOpen, setBatchModalOpen, settings, pushToast } = useAppStore();
  const [text, setText] = useState('');
  const [saveDir, setSaveDir] = useState(settings?.general.defaultDownloadDir ?? '');
  const [startImmediately, setStartImmediately] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (batchModalOpen) {
      setSaveDir(settings?.general.defaultDownloadDir ?? '');
    }
  }, [batchModalOpen, settings?.general.defaultDownloadDir]);

  if (!batchModalOpen) return null;

  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const validUrls = lines.filter((u) => validateDownloadUrl(u).valid);
  const invalidCount = lines.length - validUrls.length;

  const handleEnqueue = async () => {
    if (validUrls.length === 0) return;
    setSubmitting(true);
    const trimmedSaveDir = saveDir.trim();
    const defaultDir = (settings?.general.defaultDownloadDir ?? '').trim();
    const customSaveDir = trimmedSaveDir && trimmedSaveDir !== defaultDir ? trimmedSaveDir : undefined;
    try {
      await window.novafetch.downloads.enqueueBatch(
        validUrls.map((url) => ({
          url,
          saveDir: customSaveDir,
          engine: 'auto',
          startImmediately,
          origin: 'desktop',
        })),
      );
      pushToast('success', `Queued ${validUrls.length} downloads`);
      setText('');
      setBatchModalOpen(false);
    } catch (err) {
      pushToast('error', 'Batch enqueue failed', err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Batch Download"
      className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-[2px] flex items-center justify-center p-4"
    >
      <div className="w-full max-w-xl rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ListPlus className="w-4 h-4 text-blue-600" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Batch Download</h2>
          </div>
          <button
            type="button"
            onClick={() => setBatchModalOpen(false)}
            className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3 text-xs">
          <div>
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              Paste one URL per line (HTTP, HTTPS, FTP, or magnet)
            </label>
            <textarea
              rows={7}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={"https://example.com/file1.zip\nhttps://example.com/file2.mp4"}
              className="w-full p-2.5 rounded-md bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 font-mono text-xs"
            />
            <div className="mt-1 text-[11px] text-slate-500">
              {validUrls.length} valid URL{validUrls.length === 1 ? '' : 's'}
              {invalidCount > 0 && <span className="text-amber-600 dark:text-amber-400"> · {invalidCount} invalid ignored</span>}
            </div>
          </div>

          <div>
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
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>Browse</span>
              </button>
            </div>
          </div>

          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={startImmediately}
              onChange={(e) => setStartImmediately(e.target.checked)}
            />
            <span className="text-slate-700 dark:text-slate-300">Start downloading immediately</span>
          </label>
        </div>

        <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2 bg-slate-50/70 dark:bg-slate-950/60">
          <button
            type="button"
            onClick={() => setBatchModalOpen(false)}
            className="px-3.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 text-xs font-medium cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={submitting || validUrls.length === 0}
            onClick={() => void handleEnqueue()}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium disabled:opacity-50 cursor-pointer"
          >
            {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>Queue {validUrls.length} Downloads</span>
          </button>
        </div>
      </div>
    </div>
  );
};
