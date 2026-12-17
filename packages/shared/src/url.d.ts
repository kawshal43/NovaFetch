export interface ValidatedUrlInfo {
    valid: boolean;
    normalized?: string;
    scheme?: string;
    hostname?: string;
    reason?: string;
}
export declare function validateDownloadUrl(raw: string): ValidatedUrlInfo;
/**
 * Redacts sensitive query parameters and credentials from URLs before writing to exported logs.
 */
export declare function redactUrlForLogs(rawUrl: string): string;
export declare function extractSiteLabel(rawUrl: string): string;
export declare function isYouTubeUrl(rawUrl: string): boolean;
export type SourceKind = 'direct_file' | 'direct_media' | 'media_website' | 'hls' | 'dash' | 'ftp' | 'metalink' | 'torrent' | 'magnet';
export declare function inferSourceKindFromUrl(rawUrl: string): SourceKind;
//# sourceMappingURL=url.d.ts.map