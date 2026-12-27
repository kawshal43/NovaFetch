/**
 * Builds two Chrome Manifest V3 packages from apps/browser-extension:
 *   1. release/chrome-extension-unpacked/ (Local dev/unpacked build with deterministic RSA "key"
 *      producing a fixed Chrome Extension ID written to resources/extension-id.txt)
 *   2. release/NovaFetch-Chrome-Extension-1.0.0.zip (Chrome Web Store compliant build without "key"
 *      and with YouTube excluded per CWS policies)
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import esbuild from 'esbuild';

const extRoot = path.resolve(import.meta.dirname, '..');
const repoRoot = path.resolve(extRoot, '..', '..');
const extPkg = JSON.parse(fs.readFileSync(path.join(extRoot, 'package.json'), 'utf8'));
const extVersion = extPkg.version || '1.1.0';
const releaseDir = path.join(repoRoot, 'release');
const unpackedDevDir = path.join(releaseDir, 'chrome-extension-unpacked');
const storeStagingDir = path.join(extRoot, 'dist', 'store-staging');
const storeZipPath = path.join(releaseDir, `NovaFetch-Chrome-Extension-${extVersion}.zip`);
const keyFilePath = path.join(extRoot, 'dev-public-key.json');

fs.mkdirSync(releaseDir, { recursive: true });

function computeChromeExtensionId(derPublicKey) {
  const digest = crypto.createHash('sha256').update(derPublicKey).digest();
  // Chrome maps first 16 bytes (32 hex nibbles) from 0..15 -> 'a'..'p'
  let id = '';
  for (let i = 0; i < 16; i++) {
    const byte = digest[i];
    id += String.fromCharCode(97 + ((byte >> 4) & 0x0f));
    id += String.fromCharCode(97 + (byte & 0x0f));
  }
  return id;
}

function getOrCreateDevPublicKey() {
  if (fs.existsSync(keyFilePath)) {
    return JSON.parse(fs.readFileSync(keyFilePath, 'utf8'));
  }
  const { publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const derBuf = Buffer.from(publicKey);
  const info = {
    publicKeyBase64: derBuf.toString('base64'),
    extensionId: computeChromeExtensionId(derBuf),
  };
  fs.writeFileSync(keyFilePath, JSON.stringify(info, null, 2), 'utf8');
  return info;
}

function createManifest(opts) {
  const isFullAccess = Boolean(opts.fullAccess);
  const manifest = {
    manifest_version: 3,
    name: 'NovaFetch Download Manager Companion',
    short_name: 'NovaFetch',
    version: extVersion,
    description: 'Connects Chrome to the NovaFetch desktop download manager for media detection and safe download handover.',
    icons: {
      16: 'icons/icon-16.png',
      32: 'icons/icon-32.png',
      48: 'icons/icon-48.png',
      128: 'icons/icon-128.png',
    },
    action: {
      default_title: 'NovaFetch Companion',
      default_popup: 'popup.html',
      default_icon: {
        16: 'icons/icon-16.png',
        32: 'icons/icon-32.png',
      },
    },
    background: {
      service_worker: 'service-worker.js',
      type: 'module',
    },
    permissions: [
      'activeTab',
      'nativeMessaging',
      'downloads',
      'contextMenus',
      'storage',
      'tabs',
      'scripting',
      'webRequest',
    ],
    ...(isFullAccess
      ? {
          host_permissions: ['http://*/*', 'https://*/*'],
          content_scripts: [
            {
              matches: ['http://*/*', 'https://*/*'],
              js: ['content-script.js'],
              run_at: 'document_idle',
              all_frames: true,
            },
          ],
        }
      : {
          optional_host_permissions: ['http://*/*', 'https://*/*'],
          content_scripts: [
            {
              matches: ['http://127.0.0.1/*', 'http://localhost/*'],
              js: ['content-script.js'],
              run_at: 'document_idle',
            },
          ],
        }),
    incognito: 'not_allowed',
  };

  if (opts.includeDevKey && opts.devPublicKeyBase64) {
    return { key: opts.devPublicKeyBase64, ...manifest };
  }
  return manifest;
}

