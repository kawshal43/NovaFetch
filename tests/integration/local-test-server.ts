import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

export interface LocalTestServerHandle {
  baseUrl: string;
  port: number;
  fixtureDir: string;
  files: {
    binaryPath: string;
    binarySha256: string;
    binarySize: number;
    videoMp4Path: string;
    videoMp4Sha256: string;
    hlsMasterUrl: string;
    dashMpdUrl: string;
  };
  setDynamicEtag: (etag: string) => void;
  resetFlakyCounter: () => void;
  close: () => Promise<void>;
}

/**
 * Generates compact original synthetic media fixtures via FFmpeg and starts a controlled
 * local HTTP test server simulating Range, no-Range, redirects, chunked/no-Content-Length,
 * dropped/flaky connections, slow throttle, Sinhala RFC5987 headers, HTTP errors, HLS VOD, and MPEG-DASH.
 */
export async function startLocalTestServer(ffmpegPath: string, workDir: string): Promise<LocalTestServerHandle> {
  const fixtureDir = path.join(workDir, 'fixtures');
  const hlsDir = path.join(fixtureDir, 'hls');
  const dashDir = path.join(fixtureDir, 'dash');
  fs.mkdirSync(hlsDir, { recursive: true });
  fs.mkdirSync(dashDir, { recursive: true });

  // 1. Deterministic 4 MB binary file for multi-connection, Range, Pause/Resume & SHA-256 verification
  const binaryPath = path.join(fixtureDir, 'payload-4mb.bin');
  const buf = crypto.randomBytes(4 * 1024 * 1024);
  fs.writeFileSync(binaryPath, buf);
  const binarySha256 = crypto.createHash('sha256').update(buf).digest('hex');

  // 2. Original synthetic 3-second 1280x720 H.264 + AAC 48kHz MP4 video generated via FFmpeg
  const videoMp4Path = path.join(fixtureDir, 'synthetic-720p.mp4');
  execFileSync(
    ffmpegPath,
    [
      '-hide_banner', '-y', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30:duration=3',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=3',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '128k',
      '-movflags', '+faststart',
      videoMp4Path,
    ],
    { timeout: 30000, windowsHide: true },
  );
  const videoMp4Sha256 = crypto.createHash('sha256').update(fs.readFileSync(videoMp4Path)).digest('hex');

  // 3. Synthetic HLS VOD fixture (.m3u8 + .ts segments)
  const hlsPlaylistPath = path.join(hlsDir, 'stream.m3u8');
  execFileSync(
    ffmpegPath,
    [
      '-hide_banner', '-y', '-loglevel', 'error',
      '-i', videoMp4Path,
      '-c', 'copy',
      '-hls_time', '1',
      '-hls_list_size', '0',
      '-hls_segment_filename', path.join(hlsDir, 'seg_%03d.ts'),
      hlsPlaylistPath,
    ],
    { timeout: 30000, windowsHide: true },
  );

  // 4. Synthetic MPEG-DASH fixture (.mpd + init/chunk m4s)
  const dashMpdPath = path.join(dashDir, 'manifest.mpd');
  execFileSync(
    ffmpegPath,
    [
      '-hide_banner', '-y', '-loglevel', 'error',
      '-i', videoMp4Path,
      '-c', 'copy',
      '-f', 'dash',
      '-seg_duration', '1',
      dashMpdPath,
    ],
    { cwd: dashDir, timeout: 30000, windowsHide: true },
  );

  let dynamicEtag = '"etag-v1"';
  let flakyCount = 0;

  const serveFileWithRange = (req: http.IncomingMessage, res: http.ServerResponse, filePath: string, mime: string, opts?: {
    allowRange?: boolean;
    noContentLength?: boolean;
    throttleBps?: number;
    dispositionHeader?: string;
    etag?: string;
  }) => {
    const stat = fs.statSync(filePath);
    const allowRange = opts?.allowRange ?? true;
    const headers: Record<string, string | number> = {
      'Content-Type': mime,
      'ETag': opts?.etag ?? '"static-v1"',
      'Last-Modified': stat.mtime.toUTCString(),
    };
    if (opts?.dispositionHeader) headers['Content-Disposition'] = opts.dispositionHeader;
    if (allowRange) headers['Accept-Ranges'] = 'bytes';

    if (req.method === 'HEAD') {
      if (!opts?.noContentLength) headers['Content-Length'] = stat.size;
      res.writeHead(200, headers);
      res.end();
      return;
    }

    let start = 0;
    let end = stat.size - 1;
    let status = 200;

    if (allowRange && req.headers.range) {
      const m = req.headers.range.match(/bytes=(\d*)-(\d*)/);
      if (m) {
        start = m[1] ? Number(m[1]) : 0;
        end = m[2] ? Math.min(stat.size - 1, Number(m[2])) : stat.size - 1;
        if (start > end || start >= stat.size) {
          res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
          res.end();
          return;
        }
        status = 206;
        headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`;
      }
    }

    if (!opts?.noContentLength) {
      headers['Content-Length'] = end - start + 1;
    }

    res.writeHead(status, headers);
    const stream = fs.createReadStream(filePath, { start, end, highWaterMark: 32 * 1024 });

    if (opts?.throttleBps && opts.throttleBps > 0) {
      stream.on('data', (chunk: Buffer | string) => {
        stream.pause();
        res.write(chunk);
        const delay = Math.max(5, Math.round((Buffer.byteLength(chunk) / opts.throttleBps!) * 1000));
        setTimeout(() => stream.resume(), delay);
      });
      stream.on('end', () => res.end());
      req.on('close', () => stream.destroy());
    } else {
      stream.pipe(res);
    }
  };

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const p = reqUrl.pathname;

    if (p === '/files/payload-4mb.bin') {
      serveFileWithRange(req, res, binaryPath, 'application/octet-stream', { etag: dynamicEtag });
      return;
    }
    if (p === '/files/slow-4mb.bin') {
      serveFileWithRange(req, res, binaryPath, 'application/octet-stream', { throttleBps: 500 * 1024 });
      return;
    }
    if (p === '/files/no-range.bin') {
      serveFileWithRange(req, res, binaryPath, 'application/octet-stream', { allowRange: false });
      return;
    }
    if (p === '/files/no-length.bin') {
      serveFileWithRange(req, res, binaryPath, 'application/octet-stream', { allowRange: false, noContentLength: true });
      return;
    }
    if (p === '/files/redirect-to-payload') {
      res.writeHead(302, { Location: '/files/payload-4mb.bin' });
      res.end();
      return;
    }
    if (p === '/files/sinhala-video') {
      const encoded = encodeURIComponent('සිංහල වීඩියෝ ටෙස්ට්.mp4');
      serveFileWithRange(req, res, videoMp4Path, 'video/mp4', {
        dispositionHeader: `attachment; filename="fallback.mp4"; filename*=UTF-8''${encoded}`,
      });
      return;
    }
    if (p === '/files/video.mp4') {
      serveFileWithRange(req, res, videoMp4Path, 'video/mp4');
      return;
    }
    if (p === '/files/flaky.bin') {
      if (req.method === 'HEAD') {
        serveFileWithRange(req, res, binaryPath, 'application/octet-stream');
        return;
      }
      flakyCount++;
      if (flakyCount <= 1) {
        res.writeHead(503, { 'Content-Type': 'text/plain' });
        res.end('Temporary service unavailable');
        return;
      }
      serveFileWithRange(req, res, binaryPath, 'application/octet-stream');
      return;
    }
    if (p === '/files/not-found.bin') {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('Not found');
      return;
    }
    if (p === '/media-page.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><head><title>NovaFetch Media Test Page</title></head><body><h1>Test Media</h1><video controls src="/files/video.mp4"></video><a href="/files/payload-4mb.bin">Download 4MB</a></body></html>`);
      return;
    }
    if (p.startsWith('/hls/')) {
      const rel = path.basename(p);
      const target = path.join(hlsDir, rel);
      if (fs.existsSync(target)) {
        const mime = rel.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp2t';
        serveFileWithRange(req, res, target, mime);
        return;
      }
    }
    if (p.startsWith('/dash/')) {
      const rel = path.basename(p);
      const target = path.join(dashDir, rel);
      if (fs.existsSync(target)) {
        const mime = rel.endsWith('.mpd') ? 'application/dash+xml' : 'video/iso.segment';
        serveFileWithRange(req, res, target, mime);
        return;
      }
    }

    res.writeHead(404);
    res.end('Not Found');
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    baseUrl,
    port,
    fixtureDir,
    files: {
      binaryPath,
      binarySha256,
      binarySize: buf.length,
      videoMp4Path,
      videoMp4Sha256,
      hlsMasterUrl: `${baseUrl}/hls/stream.m3u8`,
      dashMpdUrl: `${baseUrl}/dash/manifest.mpd`,
    },
    setDynamicEtag: (e) => {
      dynamicEtag = e;
    },
    resetFlakyCounter: () => {
      flakyCount = 0;
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
