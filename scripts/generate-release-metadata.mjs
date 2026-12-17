/**
 * Generates SHA256SUMS.txt, CycloneDX-style SBOM JSON, THIRD_PARTY_NOTICES.md,
 * and copies release documentation into release/documentation/ and release/.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const RELEASE_DIR = path.join(REPO_ROOT, 'release');
const DOCS_SRC = path.join(REPO_ROOT, 'docs');
const RELEASE_DOCS_DIR = path.join(RELEASE_DIR, 'documentation');
const ENGINE_MANIFEST_PATH = path.join(REPO_ROOT, 'resources', 'engines', 'win-x64', 'manifest.json');

fs.mkdirSync(RELEASE_DIR, { recursive: true });
fs.mkdirSync(RELEASE_DOCS_DIR, { recursive: true });

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.alloc(1024 * 1024);
  try {
    let n;
    while ((n = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(buf.subarray(0, n));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex').toLowerCase();
}

// 1. Copy root & docs into release/
const docsToCopy = [
  'INSTALLATION_GUIDE.md',
  'USER_GUIDE.md',
  'PRIVACY_POLICY.md',
  'CWS_PERMISSION_JUSTIFICATION.md',
];
for (const doc of docsToCopy) {
  const src = path.join(DOCS_SRC, doc);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(RELEASE_DOCS_DIR, doc));
    if (doc === 'INSTALLATION_GUIDE.md' || doc === 'USER_GUIDE.md') {
      fs.copyFileSync(src, path.join(RELEASE_DIR, doc));
    }
  }
}

// 2. Build SBOM + Dependency Inventory from package-lock.json + engine manifest + Cargo.lock
const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
const lock = fs.existsSync(path.join(REPO_ROOT, 'package-lock.json'))
  ? JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package-lock.json'), 'utf8'))
  : { packages: {} };
const engineManifest = fs.existsSync(ENGINE_MANIFEST_PATH)
  ? JSON.parse(fs.readFileSync(ENGINE_MANIFEST_PATH, 'utf8'))
  : { engines: {} };

const nativeHostExe = path.join(REPO_ROOT, 'resources', 'engines', 'win-x64', 'novafetch-native-host.exe');
const nativeHostSha = fs.existsSync(nativeHostExe) ? sha256File(nativeHostExe) : null;

const npmComponents = [];
for (const [pkgPath, meta] of Object.entries(lock.packages ?? {})) {
  if (!pkgPath.startsWith('node_modules/')) continue;
  const name = pkgPath.replace(/^node_modules\//, '');
  npmComponents.push({
    type: 'library',
    ecosystem: 'npm',
    name,
    version: meta.version ?? 'unknown',
    license: meta.license ?? 'UNKNOWN',
    devOnly: Boolean(meta.dev),
  });
}

const sbom = {
  bomFormat: 'NovaFetch-SBOM',
  specVersion: '1.0',
  generatedAt: new Date().toISOString(),
  application: {
    name: 'NovaFetch',
    version: `${pkg.version}-rc.1`,
    license: pkg.license,
    platform: 'win32-x64',
  },
  bundledEngines: {
    ...engineManifest.engines,
    'native-host': {
      binary: 'novafetch-native-host.exe',
      version: '1.0.0',
      license: 'MIT (Rust static CRT, crates: serde, serde_json)',
      sha256: nativeHostSha,
    },
  },
  npmDependencyCount: npmComponents.length,
  npmDependencies: npmComponents,
};

fs.writeFileSync(path.join(RELEASE_DOCS_DIR, 'SBOM.json'), JSON.stringify(sbom, null, 2), 'utf8');
fs.writeFileSync(
  path.join(RELEASE_DOCS_DIR, 'ENGINE_PROVENANCE.json'),
  JSON.stringify(sbom.bundledEngines, null, 2),
  'utf8',
);

// 3. Generate THIRD_PARTY_NOTICES.md at root and release/
const notices = `# Third-Party Notices & Open-Source Acknowledgements

NovaFetch Download Manager bundles or utilizes the following third-party software components.
All bundled external engines (\`aria2c\`, \`yt-dlp\`, \`deno\`, \`ffmpeg\`, \`ffprobe\`) are executed strictly as **isolated external CLI child processes** over stdio or authenticated loopback RPC; NovaFetch does not statically or dynamically link GPL libraries into its own MIT-licensed JavaScript/TypeScript/Rust codebase.

> **Disclaimer:** This licensing inventory has been compiled from upstream package metadata and build manifests. It has **not** been certified by legal counsel. Review GPL/LGPL and patent obligations (such as H.264/HEVC codec patents) before public commercial distribution.

## 1. Bundled External Engines (Windows x64)

| Component | Version | License | Official Distribution / Source Availability | Binary SHA-256 |
| :--- | :--- | :--- | :--- | :--- |
| **aria2** (\`aria2c.exe\`) | ${engineManifest.engines?.aria2?.version ?? '1.37.0'} | GPL-2.0-or-later WITH OpenSSL-exception | ${engineManifest.engines?.aria2?.sourceUrl ?? 'https://github.com/aria2/aria2'} | \`${engineManifest.engines?.aria2?.sha256 ?? 'N/A'}\` |
| **yt-dlp** (\`yt-dlp.exe\`) | ${engineManifest.engines?.['yt-dlp']?.version ?? 'latest'} | The Unlicense | ${engineManifest.engines?.['yt-dlp']?.sourceUrl ?? 'https://github.com/yt-dlp/yt-dlp'} | \`${engineManifest.engines?.['yt-dlp']?.sha256 ?? 'N/A'}\` |
| **Deno** (\`deno.exe\`) | ${engineManifest.engines?.deno?.version ?? 'latest'} | MIT | ${engineManifest.engines?.deno?.sourceUrl ?? 'https://github.com/denoland/deno'} | \`${engineManifest.engines?.deno?.sha256 ?? 'N/A'}\` |
| **FFmpeg** (\`ffmpeg.exe\`) | ${engineManifest.engines?.ffmpeg?.version ?? 'n9.1'} | GPL-3.0-or-later (BtbN win64-gpl static build) | ${engineManifest.engines?.ffmpeg?.sourceUrl ?? 'https://github.com/BtbN/FFmpeg-Builds'} & https://ffmpeg.org/download.html | \`${engineManifest.engines?.ffmpeg?.sha256 ?? 'N/A'}\` |
| **FFprobe** (\`ffprobe.exe\`) | ${engineManifest.engines?.ffprobe?.version ?? 'n9.1'} | GPL-3.0-or-later (BtbN win64-gpl static build) | ${engineManifest.engines?.ffprobe?.sourceUrl ?? 'https://github.com/BtbN/FFmpeg-Builds'} & https://ffmpeg.org/download.html | \`${engineManifest.engines?.ffprobe?.sha256 ?? 'N/A'}\` |
| **NovaFetch Native Host** (\`novafetch-native-host.exe\`) | 1.0.0 | MIT (Rust \`serde\` MIT/Apache-2.0, \`serde_json\` MIT/Apache-2.0) | Included in project source (\`apps/native-host\`) | \`${nativeHostSha ?? 'N/A'}\` |

## 2. Core Application Runtime & UI Dependencies

- **Electron** (${pkg.devDependencies.electron}) — MIT License (includes Chromium BSD-3-Clause & Node.js MIT)
- **React & React DOM** (${pkg.dependencies.react}) — MIT License
- **Tailwind CSS** (${pkg.devDependencies.tailwindcss}) — MIT License
- **Lucide Icons** (${pkg.dependencies['lucide-react']}) — ISC License
- **Zustand** (${pkg.dependencies.zustand}) — MIT License
- **Zod** (${pkg.dependencies.zod}) — MIT License
- **Vite** (${pkg.devDependencies.vite}) — MIT License
- **esbuild** (${pkg.devDependencies.esbuild}) — MIT License

Full npm dependency inventory (${npmComponents.length} packages) is recorded in \`documentation/SBOM.json\`.
Full license text files for bundled GPL components are included in \`resources/licenses/\`.

## 3. GPL Source Distribution & Patent Notice (Action Required Before Public Release)

1. **FFmpeg GPLv3 & aria2 GPLv2+:** Because the Windows release bundles GPL static builds of \`ffmpeg.exe\`, \`ffprobe.exe\` (including \`libx264\` and \`libx265\`), and \`aria2c.exe\`, any public redistribution of the installer must provide matching source code or a valid written offer/hosted source mirror for the exact binary versions bundled (see \`ENGINE_PROVENANCE.json\`).
2. **Patent Notice:** Software encoders such as H.264 (\`libx264\`) and H.265/HEVC (\`libx265\`) may be subject to third-party patent licensing in certain jurisdictions depending on distribution model.
`;

fs.writeFileSync(path.join(REPO_ROOT, 'THIRD_PARTY_NOTICES.md'), notices, 'utf8');
fs.writeFileSync(path.join(RELEASE_DIR, 'THIRD_PARTY_NOTICES.md'), notices, 'utf8');

// 4. Compute SHA256SUMS.txt for all primary release artifacts
const artifacts = [
  'NovaFetch-Setup-1.0.0-x64.exe',
  'NovaFetch-Portable-1.0.0-x64.exe',
  'NovaFetch-Chrome-Extension-1.0.0.zip',
];
const sumLines = [];
for (const file of artifacts) {
  const full = path.join(RELEASE_DIR, file);
  if (fs.existsSync(full)) {
    const hash = sha256File(full);
    const sizeMb = (fs.statSync(full).size / (1024 * 1024)).toFixed(2);
    sumLines.push(`${hash}  ${file}`);
    console.log(`  SHA256 (${sizeMb} MB): ${file} -> ${hash}`);
  }
}
fs.writeFileSync(path.join(RELEASE_DIR, 'SHA256SUMS.txt'), `${sumLines.join('\n')}\n`, 'utf8');

// Copy report docs to release/ if present at root
for (const rep of ['TEST_REPORT.md', 'RELEASE_REPORT.md', 'KNOWN_ISSUES.md']) {
  const src = path.join(REPO_ROOT, rep);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(RELEASE_DIR, rep));
  }
}

console.log('Generated SBOM, THIRD_PARTY_NOTICES.md, ENGINE_PROVENANCE.json, and SHA256SUMS.txt');