async function bundleInto(outDir, storeCompliant) {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(path.join(outDir, 'icons'), { recursive: true });

  const common = {
    bundle: true,
    format: 'esm',
    target: 'chrome120',
    define: {
      __NOVAFETCH_STORE_COMPLIANT__: String(storeCompliant),
    },
  };

  await esbuild.build({
    ...common,
    entryPoints: [path.join(extRoot, 'src', 'background', 'service-worker.ts')],
    outfile: path.join(outDir, 'service-worker.js'),
  });

  await esbuild.build({
    ...common,
    format: 'iife',
    entryPoints: [path.join(extRoot, 'src', 'content', 'content-script.ts')],
    outfile: path.join(outDir, 'content-script.js'),
  });

  await esbuild.build({
    ...common,
    entryPoints: [path.join(extRoot, 'src', 'popup', 'popup.ts')],
    outfile: path.join(outDir, 'popup.js'),
  });

  fs.copyFileSync(path.join(extRoot, 'src', 'popup', 'popup.html'), path.join(outDir, 'popup.html'));
  fs.copyFileSync(path.join(extRoot, 'src', 'popup', 'popup.css'), path.join(outDir, 'popup.css'));

  const iconsSrc = path.join(extRoot, 'public', 'icons');
  for (const file of fs.readdirSync(iconsSrc)) {
    fs.copyFileSync(path.join(iconsSrc, file), path.join(outDir, 'icons', file));
  }
}

async function zipDirectory(sourceDir, outZip) {
  fs.rmSync(outZip, { force: true });
  // Pass explicit root entries (never '.') so Chrome Web Store ZIP has manifest.json at root without './' prefixes
  const entries = fs.readdirSync(sourceDir);
  if (process.platform === 'win32') {
    execFileSync('tar.exe', ['-a', '-c', '-f', outZip, '-C', sourceDir, ...entries], { stdio: 'pipe' });
  } else {
    execFileSync('zip', ['-q', '-r', outZip, ...entries], { cwd: sourceDir, stdio: 'pipe' });
  }
}

async function main() {
  const devKey = getOrCreateDevPublicKey();

  // 1. Unpacked Full-Access Local Build (fixed Extension ID, all-sites host permissions, YouTube & all video sites enabled)
  await bundleInto(unpackedDevDir, false);
  fs.writeFileSync(
    path.join(unpackedDevDir, 'manifest.json'),
    JSON.stringify(
      createManifest({ includeDevKey: true, devPublicKeyBase64: devKey.publicKeyBase64, fullAccess: true }),
      null,
      2,
    ),
    'utf8',
  );

  // Sync deterministic dev Extension ID into resources/ and extension dir
  fs.writeFileSync(path.join(repoRoot, 'resources', 'extension-id.txt'), `${devKey.extensionId}\n`, 'utf8');
  fs.writeFileSync(path.join(extRoot, 'dev-extension-id.txt'), `${devKey.extensionId}\n`, 'utf8');

  // 2. Chrome Web Store Compliant ZIP (no "key", optional host permissions, YouTube excluded per CWS policies)
  await bundleInto(storeStagingDir, true);
  fs.writeFileSync(
    path.join(storeStagingDir, 'manifest.json'),
    JSON.stringify(createManifest({ includeDevKey: false, fullAccess: false }), null, 2),
    'utf8',
  );
  await zipDirectory(storeStagingDir, storeZipPath);
  fs.rmSync(storeStagingDir, { recursive: true, force: true });

  console.log(`Built Chrome Extension:`);
  console.log(`  - Unpacked (dev ID: ${devKey.extensionId}): ${unpackedDevDir}`);
  console.log(`  - Chrome Web Store ZIP: ${storeZipPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
