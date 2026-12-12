import { describe, expect, it } from 'vitest';
import {
  buildPhraseChunksForClip,
  computeClipSyllables,
  countWordSyllables,
  extractAudioWaveformEnvelope,
  extractCanonicalMediaId,
  getCumVoicedAtSec,
  parseSrtEntries,
  rebuildAllCaptions,
  searchSecForCumVoiced,
  snapCutsToAudioWaveform,
  syncClipsByWordWeight,
  syncClipsFromSrt,
} from '../audio';
import type { Clip } from '../../types/project';

function clip(partial: Partial<Clip> & { start: number; end: number; text?: string }): Clip {
  return {
    index: 1,
    id: 'IMG-001',
    isHybridVid: false,
    archetype: 'SCENE',
    text: partial.text ?? '',
    motion: 'zoom-in',
    transition: 'cut',
    label: '',
    ...partial,
  };
}

describe('countWordSyllables', () => {
  it('counts simple words', () => {
    expect(countWordSyllables('cat')).toBe(1);
    expect(countWordSyllables('water')).toBe(2);
    expect(countWordSyllables('banana')).toBe(3);
    expect(countWordSyllables('')).toBe(1);
  });

  it('handles numbers and digit years', () => {
    expect(countWordSyllables('2015')).toBe(4);
    expect(countWordSyllables('1000')).toBe(3);
    expect(countWordSyllables('42')).toBe(2);
  });
});

describe('computeClipSyllables', () => {
  it('sums word syllables with a floor of 2', () => {
    expect(computeClipSyllables('')).toBe(2);
    expect(computeClipSyllables('cat')).toBe(2); // floor
    expect(computeClipSyllables('water banana')).toBe(5);
  });
});

describe('waveform envelope', () => {
  it('extracts RMS, cumVoiced, and breath pauses', () => {
    // 2 seconds at 1000 Hz → 100 windows of 20ms
    // speech (0–0.4s) | silence (0.4–1.2s) | speech (1.2–2.0s)
    const sampleRate = 1000;
    const samples = new Float32Array(2000);
    for (let i = 0; i < 400; i++) samples[i] = Math.sin(i * 0.2) * 0.5;
    for (let i = 400; i < 1200; i++) samples[i] = 0;
    for (let i = 1200; i < 2000; i++) samples[i] = Math.sin(i * 0.2) * 0.5;

    const env = extractAudioWaveformEnvelope(samples, sampleRate, { winSec: 0.02, minPauseWindows: 3 });
    expect(env.rms.length).toBe(100);
    expect(env.cumVoiced.length).toBe(100);
    expect(env.silenceThreshold).toBeGreaterThan(0);
    // middle silence → at least one breath pause
    expect(env.breathPauses.length).toBeGreaterThanOrEqual(1);
    expect(env.breathPauses[0].startSec).toBeGreaterThanOrEqual(0.3);
    expect(env.breathPauses[0].endSec).toBeLessThanOrEqual(1.3);
    expect(env.cumVoiced[99]).toBeGreaterThan(env.cumVoiced[49]);
  });

  it('maps cumVoiced ↔ time', () => {
    const cum = new Float32Array([0, 1, 2, 3, 4, 5]);
    expect(getCumVoicedAtSec(cum, 0.02, 0.05)).toBe(2);
    expect(searchSecForCumVoiced(cum, 0.02, 3)).toBeCloseTo(0.06);
    expect(getCumVoicedAtSec(null, 0.02, 1.5)).toBe(1.5);
    expect(searchSecForCumVoiced(null, 0.02, 1)).toBe(0);
  });
});

describe('caption chunks', () => {
  it('splits text into word groups and linear timings', () => {
    const chunks = buildPhraseChunksForClip(
      clip({ text: 'one two three four five six seven', start: 0, end: 10 }),
      { wordsPerChunk: 3, trailingSilenceSec: 0 },
    );
    expect(chunks).toHaveLength(3);
    expect(chunks[0].words.map((w) => w.word)).toEqual(['one', 'two', 'three']);
    expect(chunks[0].start).toBeGreaterThanOrEqual(0);
    expect(chunks[2].end).toBeLessThanOrEqual(10.01);
    // monotonically increasing word starts
    for (let i = 1; i < chunks[0].words.length; i++) {
      expect(chunks[0].words[i].start).toBeGreaterThanOrEqual(chunks[0].words[i - 1].start);
    }
  });

  it('uses voice-energy mapping when cumVoiced is provided', () => {
    const cum = new Float32Array(200);
    for (let i = 0; i < 200; i++) cum[i] = i * 0.5;
    const chunks = buildPhraseChunksForClip(clip({ text: 'hello world again', start: 1, end: 3 }), {
      wordsPerChunk: 6,
      cumVoiced: cum,
      winSec: 0.02,
    });
    expect(chunks).toHaveLength(1);
    expect(chunks[0].words).toHaveLength(3);
    expect(chunks[0].words[0].end).toBeGreaterThanOrEqual(chunks[0].words[0].start);
  });

  it('rebuildAllCaptions attaches chunks to every clip', () => {
    const out = rebuildAllCaptions([
      clip({ text: 'alpha beta', start: 0, end: 2 }),
      clip({ text: 'gamma', start: 2, end: 4, index: 2, id: 'IMG-002' }),
    ]);
    expect(out).toHaveLength(2);
    expect(out[0].captionChunks.length).toBeGreaterThan(0);
    expect(out[1].captionChunks.length).toBeGreaterThan(0);
  });
});

