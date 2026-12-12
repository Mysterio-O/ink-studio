/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from 'vitest';
import {
  clearMedia,
  getRegisteredMedia,
  hasReadyMedia,
  hydratedLazyMediaCount,
  hydrateMediaEntry,
  mediaKindForName,
  proxyReadyCount,
  registerMediaFile,
  registerMediaFiles,
  resolveMediaEl,
  resolveMediaType,
  setMediaExporting,
  setMediaProxyPreference,
  subscribeMediaReady,
  syncMediaWindow,
  withMediaEls,
} from '../mediaElements';
import type { Clip } from '../../types/project';

function clip(id: string, mediaName: string | null = null): Clip {
  return {
    index: 1,
    id,
    isHybridVid: id.startsWith('VID-'),
    archetype: 'SCENE',
    text: 'x',
    motion: 'zoom-in',
    transition: 'cut',
    label: id,
    start: 0,
    end: 5,
    mediaName,
  };
}

afterEach(() => {
  clearMedia();
});

describe('mediaKindForName', () => {
  it('classifies image and video extensions', () => {
    expect(mediaKindForName('IMG-001.jpg')).toBe('image');
    expect(mediaKindForName('IMG-002.JPEG')).toBe('image');
    expect(mediaKindForName('VID-001.mp4')).toBe('video');
    expect(mediaKindForName('clip.webm')).toBe('video');
    expect(mediaKindForName('notes.txt')).toBe('placeholder');
  });
});

describe('registerMediaFile', () => {
  it('registers a placeholder when there is no blob', () => {
    const entry = registerMediaFile({ name: 'IMG-001.jpg' });
    expect(entry.kind).toBe('image');
    expect(entry.el).toBeNull();
    expect(entry.ready).toBe(false);
    expect(getRegisteredMedia('IMG-001.jpg')?.name).toBe('IMG-001.jpg');
  });

  it('creates an image element for an image blob', () => {
    const entry = registerMediaFile({
      name: 'IMG-001.jpg',
      file: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }),
    });
    expect(entry.kind).toBe('image');
    expect(entry.el).toBeInstanceOf(HTMLImageElement);
    expect(resolveMediaEl('IMG-001.jpg')).toBe(entry.el);
    expect(resolveMediaType('IMG-001.jpg')).toBe('image');
    expect(entry.objectUrl).toMatch(/^blob:/);
  });

  it('creates a video element for a video blob', () => {
    const entry = registerMediaFile({
      name: 'VID-001.mp4',
      file: new Blob([new Uint8Array([1])], { type: 'video/mp4' }),
    });
    expect(entry.kind).toBe('video');
    expect(entry.el).toBeInstanceOf(HTMLVideoElement);
    expect(resolveMediaType('VID-001.mp4')).toBe('video');
  });

  it('replaces an existing registration and revokes the old URL', () => {
    const first = registerMediaFile({
      name: 'IMG-001.jpg',
      file: new Blob([new Uint8Array([1])], { type: 'image/jpeg' }),
    });
    const firstUrl = first.objectUrl;
    const second = registerMediaFile({
      name: 'IMG-001.jpg',
      file: new Blob([new Uint8Array([2])], { type: 'image/jpeg' }),
    });
    expect(second).not.toBe(first);
    expect(second.objectUrl).not.toBe(firstUrl);
  });

  it('registerMediaFiles registers a batch', () => {
    registerMediaFiles([
      { name: 'IMG-001.jpg', file: new Blob([new Uint8Array([1])], { type: 'image/jpeg' }) },
      { name: 'VID-001.mp4', file: new Blob([new Uint8Array([1])], { type: 'video/mp4' }) },
    ]);
    expect(resolveMediaType('IMG-001.jpg')).toBe('image');
    expect(resolveMediaType('VID-001.mp4')).toBe('video');
  });
});

describe('withMediaEls', () => {
  it('attaches mediaType/mediaEl by mediaName', () => {
    registerMediaFile({
      name: 'IMG-001.jpg',
      file: new Blob([new Uint8Array([1])], { type: 'image/jpeg' }),
    });
    const out = withMediaEls([clip('IMG-001', 'IMG-001.jpg'), clip('IMG-002')]);
    expect(out[0].mediaType).toBe('image');
    expect(out[0].mediaEl).toBeInstanceOf(HTMLImageElement);
    expect(out[1].mediaType).toBe('placeholder');
    expect(out[1].mediaEl).toBeNull();
  });

  it('falls back to placeholder for unknown names', () => {
    const out = withMediaEls([clip('IMG-001', 'missing.jpg')]);
    expect(out[0].mediaType).toBe('placeholder');
    expect(out[0].mediaEl).toBeNull();
  });
});

