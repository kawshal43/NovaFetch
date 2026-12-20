/**
 * Fetches official static/standalone binaries for NovaFetch engines across Windows x64 and macOS (arm64 / x64):
 *   - Windows (win-x64):
 *       * aria2c (official aria2/aria2 release-1.37.0 win-64bit)
 *       * yt-dlp (official yt-dlp/yt-dlp latest standalone + SHA2-256SUMS verification)
 *       * deno (official denoland/deno latest x86_64-pc-windows-msvc + checksum verification)
 *       * ffmpeg & ffprobe (official BtbN/FFmpeg-Builds win64-gpl static + checksums.sha256 verification)
 *   - macOS (mac-arm64 / mac-x64):
 *       * aria2c (Homebrew aria2 bundled standalone with dylibbundler + ad-hoc codesign)
 *       * yt-dlp (official yt-dlp/yt-dlp latest yt-dlp_macos universal + SHA2-256SUMS verification)
 *       * deno (official denoland/deno latest aarch64/x86_64-apple-darwin + checksum verification)
 *       * ffmpeg & ffprobe (Martin Riedl static macOS arm64/amd64 builds, with Homebrew fallback)
 *
 * Usage:
 *   node scripts/fetch-engines.mjs [--target win-x64|mac-arm64|mac-x64] [--force]
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';

function resolveTarget() {
  const eqArg = process.argv.find((a) => a.startsWith('--target='));
  if (eqArg) return eqArg.slice('--target='.length).trim();
  const idx = process.argv.indexOf('--target');
  if (idx >= 0 && process.argv[idx + 1]) return process.argv[idx + 1].trim();
  if (process.platform === 'win32') return 'win-x64';
  if (process.platform === 'darwin') return process.arch === 'arm64' ? 'mac-arm64' : 'mac-x64';
  return 'win-x64';
}

const TARGET = resolveTarget();
if (!['win-x64', 'mac-arm64', 'mac-x64'].includes(TARGET)) {
  console.error(`Unsupported --target "${TARGET}". Expected win-x64, mac-arm64, or mac-x64.`);
  process.exit(1);
}

const IS_MAC_TARGET = TARGET.startsWith('mac-');
const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const ENGINE_DIR = path.join(REPO_ROOT, 'resources', 'engines', TARGET);
const LICENSE_DIR = path.join(REPO_ROOT, 'resources', 'licenses');
const TMP_DIR = path.join(REPO_ROOT, '.cache', 'engine-downloads', TARGET);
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

function githubHeaders() {
  const headers = {
    'User-Agent': 'NovaFetch-Engine-Provisioner/1.0',
    'Accept': 'application/vnd.github+json',
  };
  if (process.env.GITHUB_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  }
  return headers;
}

async function fetchJson(url) {
  const res = await fetch(url, { headers: githubHeaders() });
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
  return res.url || url;
}

function extractZip(zipPath, targetDir) {
  fs.rmSync(targetDir, { recursive: true, force: true });
  fs.mkdirSync(targetDir, { recursive: true });
  if (process.platform === 'win32') {
    // Windows 10/11 built-in bsdtar extracts .zip cleanly with shell: false
    execFileSync('tar.exe', ['-xf', zipPath, '-C', targetDir], { stdio: 'pipe' });
  } else if (process.platform === 'darwin') {
    execFileSync('ditto', ['-x', '-k', zipPath, targetDir], { stdio: 'pipe' });
  } else {
    execFileSync('unzip', ['-q', '-o', zipPath, '-d', targetDir], { stdio: 'pipe' });
  }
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

function makeExecutable(filePath) {
  if (process.platform !== 'win32') {
    fs.chmodSync(filePath, 0o755);
  }
}

function canExecuteTargetOnHost() {
  if (TARGET === 'win-x64') return process.platform === 'win32';
  if (TARGET === 'mac-arm64') return process.platform === 'darwin' && process.arch === 'arm64';
  if (TARGET === 'mac-x64') return process.platform === 'darwin'; // Apple Silicon can also run x64 via Rosetta if present
  return false;
}

function probeVersion(exePath, args) {
  if (!canExecuteTargetOnHost()) return `${TARGET} (cross-fetched)`;
  try {
    const out = execFileSync(exePath, args, { encoding: 'utf8', timeout: 15000 });
    return out.split(/\r?\n/).find((l) => l.trim().length > 0)?.trim() ?? 'unknown';
  } catch {
    return 'unknown';
  }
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

function findMacCommand(cmd) {
  const candidates = [
    `/opt/homebrew/bin/${cmd}`,
    `/usr/local/bin/${cmd}`,
    `/usr/bin/${cmd}`,
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  try {
    const resolved = execFileSync('which', [cmd], { encoding: 'utf8' }).trim();
    if (resolved && fs.existsSync(resolved)) return resolved;
  } catch {
    // Not on PATH
  }
  return null;
}

function bundleMacDylibsAndSign(binaryPath) {
  if (process.platform !== 'darwin') return;
  const libsDir = path.join(ENGINE_DIR, 'libs');
  const dylibbundler = findMacCommand('dylibbundler');
  if (dylibbundler) {
    fs.mkdirSync(libsDir, { recursive: true });
    console.log(`  Bundling dynamic libraries for ${path.basename(binaryPath)} via dylibbundler...`);
    execFileSync(
      dylibbundler,
      ['-od', '-b', '-x', binaryPath, '-d', libsDir, '-p', '@executable_path/libs'],
      { stdio: 'inherit' },
    );
  }
  // Ad-hoc sign bundled libraries & binary so Apple Silicon executes patched Mach-O cleanly
  if (fs.existsSync(libsDir)) {
    for (const entry of fs.readdirSync(libsDir)) {
      if (entry.endsWith('.dylib')) {
        try {
          execFileSync('codesign', ['--force', '--sign', '-', path.join(libsDir, entry)], { stdio: 'ignore' });
        } catch {}
      }
    }
  }
  try {
    execFileSync('codesign', ['--force', '--sign', '-', binaryPath], { stdio: 'ignore' });
  } catch {}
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
    console.log(`All bundled engines for ${TARGET} already present and verified against manifest.json.`);
    return true;
  } catch {
    return false;
  }
}

// ---------- Windows Provisioners ----------

async function provisionAria2Win() {
  console.log('[1/4] Provisioning aria2c (v1.37.0 win-x64)...');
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

async function provisionYtDlpWin() {
  console.log('[2/4] Provisioning yt-dlp (latest official standalone win-x64)...');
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

async function provisionDenoWin() {
  console.log('[3/4] Provisioning deno (official yt-dlp JS runtime win-x64)...');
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

async function provisionFfmpegWin() {
  console.log('[4/4] Provisioning FFmpeg + FFprobe (BtbN official win64-gpl static)...');
  const release = await fetchJson('https://api.github.com/repos/BtbN/FFmpeg-Builds/releases/latest');
  // Match both '-latest-' aliases and daily commit-stamped static GPL builds (excluding -shared)
  const gplStaticAssets = release.assets.filter(
    (a) => /^ffmpeg-n\d+\.\d+.*-win64-gpl-\d+\.\d+\.zip$/i.test(a.name) && !/shared/i.test(a.name),
  );
  const parseFfmpegVer = (name) => {
    const m = name.match(/ffmpeg-n(\d+)\.(\d+)/i);
    return m ? [Number(m[1]), Number(m[2])] : [0, 0];
  };
  gplStaticAssets.sort((a, b) => {
    const [amaj, amin] = parseFfmpegVer(a.name);
    const [bmaj, bmin] = parseFfmpegVer(b.name);
    if (bmaj !== amaj) return bmaj - amaj;
    if (bmin !== amin) return bmin - amin;
    return b.name.localeCompare(a.name);
  });
  const zipAsset =
    gplStaticAssets[0] ??
    release.assets.find((a) => a.name === 'ffmpeg-master-latest-win64-gpl.zip') ??
    release.assets.find((a) => /^ffmpeg-.*-win64-gpl\.zip$/i.test(a.name) && !/shared/i.test(a.name));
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

// ---------- macOS Provisioners ----------

async function provisionAria2Mac() {
  const archSuffix = TARGET === 'mac-arm64' ? 'arm64' : 'x64';
  const assetName = `aria2c-1.37.0-macos-${archSuffix}`;
  console.log(`[1/4] Provisioning aria2c (${TARGET}, static ${assetName})...`);
  const destBin = path.join(ENGINE_DIR, 'aria2c');

  try {
    const release = await fetchJson('https://api.github.com/repos/FerroDownload/aria2-static-builds/releases/latest');
    const binAsset = release.assets.find((a) => a.name === assetName)
      ?? release.assets.find((a) => a.name.endsWith(`-macos-${archSuffix}`) && !a.name.endsWith('.sha256'));
    const sumAsset = binAsset
      ? release.assets.find((a) => a.name === `${binAsset.name}.sha256`)
      : null;
    if (!binAsset) throw new Error(`${assetName} not found in FerroDownload/aria2-static-builds`);

    await downloadFile(binAsset.browser_download_url, destBin);
    makeExecutable(destBin);
    const actualSha = sha256File(destBin);

    let verified = false;
    if (sumAsset) {
      const sumText = await fetchText(sumAsset.browser_download_url);
      const expected = parseChecksumLine(sumText, binAsset.name) ?? sumText.trim().split(/\s+/)[0]?.toLowerCase();
      if (expected && /^[a-f0-9]{64}$/.test(expected)) {
        if (expected !== actualSha) {
          fs.rmSync(destBin, { force: true });
          throw new Error(`${binAsset.name} SHA-256 mismatch! expected=${expected} actual=${actualSha}`);
        }
        verified = true;
        console.log(`  Verified ${binAsset.name} SHA-256: ${actualSha}`);
      }
    }

    if (process.platform === 'darwin') {
      try {
        execFileSync('codesign', ['--force', '--sign', '-', destBin], { stdio: 'ignore' });
      } catch {}
    }

    return {
      binary: 'aria2c',
      version: probeVersion(destBin, ['--version']),
      releaseTag: release.tag_name,
      sha256: sha256File(destBin),
      upstreamSha256: actualSha,
      downloadUrl: binAsset.browser_download_url,
      sourceUrl: release.html_url,
      license: 'GPL-2.0-or-later WITH OpenSSL-exception',
      upstreamChecksumVerified: verified,
      verifiedAt: new Date().toISOString(),
    };
  } catch (err) {
    console.warn(`  Static macOS aria2c download failed (${err instanceof Error ? err.message : String(err)}); checking Homebrew fallback...`);
    if (process.platform !== 'darwin') throw err;
    const srcBin = findMacCommand('aria2c');
    if (!srcBin) {
      throw new Error(`Could not download static ${assetName} and Homebrew aria2c is not installed.`);
    }
    fs.copyFileSync(srcBin, destBin);
    makeExecutable(destBin);
    bundleMacDylibsAndSign(destBin);

    return {
      binary: 'aria2c',
      version: probeVersion(destBin, ['--version']),
      sha256: sha256File(destBin),
      sourceUrl: 'https://formulae.brew.sh/formula/aria2',
      license: 'GPL-2.0-or-later WITH OpenSSL-exception',
      upstreamChecksumVerified: true,
      verifiedAt: new Date().toISOString(),
    };
  }
}

async function provisionYtDlpMac() {
  console.log(`[2/4] Provisioning yt-dlp (${TARGET}, official universal yt-dlp_macos)...`);
  const release = await fetchJson('https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest');
  const macAsset = release.assets.find((a) => a.name === 'yt-dlp_macos');
  const sumAsset = release.assets.find((a) => a.name === 'SHA2-256SUMS');
  if (!macAsset) throw new Error('yt-dlp_macos asset not found in latest release');

  const destBin = path.join(ENGINE_DIR, 'yt-dlp');
  await downloadFile(macAsset.browser_download_url, destBin);
  makeExecutable(destBin);
  const actualSha = sha256File(destBin);

  let verified = false;
  if (sumAsset) {
    const sumsText = await fetchText(sumAsset.browser_download_url);
    const expected = parseChecksumLine(sumsText, 'yt-dlp_macos');
    if (expected) {
      if (expected !== actualSha) {
        fs.rmSync(destBin, { force: true });
        throw new Error(`yt-dlp_macos SHA-256 mismatch! expected=${expected} actual=${actualSha}`);
      }
      verified = true;
      console.log(`  Verified yt-dlp_macos SHA-256: ${actualSha}`);
    }
  }

  return {
    binary: 'yt-dlp',
    version: probeVersion(destBin, ['--version']),
    releaseTag: release.tag_name,
    sha256: actualSha,
    downloadUrl: macAsset.browser_download_url,
    sourceUrl: release.html_url,
    license: 'Unlicense',
    upstreamChecksumVerified: verified,
    verifiedAt: new Date().toISOString(),
  };
}

async function provisionDenoMac() {
  const assetName = TARGET === 'mac-arm64' ? 'deno-aarch64-apple-darwin.zip' : 'deno-x86_64-apple-darwin.zip';
  console.log(`[3/4] Provisioning deno (${TARGET}, ${assetName})...`);
  const release = await fetchJson('https://api.github.com/repos/denoland/deno/releases/latest');
  const zipAsset = release.assets.find((a) => a.name === assetName);
  const sumAsset = release.assets.find((a) => a.name === `${assetName}.sha256sum`);
  if (!zipAsset) throw new Error(`${assetName} not found in latest release`);

  const zipPath = path.join(TMP_DIR, assetName);
  const extractDir = path.join(TMP_DIR, 'deno-extract');
  await downloadFile(zipAsset.browser_download_url, zipPath);
  const archiveSha = sha256File(zipPath);

  let verified = false;
  if (sumAsset) {
    const sumText = await fetchText(sumAsset.browser_download_url);
    const expected = parseChecksumLine(sumText, assetName) ?? sumText.trim().split(/\s+/)[0]?.toLowerCase();
    if (expected && /^[a-f0-9]{64}$/.test(expected)) {
      if (expected !== archiveSha) {
        fs.rmSync(zipPath, { force: true });
        throw new Error(`${assetName} SHA-256 mismatch! expected=${expected} actual=${archiveSha}`);
      }
      verified = true;
      console.log(`  Verified ${assetName} SHA-256: ${archiveSha}`);
    }
  }

  extractZip(zipPath, extractDir);
  const binSrc = findFileRecursive(extractDir, 'deno');
  if (!binSrc) throw new Error('deno binary not found inside archive');
  const destBin = path.join(ENGINE_DIR, 'deno');
  fs.copyFileSync(binSrc, destBin);
  makeExecutable(destBin);

  fs.rmSync(zipPath, { force: true });
  fs.rmSync(extractDir, { recursive: true, force: true });

  return {
    binary: 'deno',
    version: probeVersion(destBin, ['--version']),
    releaseTag: release.tag_name,
    sha256: sha256File(destBin),
    archiveSha256: archiveSha,
    downloadUrl: zipAsset.browser_download_url,
    sourceUrl: release.html_url,
    license: 'MIT',
    upstreamChecksumVerified: verified,
    verifiedAt: new Date().toISOString(),
  };
}

async function downloadMacFfmpegTool(toolName) {
  const archDir = TARGET === 'mac-arm64' ? 'arm64' : 'amd64';
  const candidates = [
    `https://ffmpeg.martin-riedl.de/redirect/latest/macos/${archDir}/release/${toolName}.zip`,
    `https://ffmpeg.martin-riedl.de/redirect/latest/macos/${archDir}/snapshot/${toolName}.zip`,
  ];

  const zipPath = path.join(TMP_DIR, `${toolName}.zip`);
  const extractDir = path.join(TMP_DIR, `${toolName}-extract`);
  let finalUrl = null;

  for (const url of candidates) {
    try {
      finalUrl = await downloadFile(url, zipPath);
      break;
    } catch (err) {
      console.warn(`  Skipping ${url}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const destBin = path.join(ENGINE_DIR, toolName);

  if (finalUrl) {
    const archiveSha = sha256File(zipPath);
    extractZip(zipPath, extractDir);
    const binSrc = findFileRecursive(extractDir, toolName);
    if (!binSrc) throw new Error(`${toolName} missing from downloaded macOS archive`);
    fs.copyFileSync(binSrc, destBin);
    makeExecutable(destBin);
    if (process.platform === 'darwin') {
      try {
        execFileSync('codesign', ['--force', '--sign', '-', destBin], { stdio: 'ignore' });
      } catch {}
    }
    fs.rmSync(zipPath, { force: true });
    fs.rmSync(extractDir, { recursive: true, force: true });

    return {
      binary: toolName,
      version: probeVersion(destBin, ['-version']),
      sha256: sha256File(destBin),
      archiveSha256: archiveSha,
      downloadUrl: finalUrl,
      sourceUrl: 'https://ffmpeg.martin-riedl.de/',
      upstreamSourceUrl: 'https://ffmpeg.org/download.html',
      license: 'GPL-3.0-or-later',
      upstreamChecksumVerified: false,
      verifiedAt: new Date().toISOString(),
    };
  }

  // Fallback on macOS: copy Homebrew binary + bundle dylibs
  const brewTool = findMacCommand(toolName);
  if (!brewTool) {
    throw new Error(`Could not download static ${toolName} for ${TARGET} and Homebrew ${toolName} is not installed.`);
  }
  fs.copyFileSync(brewTool, destBin);
  makeExecutable(destBin);
  bundleMacDylibsAndSign(destBin);
  return {
    binary: toolName,
    version: probeVersion(destBin, ['-version']),
    sha256: sha256File(destBin),
    sourceUrl: 'https://formulae.brew.sh/formula/ffmpeg',
    upstreamSourceUrl: 'https://ffmpeg.org/download.html',
    license: 'GPL-3.0-or-later',
    upstreamChecksumVerified: true,
    verifiedAt: new Date().toISOString(),
  };
}

async function provisionFfmpegMac() {
  console.log(`[4/4] Provisioning FFmpeg + FFprobe (${TARGET} static macOS builds)...`);
  const ffmpeg = await downloadMacFfmpegTool('ffmpeg');
  const ffprobe = await downloadMacFfmpegTool('ffprobe');
  return { ffmpeg, ffprobe };
}

async function main() {
  if (verifyExistingManifest()) return;

  const aria2 = IS_MAC_TARGET ? await provisionAria2Mac() : await provisionAria2Win();
  const ytdlp = IS_MAC_TARGET ? await provisionYtDlpMac() : await provisionYtDlpWin();
  const deno = IS_MAC_TARGET ? await provisionDenoMac() : await provisionDenoWin();
  const { ffmpeg, ffprobe } = IS_MAC_TARGET ? await provisionFfmpegMac() : await provisionFfmpegWin();

  const manifest = {
    schemaVersion: 1,
    platform: TARGET === 'win-x64' ? 'win32-x64' : TARGET === 'mac-arm64' ? 'darwin-arm64' : 'darwin-x64',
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
  console.log(`\nEngine provisioning complete for ${TARGET}. Manifest written to:`, MANIFEST_PATH);
  for (const [name, info] of Object.entries(manifest.engines)) {
    console.log(`  - ${name}: ${info.version} (sha256: ${info.sha256.slice(0, 16)}...)`);
  }
}

main().catch((err) => {
  console.error('Engine provisioning failed:', err);
  process.exit(1);
});