describe('syncClipsByWordWeight', () => {
  it('distributes duration by syllable weight', () => {
    const out = syncClipsByWordWeight(
      [
        clip({ text: 'one', start: 0, end: 1 }),
        clip({ text: 'one two three four five six', start: 1, end: 2, index: 2, id: 'IMG-002' }),
      ],
      10,
      { trailingSilenceSec: 0 },
    );
    expect(out[0].start).toBe(0);
    expect(out[out.length - 1].end).toBe(10);
    // heavier second clip gets more time
    expect(out[1].end - out[1].start).toBeGreaterThan(out[0].end - out[0].start);
  });
});

describe('snapCutsToAudioWaveform', () => {
  it('falls back to syllable weighting without an envelope', () => {
    const result = snapCutsToAudioWaveform(
      [clip({ text: 'a', start: 0, end: 5 }), clip({ text: 'b c d e f', start: 5, end: 10, index: 2, id: 'IMG-002' })],
      null,
    );
    expect(result.mode).toBe('syllable-weight');
    expect(result.clips).toHaveLength(2);
    expect(result.clips[1].end).toBe(result.totalDuration);
  });

  it('uses voice-energy + breath pauses when available', () => {
    // 4 seconds at winSec 0.02 → 200 windows; speech then silence then speech
    const samples = new Float32Array(4 * 1000);
    for (let i = 0; i < 1000; i++) samples[i] = 0.5;
    for (let i = 1000; i < 2500; i++) samples[i] = 0; // long pause
    for (let i = 2500; i < 4000; i++) samples[i] = 0.5;
    const env = extractAudioWaveformEnvelope(samples, 1000, { winSec: 0.02, minPauseWindows: 5 });

    const result = snapCutsToAudioWaveform(
      [
        clip({ text: 'hello world', start: 0, end: 2 }),
        clip({ text: 'more words here now', start: 2, end: 4, index: 2, id: 'IMG-002' }),
      ],
      env,
    );
    expect(result.mode).toBe('voice-energy');
    expect(result.clips).toHaveLength(2);
    expect(result.clips[0].end).toBeGreaterThan(result.clips[0].start);
    expect(result.clips[1].end).toBeGreaterThan(result.clips[1].start);
    // cut should land inside/near the breath pause around 1.0–2.5s
    expect(result.clips[0].end).toBeGreaterThan(0.5);
    expect(result.clips[0].end).toBeLessThan(3.5);
    // captions rebuilt
    expect(result.clips[0].captionChunks.length).toBeGreaterThan(0);
  });
});

describe('SRT import', () => {
  const srt = `1
00:00:01,000 --> 00:00:03,000
Hello world

2
00:00:03,000 --> 00:00:05,000
Second line
`;

  it('parses SRT entries', () => {
    const entries = parseSrtEntries(srt);
    expect(entries).toHaveLength(2);
    expect(entries[0]).toEqual({ start: 1, end: 3, text: 'Hello world' });
    expect(entries[1].text).toBe('Second line');
  });

  it('syncs 1:1 when entry count matches clip count', () => {
    const out = syncClipsFromSrt(
      [clip({ text: 'Hello world', start: 0, end: 1 }), clip({ text: 'Second line', start: 1, end: 2, index: 2, id: 'IMG-002' })],
      srt,
      5,
    );
    expect(out[0].start).toBe(1);
    expect(out[0].end).toBe(3);
    expect(out[1].start).toBe(3);
    expect(out[1].end).toBe(5);
  });

  it('word-weights when entry count differs', () => {
    // >10 timed words required to take the word-weight path (matches v3.6.1)
    const longSrt = `1
00:00:00,000 --> 00:00:04,000
alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu
`;
    const out = syncClipsFromSrt(
      [
        clip({ text: 'one', start: 0, end: 1 }),
        clip({ text: 'two three', start: 1, end: 2, index: 2, id: 'IMG-002' }),
        clip({ text: 'four', start: 2, end: 3, index: 3, id: 'IMG-003' }),
      ],
      longSrt,
      10,
    );
    expect(out).toHaveLength(3);
    expect(out[2].end).toBe(10);
    expect(out[0].captionChunks.length).toBeGreaterThan(0);
  });
});

describe('extractCanonicalMediaId', () => {
  it('parses IMG/VID ids from filenames', () => {
    expect(extractCanonicalMediaId('IMG-001.jpg')).toBe('IMG-001');
    expect(extractCanonicalMediaId('vid_14.mp4')).toBe('VID-014');
    expect(extractCanonicalMediaId('merged/IMG-096_final.png')).toBe('IMG-096');
    expect(extractCanonicalMediaId('random.png')).toBeNull();
    expect(extractCanonicalMediaId(null)).toBeNull();
  });
});