describe('clearMedia', () => {
  it('empties the registry', () => {
    registerMediaFile({ name: 'IMG-001.jpg', file: new Blob([new Uint8Array([1])]) });
    expect(hasReadyMedia()).toBe(false);
    clearMedia();
    expect(getRegisteredMedia('IMG-001.jpg')).toBeNull();
    expect(resolveMediaEl('IMG-001.jpg')).toBeNull();
  });
});

describe('setMediaExporting', () => {
  it('suppresses media-ready listeners while offline export seeks videos', () => {
    const entry = registerMediaFile({
      name: 'VID-001.mp4',
      file: new Blob([new Uint8Array([1])], { type: 'video/mp4' }),
    });
    const vid = entry.el as HTMLVideoElement;
    let calls = 0;
    const unsub = subscribeMediaReady(() => {
      calls += 1;
    });

    try {
      setMediaExporting(true);
      vid.onseeked?.(new Event('seeked'));
      expect(calls).toBe(0);

      setMediaExporting(false);
      vid.onseeked?.(new Event('seeked'));
      expect(calls).toBe(1);
    } finally {
      unsub();
      setMediaExporting(false);
    }
  });
});

describe('lazy disk URL registration & LRU windowing', () => {
  it('keeps URL-backed media lazy at registration and evicts oldest entries beyond maxLazyHydrated', () => {
    registerMediaFiles([
      { name: 'IMG-001.jpg', url: 'ink-media://local?path=C%3A%2Fep%2FIMG-001.jpg' },
      { name: 'IMG-002.jpg', url: 'ink-media://local?path=C%3A%2Fep%2FIMG-002.jpg' },
      { name: 'VID-003.mp4', url: 'ink-media://local?path=C%3A%2Fep%2FVID-003.mp4' },
    ]);

    // Not eagerly instantiated at registration time
    expect(hydratedLazyMediaCount()).toBe(0);
    expect(resolveMediaType('VID-003.mp4')).toBe('video');
    expect(resolveMediaEl('IMG-001.jpg')).toBeNull();

    // Hydrate with LRU cap of 2
    expect(hydrateMediaEntry('IMG-001.jpg', 2)).toBeInstanceOf(HTMLImageElement);
    expect(hydrateMediaEntry('IMG-002.jpg', 2)).toBeInstanceOf(HTMLImageElement);
    expect(hydratedLazyMediaCount()).toBe(2);

    // Touch IMG-001 so IMG-002 becomes LRU, then hydrate VID-003
    hydrateMediaEntry('IMG-001.jpg', 2);
    expect(hydrateMediaEntry('VID-003.mp4', 2)).toBeInstanceOf(HTMLVideoElement);
    expect(hydratedLazyMediaCount()).toBe(2);
    expect(resolveMediaEl('IMG-002.jpg')).toBeNull();
    expect(resolveMediaEl('IMG-001.jpg')).not.toBeNull();
    expect(resolveMediaEl('VID-003.mp4')).not.toBeNull();

    // syncMediaWindow hydrates around active timeSec cleanly
    const c1 = { ...clip('IMG-001', 'IMG-001.jpg'), start: 0, end: 5 };
    const c2 = { ...clip('IMG-002', 'IMG-002.jpg'), start: 5, end: 10 };
    const c3 = { ...clip('VID-003', 'VID-003.mp4'), start: 10, end: 15 };
    syncMediaWindow([c1, c2, c3], 6, { lookbehind: 0, lookahead: 1, maxHydrated: 2 });
    expect(resolveMediaEl('IMG-002.jpg')).not.toBeNull();
    expect(resolveMediaEl('VID-003.mp4')).not.toBeNull();
  });

  it('switches cleanly between 720p scrub proxy URLs and full-res original URLs', () => {
    setMediaProxyPreference(true);
    registerMediaFile({
      name: 'VID-001.mp4',
      url: 'ink-media://local?path=C%3A%2Fep%2FVID-001.mp4',
      proxyUrl: 'ink-media://local?path=C%3A%2Fep%2F.inkstudio-proxies%2FVID-001.proxy.mp4',
    });
    expect(proxyReadyCount()).toBe(1);
    const entry = getRegisteredMedia('VID-001.mp4')!;
    expect(entry.sourceUrl).toContain('VID-001.proxy.mp4');

    hydrateMediaEntry('VID-001.mp4');
    expect(entry.el).toBeInstanceOf(HTMLVideoElement);

    // Switching to originals during export releases proxy element and targets original URL
    setMediaProxyPreference(false);
    expect(entry.sourceUrl).toContain('VID-001.mp4');
    expect(entry.sourceUrl).not.toContain('.proxy.mp4');
    expect(entry.el).toBeNull();

    setMediaProxyPreference(true);
    expect(entry.sourceUrl).toContain('VID-001.proxy.mp4');
  });
});
