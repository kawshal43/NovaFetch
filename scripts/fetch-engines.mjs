/**
 * Fetches official static Windows x64 binaries for NovaFetch engines:
 *   - aria2c (official aria2/aria2 release-1.37.0 win-64bit)
 *   - yt-dlp (official yt-dlp/yt-dlp latest standalone + SHA2-256SUMS verification)
 *   - deno (official denoland/deno latest x86_64-pc-windows-msvc + checksum verification)
 *   - ffmpeg & ffprobe (official BtbN/FFmpeg-Builds win64-gpl static + checksums.sha256 verification)
 *
 * Records provenance, versions, licenses, and SHA-256 hashes in resources/engines/win-x64/manifest.json.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const ENGINE_DIR = path.join(REPO_ROOT, 'resources', 'engines', 'win-x64');
const LICENSE_DIR = path.join(REPO_ROOT, 'resources', 'licenses');
const TMP_DIR = path.join(REPO_ROOT, '.cache', 'engine-downloads');
const MANIFEST_PATH = path.join(ENGINE_DIR, 'manifest.json');
const FORCE = process.argv.includes('--force');

fs.mkdirSync(ENGINE_DIR, { recursive: true });
fs.mkdirSync(LICENSE_DIR, { recursive: true });
fs.mkdirSync(TMP_DIR, { recursive: true });

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.alloc(1024 * 1024);
  try {
    let bytesRead;
    while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(buf.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex').toLowerCase();
}

async function fetchJson(url) {
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'NovaFetch-Engine-Provisioner/1.0',
      'Accept': 'application/vnd.github+json',
    },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  return res.json();
}

async function fetchText(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'NovaFetch-Engine-Provisioner/1.0' },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} fetching ${url}`);
  return res.text();
}

async function downloadFile(url, destPath) {
  console.log(`  Downloading ${url} ...`);
  const res = await fetch(url, {
    headers: { 'User-Agent': 'NovaFetch-Engine-Provisioner/1.0' },
    redirect: 'follow',
  });
  if (!res.ok || !res.body) throw new Error(`Failed download ${url}: HTTP ${res.status}`);
  const out = fs.createWriteStream(destPath);
  await pipeline(Readable.fromWeb(res.body), out);
}

function extractZip(zipPath, targetDir) {
  fs.rmSync(targetDir, { recursive: true, force: true });
  fs.mkdirSync(targetDir, { recursive: true });
  // Windows 10/11 built-in bsdtar extracts .zip cleanly with shell: false
  execFileSync('tar.exe', ['-xf', zipPath, '-C', targetDir], { stdio: 'pipe' });
}

function findFileRecursive(dir, filenameLower) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findFileRecursive(full, filenameLower);
      if (found) return found;
    } else if (entry.name.toLowerCase() === filenameLower) {
      return full;
    }
  }
  return null;
}

function probeVersion(exePath, args) {
  const out = execFileSync(exePath, args, { encoding: 'utf8', timeout: 15000 });
  return out.split(/\r?\n/).find((l) => l.trim().length > 0)?.trim() ?? 'unknown';
}

function parseChecksumLine(text, filename) {
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = trimmed.match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/);
    if (match && match[2].trim().endsWith(filename)) {
      return match[1].toLowerCase();
    }
  }
  return null;
}

function verifyExistingManifest() {
  if (FORCE || !fs.existsSync(MANIFEST_PATH)) return false;
  try {
    const m = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
    const required = ['aria2', 'yt-dlp', 'deno', 'ffmpeg', 'ffprobe'];
    for (const key of required) {
      const entry = m.engines?.[key];
      if (!entry) return false;
      const fullPath = path.join(ENGINE_DIR, entry.binary);
      if (!fs.existsSync(fullPath)) return false;
      if (sha256File(fullPath) !== entry.sha256) return false;
    }
    console.log('All bundled engines already present and verified against manifest.json.');
    return true;
  } catch {
    return false;
  }
}

async function provisionAria2() {
  console.log('[1/4] Provisioning aria2c (v1.37.0)...');
  const url = 'https://github.com/aria2/aria2/releases/download/release-1.37.0/aria2-1.37.0-win-64bit-build1.zip';
  const zipPath = path.join(TMP_DIR, 'aria2.zip');
  const extractDir = path.join(TMP_DIR, 'aria2-extract');
  await downloadFile(url, zipPath);
  const archiveSha = sha256File(zipPath);
  extractZip(zipPath, extractDir);

  const exeSrc = findFileRecursive(extractDir, 'aria2c.exe');
  if (!exeSrc) throw new Error('aria2c.exe not found inside archive');
  const destExe = path.join(ENGINE_DIR, 'aria2c.exe');
  fs.copyFileSync(exeSrc, destExe);

  const copying = findFileRecursive(extractDir, 'copying');
  if (copying) fs.copyFileSync(copying, path.join(LICENSE_DIR, 'ARIA2-LICENSE.txt'));

  fs.rmSync(zipPath, { force: true });
  fs.rmSync(extractDir, { recursive: true, force: true });

  return {
    binary: 'aria2c.exe',
    version: probeVersion(destExe, ['--version']),
    sha256: sha256File(destExe),
    archiveSha256: archiveSha,
    downloadUrl: url,
    sourceUrl: 'https://github.com/aria2/aria2/releases/tag/release-1.37.0',
    license: 'GPL-2.0-or-later WITH OpenSSL-exception',
    upstreamChecksumVerified: false,
    verifiedAt: new Date().toISOString(),
  };
}

async function provisionYtDlp() {
  console.log('[2/4] Provisioning yt-dlp (latest official standalone)...');
  const release = await fetchJson('https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest');
  const exeAsset = release.assets.find((a) => a.name === 'yt-dlp.exe');
  const sumAsset = release.assets.find((a) => a.name === 'SHA2-256SUMS');
  if (!exeAsset) throw new Error('yt-dlp.exe asset not found in latest release');

  const destExe = path.join(ENGINE_DIR, 'yt-dlp.exe');
  await downloadFile(exeAsset.browser_download_url, destExe);
  const actualSha = sha256File(destExe);

  let verified = false;
  if (sumAsset) {
    const sumsText = await fetchText(sumAsset.browser_download_url);
    const expected = parseChecksumLine(sumsText, 'yt-dlp.exe');
    if (expected) {
      if (expected !== actualSha) {
        fs.rmSync(destExe, { force: true });
        throw new Error(`yt-dlp.exe SHA-256 mismatch! expected=${expected} actual=${actualSha}`);
      }
      verified = true;
      console.log(`  Verified yt-dlp.exe SHA-256: ${actualSha}`);
    }
  }

  return {
    binary: 'yt-dlp.exe',
    version: probeVersion(destExe, ['--version']),
    releaseTag: release.tag_name,
    sha256: actualSha,
    downloadUrl: exeAsset.browser_download_url,
    sourceUrl: release.html_url,
    license: 'Unlicense',
    upstreamChecksumVerified: verified,
    verifiedAt: new Date().toISOString(),
  };
}

async function provisionDeno() {
  console.log('[3/4] Provisioning deno (official yt-dlp JS runtime)...');
  const release = await fetchJson('https://api.github.com/repos/denoland/deno/releases/latest');
  const zipAsset = release.assets.find((a) => a.name === 'deno-x86_64-pc-windows-msvc.zip');
  const sumAsset = release.assets.find((a) => a.name === 'deno-x86_64-pc-windows-msvc.zip.sha256sum');
  if (!zipAsset) throw new Error('deno-x86_64-pc-windows-msvc.zip not found in latest release');

  const zipPath = path.join(TMP_DIR, 'deno.zip');
  const extractDir = path.join(TMP_DIR, 'deno-extract');
  await downloadFile(zipAsset.browser_download_url, zipPath);
  const archiveSha = sha256File(zipPath);

  let verified = false;
  if (sumAsset) {
    const sumText = await fetchText(sumAsset.browser_download_url);
    const expected = parseChecksumLine(sumText, 'deno-x86_64-pc-windows-msvc.zip') ?? sumText.trim().split(/\s+/)[0]?.toLowerCase();
    if (expected && /^[a-f0-9]{64}$/.test(expected)) {
      if (expected !== archiveSha) {
        fs.rmSync(zipPath, { force: true });
        throw new Error(`deno.zip SHA-256 mismatch! expected=${expected} actual=${archiveSha}`);
      }
      verified = true;
      console.log(`  Verified deno archive SHA-256: ${archiveSha}`);
    }
  }

  extractZip(zipPath, extractDir);
  const exeSrc = findFileRecursive(extractDir, 'deno.exe');
  if (!exeSrc) throw new Error('deno.exe not found inside archive');
  const destExe = path.join(ENGINE_DIR, 'deno.exe');
  fs.copyFileSync(exeSrc, destExe);

  fs.rmSync(zipPath, { force: true });
  fs.rmSync(extractDir, { recursive: true, force: true });

  return {
    binary: 'deno.exe',
    version: probeVersion(destExe, ['--version']),
    releaseTag: release.tag_name,
    sha256: sha256File(destExe),
    archiveSha256: archiveSha,
    downloadUrl: zipAsset.browser_download_url,
    sourceUrl: release.html_url,
    license: 'MIT',
    upstreamChecksumVerified: verified,
    verifiedAt: new Date().toISOString(),
  };
}

async function provisionFfmpeg() {
  console.log('[4/4] Provisioning FFmpeg + FFprobe (BtbN official win64-gpl static)...');
  const release = await fetchJson('https://api.github.com/repos/BtbN/FFmpeg-Builds/releases/latest');
  // Prefer versioned stable release static GPL build (e.g. ffmpeg-n7.1-latest-win64-gpl-7.1.zip), fall back to master-latest-win64-gpl.zip
  const gplStaticAssets = release.assets.filter(
    (a) => /^ffmpeg-n\d+\.\d+-latest-win64-gpl-\d+\.\d+\.zip$/i.test(a.name),
  );
  gplStaticAssets.sort((a, b) => b.name.localeCompare(a.name));
  const zipAsset =
    gplStaticAssets[0] ??
    release.assets.find((a) => a.name === 'ffmpeg-master-latest-win64-gpl.zip');
  const sumAsset = release.assets.find((a) => a.name === 'checksums.sha256');
  if (!zipAsset) throw new Error('No BtbN win64-gpl static zip found in latest release');

  const zipPath = path.join(TMP_DIR, zipAsset.name);
  const extractDir = path.join(TMP_DIR, 'ffmpeg-extract');
  await downloadFile(zipAsset.browser_download_url, zipPath);
  const archiveSha = sha256File(zipPath);

  let verified = false;
  if (sumAsset) {
    const sumText = await fetchText(sumAsset.browser_download_url);
    const expected = parseChecksumLine(sumText, zipAsset.name);
    if (expected) {
      if (expected !== archiveSha) {
        fs.rmSync(zipPath, { force: true });
        throw new Error(`FFmpeg zip SHA-256 mismatch! expected=${expected} actual=${archiveSha}`);
      }
      verified = true;
      console.log(`  Verified ${zipAsset.name} SHA-256: ${archiveSha}`);
    }
  }

  extractZip(zipPath, extractDir);
  const ffmpegSrc = findFileRecursive(extractDir, 'ffmpeg.exe');
  const ffprobeSrc = findFileRecursive(extractDir, 'ffprobe.exe');
  if (!ffmpegSrc || !ffprobeSrc) throw new Error('ffmpeg.exe or ffprobe.exe missing from archive');

  const ffmpegDest = path.join(ENGINE_DIR, 'ffmpeg.exe');
  const ffprobeDest = path.join(ENGINE_DIR, 'ffprobe.exe');
  fs.copyFileSync(ffmpegSrc, ffmpegDest);
  fs.copyFileSync(ffprobeSrc, ffprobeDest);

  const licenseSrc = findFileRecursive(extractDir, 'license.txt');
  if (licenseSrc) fs.copyFileSync(licenseSrc, path.join(LICENSE_DIR, 'FFMPEG-GPL3-LICENSE.txt'));

  fs.rmSync(zipPath, { force: true });
  fs.rmSync(extractDir, { recursive: true, force: true });

  const common = {
    releaseTag: release.tag_name,
    archiveName: zipAsset.name,
    archiveSha256: archiveSha,
    downloadUrl: zipAsset.browser_download_url,
    sourceUrl: 'https://github.com/BtbN/FFmpeg-Builds',
    upstreamSourceUrl: 'https://ffmpeg.org/download.html',
    license: 'GPL-3.0-or-later',
    upstreamChecksumVerified: verified,
    verifiedAt: new Date().toISOString(),
  };

  return {
    ffmpeg: {
      binary: 'ffmpeg.exe',
      version: probeVersion(ffmpegDest, ['-version']),
      sha256: sha256File(ffmpegDest),
      ...common,
    },
    ffprobe: {
      binary: 'ffprobe.exe',
      version: probeVersion(ffprobeDest, ['-version']),
      sha256: sha256File(ffprobeDest),
      ...common,
    },
  };
}

async function main() {
  if (verifyExistingManifest()) return;

  const aria2 = await provisionAria2();
  const ytdlp = await provisionYtDlp();
  const deno = await provisionDeno();
  const { ffmpeg, ffprobe } = await provisionFfmpeg();

  const manifest = {
    schemaVersion: 1,
    platform: 'win32-x64',
    generatedAt: new Date().toISOString(),
    engines: {
      aria2,
      'yt-dlp': ytdlp,
      deno,
      ffmpeg,
      ffprobe,
    },
  };

  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2), 'utf8');
  fs.rmSync(TMP_DIR, { recursive: true, force: true });
  console.log('\nEngine provisioning complete. Manifest written to:', MANIFEST_PATH);
  for (const [name, info] of Object.entries(manifest.engines)) {
    console.log(`  - ${name}: ${info.version} (sha256: ${info.sha256.slice(0, 16)}...)`);
  }
}

main().catch((err) => {
  console.error('Engine provisioning failed:', err);
  process.exit(1);
});
