import { describe, expect, it } from 'vitest';
import {
  assertDownloadTransition,
  canTransitionDownloadState,
  classifyFileCategory,
  clampFilenameForDirectory,
  EnqueueDownloadRequestSchema,
  inferSourceKindFromUrl,
  isDangerousFile,
  isRecoverableOnRestart,
  redactUrlForLogs,
  renderFilenameTemplate,
  resolveCollisionFilename,
  sanitizeFilename,
  sanitizeTitleForFilename,
  validateDownloadUrl,
  NativeMessageRequestSchema,
} from '@novafetch/shared';

describe('Download state machine', () => {
  it('allows valid lifecycle transitions', () => {
    expect(canTransitionDownloadState('created', 'analyzing')).toBe(true);
    expect(canTransitionDownloadState('analyzing', 'queued')).toBe(true);
    expect(canTransitionDownloadState('queued', 'connecting')).toBe(true);
    expect(canTransitionDownloadState('connecting', 'downloading')).toBe(true);
    expect(canTransitionDownloadState('downloading', 'pausing')).toBe(true);
    expect(canTransitionDownloadState('pausing', 'paused')).toBe(true);
    expect(canTransitionDownloadState('paused', 'queued')).toBe(true);
    expect(canTransitionDownloadState('downloading', 'merging')).toBe(true);
    expect(canTransitionDownloadState('merging', 'converting')).toBe(true);
    expect(canTransitionDownloadState('converting', 'verifying')).toBe(true);
    expect(canTransitionDownloadState('verifying', 'converting')).toBe(true);
    expect(canTransitionDownloadState('verifying', 'completed')).toBe(true);
    expect(canTransitionDownloadState('created', 'interrupted')).toBe(true);
    expect(canTransitionDownloadState('analyzing', 'interrupted')).toBe(true);
    expect(isRecoverableOnRestart('created')).toBe(true);
    expect(isRecoverableOnRestart('analyzing')).toBe(true);
  });

  it('rejects invalid state jumps', () => {
    expect(canTransitionDownloadState('created', 'completed')).toBe(false);
    expect(canTransitionDownloadState('paused', 'completed')).toBe(false);
    expect(canTransitionDownloadState('unsupported', 'downloading')).toBe(false);
    expect(() => assertDownloadTransition('created', 'completed')).toThrow(/Invalid download state transition/);
  });
});

describe('Filename sanitization & Unicode/Sinhala safety', () => {
  it('preserves Sinhala and Unicode filenames safely', () => {
    const raw = 'නව වීඩියෝ පාඩම - 2026 (සිංහල) 1080p.mp4';
    const clean = sanitizeFilename(raw);
    expect(clean).toBe('නව වීඩියෝ පාඩම - 2026 (සිංහල) 1080p.mp4');
  });

  it('strips path traversal and illegal Windows characters', () => {
    expect(sanitizeFilename('..\\..\\evil/path:name*?"<>|.mp4')).toBe('path_name______.mp4');
    expect(sanitizeFilename('   ...trailing...   ')).toBe('trailing');
  });

  it('guards Windows reserved device names including multi-dot stems and strips BiDi overrides', () => {
    expect(sanitizeFilename('CON.mp4')).toBe('_CON.mp4');
    expect(sanitizeFilename('CON.tar.gz')).toBe('_CON.tar.gz');
    expect(sanitizeFilename('nul')).toBe('_nul');
    expect(sanitizeFilename('LPT1.txt')).toBe('_LPT1.txt');
    expect(sanitizeFilename('invoice_\u202Egpj.exe')).toBe('invoice_gpj.exe');
    expect(sanitizeTitleForFilename('AC/DC - Thunderstruck (Official)', 'mp4')).toBe('AC - DC - Thunderstruck (Official).mp4');
  });

  it('clamps overly long paths safely while keeping extension', () => {
    const dir = 'C:\\Users\\TestUser\\Downloads\\NovaFetch\\Videos\\VeryLongSubfolderName';
    const huge = `${'a'.repeat(300)}.mkv`;
    const clamped = clampFilenameForDirectory(dir, huge, 240);
    expect(dir.length + 1 + clamped.length).toBeLessThanOrEqual(240);
    expect(clamped.endsWith('.mkv')).toBe(true);
  });

  it('resolves filename collisions cleanly', () => {
    const taken = new Set(['movie.mp4', 'movie (1).mp4']);
    expect(resolveCollisionFilename('movie.mp4', (c) => taken.has(c))).toBe('movie (2).mp4');
  });

  it('renders filename templates and strips empty placeholders', () => {
    expect(
      renderFilenameTemplate('{title} [{resolution}].{ext}', {
        title: 'My Video',
        resolution: '1080p',
        ext: 'mp4',
      }),
    ).toBe('My Video [1080p].mp4');

    expect(
      renderFilenameTemplate('{title} [{resolution}].{ext}', {
        title: 'Audio Track',
        ext: '.mp3',
      }),
    ).toBe('Audio Track.mp3');
  });

  it('classifies categories and dangerous executables', () => {
    expect(classifyFileCategory('clip.mkv')).toBe('videos');
    expect(classifyFileCategory('song.flac')).toBe('audio');
    expect(classifyFileCategory('installer.exe')).toBe('applications');
    expect(classifyFileCategory('unknown', null, 'magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567')).toBe('torrents');
    expect(isDangerousFile('setup.exe')).toBe(true);
    expect(isDangerousFile('script.ps1')).toBe(true);
    expect(isDangerousFile('movie.mp4')).toBe(false);
  });
});

