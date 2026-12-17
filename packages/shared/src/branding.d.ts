export declare const APP_BRANDING: {
    readonly name: "NovaFetch";
    readonly displayName: "NovaFetch Download Manager";
    readonly shortDescription: "Universal Windows Download Manager & Media Studio";
    readonly appId: "com.novafetch.desktop";
    readonly nativeHostName: "com.novafetch.native_host";
    readonly pipePrefix: "novafetch-ipc";
    readonly version: "1.0.0";
    readonly releaseChannel: "rc.1";
    readonly publisher: "NovaFetch Project";
    readonly license: "MIT";
    readonly homepageUrl: "https://github.com/novafetch/novafetch";
    readonly protocolVersion: 1;
    /**
     * Stable Chrome extension ID derived from our deterministic dev RSA public key
     * embedded in apps/browser-extension/manifest.dev.json.
     * For Chrome Web Store release, add the CWS-assigned ID to allowed_origins.
     */
    readonly devExtensionId: "nfdevextpendingreplacement000000";
};
export declare const ALLOWED_URL_SCHEMES: readonly ["http:", "https:", "ftp:", "magnet:"];
export declare const DANGEROUS_EXTENSIONS: Set<string>;
export declare const CONNECTION_PRESETS: readonly [1, 4, 8, 16, 32];
export declare function isDangerousFile(filePathOrName: string): boolean;
//# sourceMappingURL=branding.d.ts.map