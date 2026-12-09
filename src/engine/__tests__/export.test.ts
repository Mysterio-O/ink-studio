import { describe, expect, it } from 'vitest';
import {
  avcCodecCandidates,
  buildAvcConfig,
  exportBitrate,
  exportFilename,
  selectSupportedAvcConfig,
  sfxDbToLinear,
  type AvcConfig,
} from '../export';

describe('export bitrate and codec candidates', () => {
  it('matches v3.6.1 bitrate ladder', () => {
    expect(exportBitrate('1080', 30)).toBe(12_000_000);
    expect(exportBitrate('1080', 60)).toBe(16_000_000);
    expect(exportBitrate('720', 30)).toBe(6_000_000);
    expect(exportBitrate('720', 60)).toBe(8_500_000);
  });

  it('prefers High profile for 30fps and 60fps variants', () => {
    const c30 = avcCodecCandidates(30);
    const c60 = avcCodecCandidates(60);
    expect(c30[0]).toBe('avc1.640028');
    expect(c60[0]).toBe('avc1.64002a');
    expect(c30.length).toBeGreaterThan(3);
  });

  it('builds an AVC config with avc format for WebCodecs', () => {
    const cfg = buildAvcConfig(1920, 1080, 30, 12_000_000, 'avc1.640028');
    expect(cfg).toEqual({
      codec: 'avc1.640028',
      width: 1920,
      height: 1080,
      bitrate: 12_000_000,
      framerate: 30,
      avc: { format: 'avc' },
      hardwareAcceleration: 'prefer-hardware',
    });
  });
});

describe('selectSupportedAvcConfig', () => {
  it('returns the first supported candidate', async () => {
    const seen: string[] = [];
    const cfg = await selectSupportedAvcConfig(1280, 720, 30, 6_000_000, async (c: AvcConfig) => {
      seen.push(c.codec);
      return { supported: c.codec === 'avc1.64002a', config: c };
    });
    expect(cfg?.codec).toBe('avc1.64002a');
    expect(seen[0]).toBe('avc1.640028');
  });

  it('returns null when nothing is supported', async () => {
    const cfg = await selectSupportedAvcConfig(1280, 720, 30, 6_000_000, async () => ({
      supported: false,
    }));
    expect(cfg).toBeNull();
  });

  it('skips candidates that throw', async () => {
    const cfg = await selectSupportedAvcConfig(1280, 720, 30, 6_000_000, async (c) => {
      if (c.codec === 'avc1.640028') throw new Error('boom');
      return { supported: c.codec === 'avc1.4d0028', config: c };
    });
    expect(cfg?.codec).toBe('avc1.4d0028');
  });
});

describe('sfxDbToLinear', () => {
  it('converts dB to linear gain with master scale', () => {
    expect(sfxDbToLinear(0, 1)).toBeCloseTo(1);
    expect(sfxDbToLinear(-20, 1)).toBeCloseTo(0.1);
    expect(sfxDbToLinear(-18, 1.4)).toBeCloseTo(Math.pow(10, -18 / 20) * 1.4);
  });

  it('clamps to 2.0 and handles invalid dB', () => {
    expect(sfxDbToLinear(20, 1)).toBe(2.0);
    expect(sfxDbToLinear(Number.NaN, 1)).toBeCloseTo(Math.pow(10, -18 / 20));
  });
});

describe('exportFilename', () => {
  it('tags 16:9 and 9:16 outputs', () => {
    expect(exportFilename('16:9', '1080', 30)).toBe('ink_explainer_16x9_1080p_30fps_cfr.mp4');
    expect(exportFilename('9:16', '720', 60)).toBe('ink_explainer_9x16_shorts_720p_60fps_cfr.mp4');
  });
});
