export type FileCategory = 'videos' | 'audio' | 'documents' | 'images' | 'archives' | 'applications' | 'torrents' | 'other';
/**
 * Sanitizes an untrusted filename for safe storage on Windows NTFS/exFAT/FAT32.
 * Preserves Unicode and Sinhala characters (NFC normalized), removes path separators,
 * guards Windows reserved device names, strips trailing dots/spaces, and clamps length.
 */
export declare function sanitizeFilename(rawName: string, fallback?: string, maxLength?: number): string;
/**
 * Clamps filename further if full path would approach Windows MAX_PATH (260).
 */
export declare function clampFilenameForDirectory(dirPath: string, filename: string, maxFullPath?: number): string;
/**
 * Generates collision-safe filenames like "video (1).mp4" using a caller-supplied existence check.
 */
export declare function resolveCollisionFilename(filename: string, exists: (candidate: string) => boolean, maxAttempts?: number): string;
export interface FilenameTemplateVars {
    title?: string;
    resolution?: string;
    fps?: string | number;
    ext?: string;
    index?: string | number;
    site?: string;
    date?: string;
    codec?: string;
    uploader?: string;
}
/**
 * Renders safe filenames from templates like "{title} [{resolution}].{ext}".
 */
export declare function renderFilenameTemplate(template: string, vars: FilenameTemplateVars): string;
export declare function classifyFileCategory(filename?: string | null, mimeType?: string | null, sourceUrl?: string | null): FileCategory;
export declare function formatBytes(bytes: number | null | undefined): string;
export declare function formatSpeed(bytesPerSec: number | null | undefined): string;
export declare function formatEta(seconds: number | null | undefined): string;
//# sourceMappingURL=filename.d.ts.map