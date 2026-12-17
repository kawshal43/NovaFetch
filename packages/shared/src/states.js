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
];
export const CONVERSION_STATES = [
    'queued',
    'probing',
    'converting',
    'verifying',
    'completed',
    'failed',
    'cancelled',
];
export const ALLOWED_DOWNLOAD_TRANSITIONS = {
    created: ['analyzing', 'awaiting_config', 'queued', 'failed', 'cancelled', 'unsupported'],
    analyzing: ['awaiting_config', 'queued', 'connecting', 'failed', 'cancelled', 'unsupported'],
    awaiting_config: ['queued', 'connecting', 'cancelled', 'failed'],
    queued: ['connecting', 'downloading', 'pausing', 'paused', 'cancelled', 'failed', 'interrupted'],
    connecting: ['downloading', 'pausing', 'paused', 'retrying', 'failed', 'cancelled', 'interrupted', 'unsupported'],
    downloading: ['pausing', 'paused', 'retrying', 'merging', 'converting', 'verifying', 'completed', 'failed', 'cancelled', 'interrupted'],
    pausing: ['paused', 'downloading', 'completed', 'failed', 'cancelled', 'interrupted'],
    paused: ['queued', 'connecting', 'downloading', 'cancelled', 'failed'],
    retrying: ['queued', 'connecting', 'downloading', 'pausing', 'paused', 'failed', 'cancelled', 'interrupted'],
    merging: ['converting', 'verifying', 'completed', 'failed', 'cancelled', 'interrupted'],
    converting: ['verifying', 'completed', 'failed', 'cancelled', 'interrupted'],
    verifying: ['completed', 'failed', 'cancelled', 'interrupted'],
    completed: ['queued'], // allows explicit re-download
    failed: ['queued', 'analyzing', 'retrying', 'cancelled'],
    cancelled: ['queued', 'analyzing'],
    interrupted: ['queued', 'connecting', 'paused', 'failed', 'cancelled'],
    unsupported: ['analyzing', 'cancelled'],
};
export function canTransitionDownloadState(from, to) {
    if (from === to)
        return true;
    return ALLOWED_DOWNLOAD_TRANSITIONS[from].includes(to);
}
export function assertDownloadTransition(from, to) {
    if (!canTransitionDownloadState(from, to)) {
        throw new Error(`Invalid download state transition: ${from} -> ${to}`);
    }
}
export function isTerminalDownloadState(state) {
    return state === 'completed' || state === 'failed' || state === 'cancelled' || state === 'unsupported';
}
export function isActiveDownloadState(state) {
    return (state === 'analyzing' ||
        state === 'connecting' ||
        state === 'downloading' ||
        state === 'pausing' ||
        state === 'retrying' ||
        state === 'merging' ||
        state === 'converting' ||
        state === 'verifying');
}
export function isRecoverableOnRestart(state) {
    return (state === 'connecting' ||
        state === 'downloading' ||
        state === 'pausing' ||
        state === 'retrying' ||
        state === 'merging' ||
        state === 'converting' ||
        state === 'verifying');
}
//# sourceMappingURL=states.js.map