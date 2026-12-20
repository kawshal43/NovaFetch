/**
 * Generates crisp anti-aliased NovaFetch icons (SVG, PNG at multiple sizes, multi-resolution Windows ICO,
 * and macOS ICNS) using pure Node built-ins (zlib + fs) with supersampled SDF rendering. Zero external dependencies.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const ICONS_DIR = path.join(REPO_ROOT, 'resources', 'icons');
const EXT_ICONS_DIR = path.join(REPO_ROOT, 'apps', 'browser-extension', 'public', 'icons');

fs.mkdirSync(ICONS_DIR, { recursive: true });
fs.mkdirSync(EXT_ICONS_DIR, { recursive: true });

// --- CRC32 for PNG chunks ---
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function encodeIcoBmpDib(size, rgba) {
  // Standard 32-bit BGRA BMP DIB (BITMAPINFOHEADER + bottom-up XOR BGRA pixels + 4-byte-aligned 1-bpp AND mask)
  // Compatible with EVERY Windows API: Shell32, LoadImageW, System.Drawing.Icon, rcedit, Explorer, and Electron.
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);          // biSize
  header.writeInt32LE(size, 4);         // biWidth
  header.writeInt32LE(size * 2, 8);     // biHeight (XOR + AND masks combined)
  header.writeUInt16LE(1, 12);          // biPlanes
  header.writeUInt16LE(32, 14);         // biBitCount (32-bit BGRA)
  header.writeUInt32LE(0, 16);          // biCompression = BI_RGB
  const xorSize = size * size * 4;
  const andRowStride = Math.ceil(size / 32) * 4;
  const andSize = andRowStride * size;
  header.writeUInt32LE(xorSize + andSize, 20); // biSizeImage

  const xorBuf = Buffer.alloc(xorSize);
  const andBuf = Buffer.alloc(andSize);

  for (let y = 0; y < size; y++) {
    const srcY = size - 1 - y; // BMP DIB rows are stored bottom-up
    for (let x = 0; x < size; x++) {
      const srcIdx = (srcY * size + x) * 4;
      const dstIdx = (y * size + x) * 4;
      const r = rgba[srcIdx];
      const g = rgba[srcIdx + 1];
      const b = rgba[srcIdx + 2];
      const a = rgba[srcIdx + 3];
      xorBuf[dstIdx] = b;
      xorBuf[dstIdx + 1] = g;
      xorBuf[dstIdx + 2] = r;
      xorBuf[dstIdx + 3] = a;
      // Set AND mask bit to 1 for fully transparent pixels
      if (a === 0) {
        andBuf[y * andRowStride + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
  }
  return Buffer.concat([header, xorBuf, andBuf]);
}

function encodeIco(entries) {
  // Microsoft ICO specification: BMP DIB for sizes < 256 (16..128) and PNG for 256x256
  const count = entries.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type 1 = ICO
  header.writeUInt16LE(count, 4);

  const payloads = entries.map(({ size, rgba, png }) => ({
    size,
    data: size >= 256 ? png : encodeIcoBmpDib(size, rgba),
  }));

  const dirEntries = [];
  let offset = 6 + count * 16;
  for (const { size, data } of payloads) {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size;
    entry[1] = size >= 256 ? 0 : size;
    entry[2] = 0; // palette
    entry[3] = 0; // reserved
    entry.writeUInt16LE(1, 4); // planes
    entry.writeUInt16LE(32, 6); // bpp
    entry.writeUInt32LE(data.length, 8);
    entry.writeUInt32LE(offset, 12);
    dirEntries.push(entry);
    offset += data.length;
  }
  return Buffer.concat([header, ...dirEntries, ...payloads.map((p) => p.data)]);
}

function encodeIcns(pngBySize) {
  // Modern macOS ICNS container accepts PNG-compressed chunks natively (macOS 10.7+ through macOS 15+)
  const typeBySize = [
    [16, 'icp4'],
    [32, 'icp5'],
    [64, 'icp6'],
    [128, 'ic07'],
    [256, 'ic08'],
    [512, 'ic09'],
    [1024, 'ic10'],
  ];
  const chunks = [];
  for (const [size, chunkType] of typeBySize) {
    const png = pngBySize.get(size);
    if (!png) continue;
    const hdr = Buffer.alloc(8);
    hdr.write(chunkType, 0, 4, 'ascii');
    hdr.writeUInt32BE(8 + png.length, 4);
    chunks.push(hdr, png);
  }
  const body = Buffer.concat(chunks);
  const fileHdr = Buffer.alloc(8);
  fileHdr.write('icns', 0, 4, 'ascii');
  fileHdr.writeUInt32BE(8 + body.length, 4);
  return Buffer.concat([fileHdr, body]);
}

// --- SDF primitives in normalized [0, 1] space ---
function sdRoundedBox(px, py, cx, cy, hx, hy, r) {
  const qx = Math.abs(px - cx) - hx + r;
  const qy = Math.abs(py - cy) - hy + r;
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inside = Math.min(Math.max(qx, qy), 0);
  return outside + inside - r;
}

function sdSegment(px, py, ax, ay, bx, by) {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const h = Math.max(0, Math.min(1, (pax * bax + pay * bay) / (bax * bax + bay * bay)));
  return Math.hypot(pax - bax * h, pay - bay * h);
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function mix(a, b, t) {
  return a + (b - a) * t;
}

function sampleIcon(u, v) {
  // Outer Windows 11 squircle badge
  const dOuter = sdRoundedBox(u, v, 0.5, 0.5, 0.44, 0.44, 0.14);
  if (dOuter > 0.01) return [0, 0, 0, 0];

  // Refined deep cobalt blue gradient (Win11 accent style)
  const gradT = clamp01((v - 0.06) / 0.88);
  let r = mix(37, 23, gradT);   // #2563EB -> #1746B8
  let g = mix(99, 70, gradT);
  let b = mix(235, 184, gradT);

  // Subtle top sheen border inside badge
  const innerRim = Math.abs(dOuter + 0.018);
  if (innerRim < 0.012 && v < 0.48) {
    const rimAmt = (1 - innerRim / 0.012) * 0.18 * (1 - v / 0.48);
    r = mix(r, 255, rimAmt);
    g = mix(g, 255, rimAmt);
    b = mix(b, 255, rimAmt);
  }

  // Crisp white download chevron + vertical shaft + base tray bar
  const strokeW = 0.046;
  const dShaft = sdSegment(u, v, 0.5, 0.23, 0.5, 0.59) - strokeW;
  const dLeftWing = sdSegment(u, v, 0.32, 0.44, 0.5, 0.615) - strokeW;
  const dRightWing = sdSegment(u, v, 0.68, 0.44, 0.5, 0.615) - strokeW;
  const dArrow = Math.min(dShaft, dLeftWing, dRightWing);

  // Clean horizontal progress/tray bar underneath
  const dTray = sdRoundedBox(u, v, 0.5, 0.745, 0.22, 0.036, 0.032);

  // Subtle cyan-white accent dot on right side of tray to convey active velocity
  const dGlyph = Math.min(dArrow, dTray);
  if (dGlyph < 0) {
    r = 255;
    g = 255;
    b = 255;
  } else if (dGlyph < 0.015) {
    const t = 1 - dGlyph / 0.015;
    r = mix(r, 255, t);
    g = mix(g, 255, t);
    b = mix(b, 255, t);
  }

  const alpha = dOuter <= 0 ? 1 : clamp01(1 - dOuter / 0.01);
  return [r, g, b, alpha * 255];
}

function renderIconRgba(size) {
  const ss = size <= 32 ? 4 : 2; // supersampling for razor-sharp edges
  const buf = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = (x + (sx + 0.5) / ss) / size;
          const v = (y + (sy + 0.5) / ss) / size;
          const [sr, sg, sb, sa] = sampleIcon(u, v);
          // Premultiply alpha for clean AA blending
          const an = sa / 255;
          r += sr * an;
          g += sg * an;
          b += sb * an;
          a += sa;
        }
      }
      const n = ss * ss;
      const outA = a / n;
      const idx = (y * size + x) * 4;
      if (outA > 0.5) {
        const inv = 255 / outA;
        buf[idx] = Math.min(255, Math.round((r / n) * inv));
        buf[idx + 1] = Math.min(255, Math.round((g / n) * inv));
        buf[idx + 2] = Math.min(255, Math.round((b / n) * inv));
        buf[idx + 3] = Math.min(255, Math.round(outA));
      } else {
        buf[idx] = 0;
        buf[idx + 1] = 0;
        buf[idx + 2] = 0;
        buf[idx + 3] = 0;
      }
    }
  }
  return buf;
}

// Write crisp vector SVG master
const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512" fill="none">
  <defs>
    <linearGradient id="nf-bg" x1="256" y1="32" x2="256" y2="480" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#2563EB"/>
      <stop offset="100%" stop-color="#1746B8"/>
    </linearGradient>
  </defs>
  <rect x="32" y="32" width="448" height="448" rx="92" fill="url(#nf-bg)"/>
  <rect x="36" y="36" width="440" height="440" rx="88" stroke="white" stroke-opacity="0.16" stroke-width="6"/>
  <path d="M256 122V304M164 226L256 315L348 226" stroke="white" stroke-width="44" stroke-linecap="round" stroke-linejoin="round"/>
  <rect x="144" y="364" width="224" height="38" rx="19" fill="white"/>
</svg>
`;
fs.writeFileSync(path.join(ICONS_DIR, 'icon.svg'), svg, 'utf8');

// Generate multi-res PNGs, Windows ICO, and macOS ICNS
const allSizes = [16, 24, 32, 48, 64, 128, 256, 512, 1024];
const icoSizeSet = new Set([16, 24, 32, 48, 64, 128, 256]);
const icoEntries = [];
const pngBySize = new Map();
for (const size of allSizes) {
  const rgba = renderIconRgba(size);
  const png = encodePng(size, size, rgba);
  pngBySize.set(size, png);
  if (icoSizeSet.has(size)) {
    icoEntries.push({ size, rgba, png });
  }
  fs.writeFileSync(path.join(ICONS_DIR, `icon-${size}.png`), png);
}
fs.writeFileSync(path.join(ICONS_DIR, 'icon.png'), pngBySize.get(256));
fs.writeFileSync(path.join(ICONS_DIR, 'icon.ico'), encodeIco(icoEntries));
fs.writeFileSync(path.join(ICONS_DIR, 'icon.icns'), encodeIcns(pngBySize));

// Copy extension icon sizes (16, 32, 48, 128)
for (const size of [16, 32, 48, 128]) {
  fs.writeFileSync(path.join(EXT_ICONS_DIR, `icon-${size}.png`), pngBySize.get(size));
}

console.log(`Generated NovaFetch icons (PNG/SVG/ICO/ICNS) in ${ICONS_DIR} and ${EXT_ICONS_DIR}`);
