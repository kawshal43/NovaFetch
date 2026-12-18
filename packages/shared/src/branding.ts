export const APP_BRANDING = {
  name: 'NovaFetch',
  displayName: 'NovaFetch Download Manager',
  shortDescription: 'Universal Windows Download Manager & Media Studio',
  appId: 'com.novafetch.desktop',
  nativeHostName: 'com.novafetch.native_host',
  pipePrefix: 'novafetch-ipc',
  version: '1.0.0',
  releaseChannel: 'rc.1',
  publisher: 'NovaFetch Project',
  license: 'MIT',
  homepageUrl: 'https://github.com/novafetch/novafetch',
  protocolVersion: 1,
  /**
   * Stable Chrome extension ID derived from our deterministic dev RSA public key
   * embedded in apps/browser-extension/manifest.dev.json.
   * For Chrome Web Store release, add the CWS-assigned ID to allowed_origins.
   */
  devExtensionId: 'fihfdnnodmambpgbhjcnhljleejcddha',
  /**
   * Optional Chrome Web Store listing URL. When published, set this URL so both
   * the installer and the in-app "Add to Chrome" tab open the official store listing directly.
   */
  chromeWebStoreUrl: '',
} as const;

export const ALLOWED_URL_SCHEMES = ['http:', 'https:', 'ftp:', 'magnet:'] as const;

export const DANGEROUS_EXTENSIONS = new Set([
  '.exe', '.msi', '.msp', '.bat', '.cmd', '.com', '.scr', '.pif',
  '.vbs', '.vbe', '.js', '.jse', '.wsf', '.wsh', '.ps1', '.psm1',
  '.reg', '.hta', '.cpl', '.dll', '.sys', '.drv', '.jar', '.lnk',
  '.inf', '.iso', '.img', '.vhd', '.vhdx', '.appx', '.msix',
]);

export const CONNECTION_PRESETS = [1, 4, 8, 16, 32] as const;

export function isDangerousFile(filePathOrName: string): boolean {
  const lower = filePathOrName.toLowerCase().trim();
  const dot = lower.lastIndexOf('.');
  if (dot < 0) return false;
  return DANGEROUS_EXTENSIONS.has(lower.slice(dot));
}