describe('URL validation, redaction & Native Messaging schema', () => {
  it('validates safe schemes and blocks dangerous schemes', () => {
    expect(validateDownloadUrl('https://example.com/file.zip').valid).toBe(true);
    expect(validateDownloadUrl('ftp://ftp.example.com/data.tar.gz').valid).toBe(true);
    expect(validateDownloadUrl('magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567').valid).toBe(true);
    expect(validateDownloadUrl('javascript:alert(1)').valid).toBe(false);
    expect(validateDownloadUrl('file:///C:/Windows/System32/cmd.exe').valid).toBe(false);
    expect(validateDownloadUrl('data:text/html,<script>alert(1)</script>').valid).toBe(false);
    expect(validateDownloadUrl('https://example.com/a\r\nb').valid).toBe(false);
  });

  it('redacts sensitive query parameters and credentials from logs', () => {
    const redacted = redactUrlForLogs('https://user:pass@cdn.example.com/v.mp4?token=secret123&quality=1080p&sig=abc');
    expect(redacted).not.toContain('secret123');
    expect(redacted).not.toContain('pass');
    expect(redacted).not.toContain('abc');
    expect(redacted).toContain('quality=1080p');
  });

  it('validates Native Messaging protocol v1 and rejects unknown commands', () => {
    expect(
      NativeMessageRequestSchema.safeParse({
        protocolVersion: 1,
        requestId: 'req-1',
        command: 'ping',
      }).success,
    ).toBe(true);

    expect(
      NativeMessageRequestSchema.safeParse({
        protocolVersion: 1,
        requestId: 'req-2',
        command: 'exec_shell',
      }).success,
    ).toBe(false);
  });

  it('infers source kind from URL pathname only, rejecting CRLF headers and normalizing empty idempotency keys', () => {
    expect(inferSourceKindFromUrl('https://example.com/watch?v=123&thumb=poster.jpg')).toBe('media_website');
    expect(inferSourceKindFromUrl('https://cdn.example.com/stream.m3u8?token=abc#section')).toBe('hls');
    expect(inferSourceKindFromUrl('https://cdn.example.com/clip.mp4#t=10')).toBe('direct_media');

    const badHeader = EnqueueDownloadRequestSchema.safeParse({
      url: 'https://example.com/video.mp4',
      headers: { referer: 'https://evil.com\r\nX-Injected: 1' },
    });
    expect(badHeader.success).toBe(false);

    const emptyIdem = EnqueueDownloadRequestSchema.safeParse({
      url: 'https://example.com/video.mp4',
      idempotencyKey: '   ',
    });
    expect(emptyIdem.success).toBe(true);
    if (emptyIdem.success) {
      expect(emptyIdem.data.idempotencyKey).toBeUndefined();
    }
  });
});
