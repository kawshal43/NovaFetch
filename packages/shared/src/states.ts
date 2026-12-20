export const DOWNLOAD_STATES = [
  'created',
  'analyzing',
  'awaiting_config',
  'queued',
  'connecting',
  'downloading',
  'pausing',
  'paused',
  'retrying',
  'merging',
  'converting',
  'verifying',
  'completed',
  'failed',
  'cancelled',
  'interrupted',
  'unsupported',
] as const;

export type DownloadState = (typeof DOWNLOAD_STATES)[number];

export const CONVERSION_STATES = [
  'queued',
  'probing',
  'converting',
  'verifying',
  'completed',
  'failed',
  'cancelled',
] as const;

export type ConversionState = (typeof CONVERSION_STATES)[number];

export const ALLOWED_DOWNLOAD_TRANSITIONS: Record<DownloadState, readonly DownloadState[]> = {
  created: ['analyzing', 'awaiting_config', 'queued', 'failed', 'cancelled', 'interrupted', 'unsupported'],
  analyzing: ['awaiting_config', 'queued', 'connecting', 'failed', 'cancelled', 'interrupted', 'unsupported'],
  awaiting_config: ['queued', 'connecting', 'cancelled', 'failed'],
  queued: ['connecting', 'downloading', 'pausing', 'paused', 'cancelled', 'failed', 'interrupted'],
  connecting: ['downloading', 'pausing', 'paused', 'retrying', 'failed', 'cancelled', 'interrupted', 'unsupported'],
  downloading: ['pausing', 'paused', 'retrying', 'merging', 'converting', 'verifying', 'completed', 'failed', 'cancelled', 'interrupted'],
  pausing: ['paused', 'downloading', 'completed', 'failed', 'cancelled', 'interrupted'],
  paused: ['queued', 'connecting', 'downloading', 'cancelled', 'failed'],
  retrying: ['queued', 'connecting', 'downloading', 'pausing', 'paused', 'failed', 'cancelled', 'interrupted'],
  merging: ['converting', 'verifying', 'completed', 'failed', 'cancelled', 'interrupted'],
  converting: ['verifying', 'completed', 'failed', 'cancelled', 'interrupted'],
  verifying: ['converting', 'completed', 'failed', 'cancelled', 'interrupted'],
  completed: ['queued'], // allows explicit re-download
  failed: ['queued', 'analyzing', 'retrying', 'cancelled'],
  cancelled: ['queued', 'analyzing'],
  interrupted: ['queued', 'connecting', 'paused', 'failed', 'cancelled'],
  unsupported: ['analyzing', 'cancelled'],
};

export function canTransitionDownloadState(from: DownloadState, to: DownloadState): boolean {
  if (from === to) return true;
  return ALLOWED_DOWNLOAD_TRANSITIONS[from].includes(to);
}

export function assertDownloadTransition(from: DownloadState, to: DownloadState): void {
  if (!canTransitionDownloadState(from, to)) {
    throw new Error(`Invalid download state transition: ${from} -> ${to}`);
  }
}

export function isTerminalDownloadState(state: DownloadState): boolean {
  return state === 'completed' || state === 'failed' || state === 'cancelled' || state === 'unsupported';
}

export function isActiveDownloadState(state: DownloadState): boolean {
  return (
    state === 'analyzing' ||
    state === 'connecting' ||
    state === 'downloading' ||
    state === 'pausing' ||
    state === 'retrying' ||
    state === 'merging' ||
    state === 'converting' ||
    state === 'verifying'
  );
}

export function isRecoverableOnRestart(state: DownloadState): boolean {
  return (
    state === 'created' ||
    state === 'analyzing' ||
    state === 'connecting' ||
    state === 'downloading' ||
    state === 'pausing' ||
    state === 'retrying' ||
    state === 'merging' ||
    state === 'converting' ||
    state === 'verifying'
  );
}
