import { describe, expect, it } from 'vitest';
import {
  classifyMediaUrl,
  deduplicateResources,
  isSiteExcluded,
  isYouTubeHost,
} from '../../apps/browser-extension/src/shared/media-detector.js';

describe('Chrome Extension Media Detector & Policy Guards', () => {
  it('detects direct video, audio, HLS/DASH streams, and downloadable archives', () => {
    expect(classifyMediaUrl('https://cdn.example.com/movie.mp4')).toEqual({ eligible: true, kind: 'video' });
    expect(classifyMediaUrl('https://cdn.example.com/song.flac')).toEqual({ eligible: true, kind: 'audio' });
    expect(classifyMediaUrl('https://cdn.example.com/master.m3u8')).toEqual({ eligible: true, kind: 'stream' });
    expect(classifyMediaUrl('https://cdn.example.com/manifest.mpd')).toEqual({ eligible: true, kind: 'stream' });
    expect(classifyMediaUrl('https://cdn.example.com/app.zip')).toEqual({ eligible: true, kind: 'file' });
  });

  it('rejects blob URLs, data URLs, streaming segments, and YouTube in CWS-compliant mode', () => {
    expect(classifyMediaUrl('blob:https://example.com/1234-5678').eligible).toBe(false);
    expect(classifyMediaUrl('data:video/mp4;base64,AAAA').eligible).toBe(false);
    expect(classifyMediaUrl('https://cdn.example.com/hls/seg_001.ts').eligible).toBe(false);
    expect(classifyMediaUrl('https://cdn.example.com/dash/chunk-stream0-00001.m4s').eligible).toBe(false);
    expect(classifyMediaUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ', undefined, true).eligible).toBe(false);
    expect(isYouTubeHost('youtu.be')).toBe(true);
  });

  it('matches site exclusions and deduplicates identical URLs while retaining size metadata', () => {
    expect(isSiteExcluded('sub.example.org', ['example.org'])).toBe(true);
    expect(isSiteExcluded('other.org', ['example.org'])).toBe(false);

    const deduped = deduplicateResources([
      { id: '1', url: 'https://cdn.example.com/a.mp4', filename: 'a.mp4', kind: 'video', source: 'dom', detectedAt: 100 },
      { id: '2', url: 'https://cdn.example.com/a.mp4', filename: 'a.mp4', kind: 'video', sizeBytes: 123456, source: 'network', detectedAt: 200 },
    ]);
    expect(deduped).toHaveLength(1);
    expect(deduped[0]?.sizeBytes).toBe(123456);
  });
});
