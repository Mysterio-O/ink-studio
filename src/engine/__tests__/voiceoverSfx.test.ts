import { describe, expect, it, vi } from 'vitest';
import {
  MASTER_SFX_FILES,
  autoLoadSfxFolder,
  clearSfxBuffers,
  makeSfxCue,
  resolveSfxBuffer,
  sfxDbToGain,
  sfxLoadedCount,
  type FetchLike,
} from '../sfxLibrary';
import {
  applyVoiceSnap,
  envelopePeak,
  waveformBars,
} from '../voiceover';
import { extractAudioWaveformEnvelope } from '../audio';

function makeEnvelope() {
  const samples = new Float32Array(4000);
  for (let i = 0; i < 1500; i++) samples[i] = 0.5;
  for (let i = 1500; i < 2500; i++) samples[i] = 0;
  for (let i = 2500; i < 4000; i++) samples[i] = 0.4;
  return extractAudioWaveformEnvelope(samples, 1000, { winSec: 0.02, minPauseWindows: 5 });
}

describe('MASTER_SFX_FILES', () => {
  it('lists the 18 v3.6.1 cues', () => {
    expect(MASTER_SFX_FILES).toHaveLength(18);
    expect(MASTER_SFX_FILES).toContain('whoosh_soft_1.wav');
    expect(MASTER_SFX_FILES).toContain('alert_low.wav');
  });
});

describe('autoLoadSfxFolder', () => {
  it('loads available files and reports misses', async () => {
    const decode = vi.fn(async () => ({ duration: 1 }) as unknown as AudioBuffer);
    const fetchImpl: FetchLike = async (url: string) => {
      const ok = url.endsWith('whoosh_soft_1.wav') || url.endsWith('alert_low.wav');
      return {
        ok,
        arrayBuffer: async () => new ArrayBuffer(8),
      };
    };
    const results = await autoLoadSfxFolder('./sfx/', ['whoosh_soft_1.wav', 'alert_low.wav', 'missing.wav'], {
      fetchImpl,
      decode,
    });
    expect(results.filter((r) => r.ok)).toHaveLength(2);
    expect(results.find((r) => r.file === 'missing.wav')?.ok).toBe(false);
    expect(decode).toHaveBeenCalledTimes(2);
    // Decoded buffers must be retained in the shared SFX registry for live + offline playback
    expect(sfxLoadedCount()).toBeGreaterThanOrEqual(2);
    expect(resolveSfxBuffer('whoosh_soft_1.wav')).not.toBeNull();
    expect(resolveSfxBuffer('whoosh_soft_1.mp3')).not.toBeNull();
    clearSfxBuffers();
  });

  it('captures decode errors without throwing', async () => {
    const results = await autoLoadSfxFolder('./sfx/', ['bad.wav'], {
      fetchImpl: async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(4) }),
      decode: async () => {
        throw new Error('decode boom');
      },
    });
    expect(results[0].ok).toBe(false);
    expect(results[0].error).toMatch(/decode boom/);
  });
});

describe('sfxDbToGain / makeSfxCue', () => {
  it('converts dB and builds cues', () => {
    expect(sfxDbToGain(0, 1)).toBeCloseTo(1);
    expect(sfxDbToGain(-20, 1)).toBeCloseTo(0.1);
    const cue = makeSfxCue('SFX-009', 'boom.wav', 1.234, { volumeDb: -6, reason: 'hit' });
    expect(cue.time).toBe(1.23);
    expect(cue.volumeDb).toBe(-6);
    expect(cue.enabled).toBe(true);
  });
});

describe('applyVoiceSnap + waveform helpers', () => {
  it('snaps clips with envelope and rebuilds captions', () => {
    const env = makeEnvelope();
    const clips = [
      {
        index: 1,
        id: 'IMG-001',
        isHybridVid: false,
        archetype: 'SCENE',
        text: 'hello world',
        motion: 'zoom-in' as const,
        transition: 'dissolve' as const,
        label: 'A',
        start: 0,
        end: 2,
      },
      {
        index: 2,
        id: 'IMG-002',
        isHybridVid: false,
        archetype: 'SCENE',
        text: 'second beat here',
        motion: 'zoom-in' as const,
        transition: 'cut' as const,
        label: 'B',
        start: 2,
        end: 4,
      },
    ];
    const result = applyVoiceSnap(clips, env);
    expect(result.mode).toBe('voice-energy');
    expect(result.clips).toHaveLength(2);
    expect(result.clips[0].end).toBeGreaterThan(0);
    expect(result.totalDuration).toBeGreaterThan(3);
    expect(result.clips[0].captionChunks?.length ?? 0).toBeGreaterThan(0);
  });

  it('falls back to syllable weighting without envelope', () => {
    const clips = [
      {
        index: 1,
        id: 'IMG-001',
        isHybridVid: false,
        archetype: 'SCENE',
        text: 'one',
        motion: 'zoom-in' as const,
        transition: 'cut' as const,
        label: 'A',
        start: 0,
        end: 5,
      },
      {
        index: 2,
        id: 'IMG-002',
        isHybridVid: false,
        archetype: 'SCENE',
        text: 'two three four',
        motion: 'zoom-in' as const,
        transition: 'cut' as const,
        label: 'B',
        start: 5,
        end: 10,
      },
    ];
    const result = applyVoiceSnap(clips, null);
    expect(result.mode).toBe('syllable-weight');
  });

  it('waveformBars and envelopePeak summarize RMS', () => {
    const env = makeEnvelope();
    const peak = envelopePeak(env);
    expect(peak).toBeGreaterThan(0);
    const bars = waveformBars(env, 16);
    expect(bars).toHaveLength(16);
    expect(Math.max(...bars)).toBeLessThanOrEqual(1);
    expect(Math.min(...bars)).toBeGreaterThanOrEqual(0);
  });
});
