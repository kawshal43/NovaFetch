export declare const DOWNLOAD_STATES: readonly ["created", "analyzing", "awaiting_config", "queued", "connecting", "downloading", "pausing", "paused", "retrying", "merging", "converting", "verifying", "completed", "failed", "cancelled", "interrupted", "unsupported"];
export type DownloadState = (typeof DOWNLOAD_STATES)[number];
export declare const CONVERSION_STATES: readonly ["queued", "probing", "converting", "verifying", "completed", "failed", "cancelled"];
export type ConversionState = (typeof CONVERSION_STATES)[number];
export declare const ALLOWED_DOWNLOAD_TRANSITIONS: Record<DownloadState, readonly DownloadState[]>;
export declare function canTransitionDownloadState(from: DownloadState, to: DownloadState): boolean;
export declare function assertDownloadTransition(from: DownloadState, to: DownloadState): void;
export declare function isTerminalDownloadState(state: DownloadState): boolean;
export declare function isActiveDownloadState(state: DownloadState): boolean;
export declare function isRecoverableOnRestart(state: DownloadState): boolean;
//# sourceMappingURL=states.d.ts.map