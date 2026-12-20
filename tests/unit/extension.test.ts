import { describe, expect, it } from 'vitest';
import { canonicalizeFacebookUrl } from '@novafetch/download-core';
import {
  classifyMediaUrl,
  deduplicateResources,
  detectKnownVideoPage,
  extractFilenameFromUrl,
  isSiteExcluded,
  isYouTubeHost,
  normalizeVideoPageUrl,
  sanitizePageTitleFilename,
} from '../../apps/browser-extension/src/shared/media-detector.js';

describe('Chrome Extension Media Detector & Policy Guards', () => {
  it('detects direct video, audio, HLS/DASH streams, CDN media, and downloadable archives', () => {
    expect(classifyMediaUrl('https://cdn.example.com/movie.mp4')).toEqual({ eligible: true, kind: 'video' });
    expect(classifyMediaUrl('https://cdn.example.com/song.flac')).toEqual({ eligible: true, kind: 'audio' });
    expect(classifyMediaUrl('https://cdn.example.com/master.m3u8')).toEqual({ eligible: true, kind: 'stream' });
    expect(classifyMediaUrl('https://cdn.example.com/manifest.mpd')).toEqual({ eligible: true, kind: 'stream' });
    expect(classifyMediaUrl('https://cdn.example.com/app.zip')).toEqual({ eligible: true, kind: 'file' });
    // Extensionless CDN <video> stream & Content-Disposition video
    expect(
      classifyMediaUrl('https://videocdn.example.net/stream/6457911?token=abc', 'application/octet-stream', false, {
        defaultKind: 'video',
      }),
    ).toEqual({ eligible: true, kind: 'video' });
    expect(
      classifyMediaUrl('https://cdn.example.net/download?id=42', 'application/octet-stream', false, {
        contentDisposition: 'attachment; filename="clip.mp4"',
      }),
    ).toEqual({ eligible: true, kind: 'video' });
  });

  it('detects YouTube, TED, TikTok, SoundCloud & streaming pages while rejecting non-video landing pages', () => {
    const clean = normalizeVideoPageUrl('https://www.youtube.com/watch?v=3kfkGpk_IG8&list=RD3kfkGpk_IG8&start_radio=1');
    expect(clean).toBe('https://www.youtube.com/watch?v=3kfkGpk_IG8');

    const yt = detectKnownVideoPage(
      'https://www.youtube.com/watch?v=3kfkGpk_IG8&list=RD3kfkGpk_IG8&start_radio=1',
      'CeyMusic Awarjana Ep 08 - YouTube',
      false,
    );
    expect(yt).not.toBeNull();
    expect(yt?.url).toBe('https://www.youtube.com/watch?v=3kfkGpk_IG8');
    expect(yt?.filename).toBe('CeyMusic Awarjana Ep 08.mp4');
    expect(yt?.kind).toBe('video');

    // TED Talk page & SoundCloud track with clean titles
    const ted = detectKnownVideoPage(
      'https://www.ted.com/talks/sir_ken_robinson_do_schools_kill_creativity',
      'Sir Ken Robinson: Do schools kill creativity? | TED Talk',
      false,
    );
    expect(ted?.kind).toBe('video');
    expect(ted?.filename).toBe('Sir Ken Robinson Do schools kill creativity.mp4');

    const sc = detectKnownVideoPage(
      'https://soundcloud.com/forss/flickermood',
      'Stream Flickermood by Forss | Listen online for free on SoundCloud',
      false,
    );
    expect(sc?.kind).toBe('audio');
    expect(sc?.filename).toBe('Flickermood by Forss.m4a');

    // Reject bare Facebook Watch homepage, /reel/create/, & SoundCloud reserved pages
    expect(detectKnownVideoPage('https://www.facebook.com/watch/', 'Facebook video | Facebook', false)).toBeNull();
    expect(detectKnownVideoPage('https://web.facebook.com/watch/shows/', 'Shows | Facebook', false)).toBeNull();
    expect(detectKnownVideoPage('https://web.facebook.com/reel/create/', 'Create Reel | Facebook', false)).toBeNull();
    expect(detectKnownVideoPage('https://web.facebook.com/reels/create/', 'Create Reel | Facebook', false)).toBeNull();
    expect(detectKnownVideoPage('https://web.facebook.com/', '(20+) Facebook', false)).toBeNull();
    expect(detectKnownVideoPage('https://www.facebook.com/watch/?v=123456', 'Cool Clip', false)?.url).toBe('https://www.facebook.com/watch/?v=123456');
    expect(detectKnownVideoPage('https://web.facebook.com/reel/9876543210/?s=single_unit&__cft__[0]=abc', '(20+) Cool Reel | Facebook', false)?.url).toBe('https://www.facebook.com/reel/9876543210/');
    expect(detectKnownVideoPage('https://web.facebook.com/reels/9876543210/?s=tab', '(20+) Viral Reel | Facebook', false)?.url).toBe('https://www.facebook.com/reel/9876543210/');
    expect(detectKnownVideoPage('https://web.facebook.com/somepage/reel/9876543210/', 'Page Reel', false)?.url).toBe('https://www.facebook.com/reel/9876543210/');
    expect(detectKnownVideoPage('https://web.facebook.com/watch/9876543210/', 'Watch Video', false)?.url).toBe('https://www.facebook.com/watch/?v=9876543210');
    expect(detectKnownVideoPage('https://web.facebook.com/videos/9876543210/', 'Root Video', false)?.url).toBe('https://www.facebook.com/watch/?v=9876543210');
    expect(detectKnownVideoPage('https://web.facebook.com/video.php?v=11223344', '(5+) Video | Facebook', false)?.url).toBe('https://www.facebook.com/watch/?v=11223344');
    expect(detectKnownVideoPage('https://mbasic.facebook.com/somepage/videos/99887766/', 'Page Video', false)?.kind).toBe('video');
    expect(canonicalizeFacebookUrl('https://web.facebook.com/reels/123456789012345/?s=tab')).toBe('https://www.facebook.com/reel/123456789012345/');
    expect(canonicalizeFacebookUrl('https://web.facebook.com/watch/123456789012345/')).toBe('https://www.facebook.com/watch/?v=123456789012345');
    expect(canonicalizeFacebookUrl('https://web.facebook.com/someuser/reels/123456789012345/')).toBe('https://www.facebook.com/reel/123456789012345/');
    expect(canonicalizeFacebookUrl('https://web.facebook.com/videos/123456789012345/')).toBe('https://www.facebook.com/watch/?v=123456789012345');
    expect(detectKnownVideoPage('https://www.instagram.com/creatorname/reel/C8AbCdEf123/', 'Reel', false)?.kind).toBe('video');
    expect(detectKnownVideoPage('https://old.reddit.com/r/videos/comments/abc123/cool_clip/', 'Cool Clip', false)?.kind).toBe('video');
    expect(detectKnownVideoPage('https://sh.reddit.com/r/videos/s/xyz9876', 'Shared Clip', false)?.kind).toBe('video');
    expect(detectKnownVideoPage('https://www.youtube-nocookie.com/embed/jNQXAC9IVRw', 'Zoo', false)?.kind).toBe('video');
    expect(detectKnownVideoPage('https://vm.tiktok.com/ZM8AbCdEf/', 'TikTok Clip', false)?.kind).toBe('video');
    expect(detectKnownVideoPage('https://mobile.x.com/user/status/1234567890', 'X Video', false)?.kind).toBe('video');
    expect(detectKnownVideoPage('https://dai.ly/x8abcde', 'Dailymotion Clip', false)?.kind).toBe('video');
    expect(detectKnownVideoPage('https://soundcloud.com/discover/sets', 'Discover', false)).toBeNull();
    expect(detectKnownVideoPage('https://soundcloud.com/forss/tracks', 'Forss Tracks', false)).toBeNull();

    // Still excluded when storeCompliant = true (Chrome Web Store ZIP build)
    expect(detectKnownVideoPage('https://www.youtube.com/watch?v=3kfkGpk_IG8', 'Test', true)).toBeNull();
    expect(detectKnownVideoPage('https://www.youtube-nocookie.com/embed/jNQXAC9IVRw', 'Test', true)).toBeNull();
  });

  it('rejects Facebook/Instagram DASH byte-range chunks, cmfv/cmfa segments, and image/html false positives', () => {
    expect(classifyMediaUrl('https://video.fbcdn.net/v/t42/clip.mp4?bytestart=0&byteend=65535', 'video/mp4', false).eligible).toBe(false);
    expect(classifyMediaUrl('https://cdn.example.com/stream/video.cmfv', 'video/mp4', false).eligible).toBe(false);
    expect(classifyMediaUrl('https://cdn.example.com/logo.png', undefined, false, { defaultKind: 'video' }).eligible).toBe(false);
    expect(classifyMediaUrl('https://cdn.example.com/embed.html', undefined, false, { defaultKind: 'video' }).eligible).toBe(false);
    expect(sanitizePageTitleFilename('(20+) Cool Facebook Video | Facebook', 'mp4')).toBe('Cool Facebook Video.mp4');
  });

  it('rejects blob URLs, segments, UI sound effects, DoubleClick ad videos, and login background loops', () => {
    expect(classifyMediaUrl('blob:https://example.com/1234-5678').eligible).toBe(false);
    expect(classifyMediaUrl('data:video/mp4;base64,AAAA').eligible).toBe(false);
    expect(classifyMediaUrl('https://cdn.example.com/hls/seg_001.ts').eligible).toBe(false);
    expect(classifyMediaUrl('https://cdn.example.com/dash/chunk-stream0-00001.m4s').eligible).toBe(false);
    expect(classifyMediaUrl('https://vod-adaptive-ak.vimeocdn.com/avf/segment.mp4?sid=1').eligible).toBe(false);
    expect(
      classifyMediaUrl('https://commons.wikimedia.org/w/index.php?title=Special:UserLogin&returnto=File%3ATrailer.ogv', undefined, false)
        .eligible,
    ).toBe(false);
    expect(classifyMediaUrl('https://commons.wikimedia.org/wiki/File:Trailer.ogv', undefined, false).eligible).toBe(false);
    expect(classifyMediaUrl('https://www.youtube.com/s/search/audio/failure.mp3', 'audio/mpeg', false).eligible).toBe(false);
    expect(classifyMediaUrl('https://media.magnific.com/search/recording.mp3', 'audio/mpeg', false).eligible).toBe(false);
    expect(
      classifyMediaUrl('https://redirector.gvt1.com/videoplayback/id/abc/source/dclk_video_ads/file.mp4', 'video/mp4', false).eligible,
    ).toBe(false);
    expect(
      classifyMediaUrl('https://sf16-website-login.neutral.ttwstatic.com/obj/tiktok_web_login_static/playback1.mp4', 'video/mp4', false)
        .eligible,
    ).toBe(false);
    expect(classifyMediaUrl('https://hls.ted.com/project_masters/1253/index-f9-v1.m3u8', undefined, false).eligible).toBe(false);
    expect(classifyMediaUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ', undefined, true).eligible).toBe(false);
    expect(isYouTubeHost('youtu.be')).toBe(true);
  });

  it('replaces generic CDN filenames with clean page titles and strips URL-encoded folder prefixes', () => {
    expect(
      extractFilenameFromUrl(
        'https://videocdn.cdnpk.net/videos/abc/previews/clear/large.mp4?token=123',
        'Grungy dynamic textured graphics animation design | Free Stock Video Footage',
        'mp4',
      ),
    ).toBe('Grungy dynamic textured graphics animation design.mp4');

    expect(
      extractFilenameFromUrl(
        'https://archive.org/serve/BigBuckBunny_124/Content%2Fbig_buck_bunny_720p_surround.mp4',
        'Big Buck Bunny',
        'mp4',
      ),
    ).toBe('big_buck_bunny_720p_surround.mp4');

    expect(sanitizePageTitleFilename('Dailymotion demo video - video Dailymotion', 'mp4')).toBe('Dailymotion demo video.mp4');
  });

  it('matches site exclusions, deduplicates identical URLs, and suppresses duplicate YouTube embed entries', () => {
    expect(isSiteExcluded('sub.example.org', ['example.org'])).toBe(true);
    expect(isSiteExcluded('other.org', ['example.org'])).toBe(false);

    const deduped = deduplicateResources([
      { id: '1', url: 'https://cdn.example.com/a.mp4', filename: 'a.mp4', kind: 'video', source: 'dom', detectedAt: 100 },
      { id: '2', url: 'https://cdn.example.com/a.mp4', filename: 'a.mp4', kind: 'video', sizeBytes: 123456, source: 'network', detectedAt: 200 },
      { id: '3', url: 'https://www.youtube.com/watch?v=jNQXAC9IVRw', filename: 'Me at the zoo.mp4', kind: 'video', source: 'page', detectedAt: 300 },
      { id: '4', url: 'https://www.youtube.com/embed/jNQXAC9IVRw', filename: 'Me at the zoo.mp4', kind: 'video', source: 'dom', detectedAt: 301 },
    ]);
    expect(deduped).toHaveLength(2);
    expect(deduped.some((r) => r.url.includes('/embed/'))).toBe(false);
    expect(deduped.find((r) => r.url.includes('a.mp4'))?.sizeBytes).toBe(123456);
  });
});
