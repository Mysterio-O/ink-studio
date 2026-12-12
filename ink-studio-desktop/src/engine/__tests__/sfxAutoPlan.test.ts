import { describe, expect, it } from 'vitest';
import type { Clip, Overlay, SfxCue } from '../../types/project';
import { autoPlanSfxCues } from '../sfxAutoPlan';
import { makeSfxCue } from '../sfxLibrary';

function makeClip(overrides: Partial<Clip> & { id: string; start: number; end: number }): Clip {
  return {
    index: 0,
    isHybridVid: false,
    archetype: 'ILLUSTRATION',
    text: '',
    motion: 'zoom-in',
    transition: 'cut',
    label: overrides.id,
    ...overrides,
  };
}

function makeOverlay(
  overrides: Partial<Overlay> & { id: string; type: Overlay['type']; start: number },
): Overlay {
  return {
    title: 'Overlay',
    subtitle: '',
    badge: '',
    position: 'top-left',
    accent: 'gold',
    theme: 'dark',
    clipId: 'IMG-001',
    duration: 2.5,
    offsetSec: 0,
    enabled: true,
    ...overrides,
  };
}

describe('autoPlanSfxCues', () => {
  it('places overlay, transition/archetype, and keyword cues with spacing deduplication', () => {
    const clips: Clip[] = [
      makeClip({ id: 'IMG-001', index: 0, start: 0, end: 4, transition: 'whip', text: 'Intro' }),
      makeClip({
        id: 'HOST-002',
        index: 1,
        start: 4,
        end: 8,
        archetype: 'HOST',
        text: 'Welcome back.',
      }),
      makeClip({
        id: 'IMG-003',
        index: 2,
        start: 8,
        end: 14,
        transition: 'whip',
        text: 'It cost a million dollars back then.',
        captionChunks: [
          {
            start: 10.2,
            end: 11.4,
            words: [
              { word: 'million', start: 10.4, end: 10.8 },
              { word: 'dollars', start: 10.9, end: 11.3 },
            ],
          },
        ],
      }),
    ];

    const overlays: Overlay[] = [
      makeOverlay({ id: 'OV-1', type: 'chapter', start: 1.5, clipId: 'IMG-001' }),
      // Disabled overlay should be ignored
      makeOverlay({ id: 'OV-2', type: 'callout', start: 6.0, enabled: false }),
    ];

    const res = autoPlanSfxCues(clips, overlays, [], { minSpacingSec: 2.0 });

    expect(res.addedCount).toBe(4);
    expect(res.cues.map((c) => c.file)).toEqual([
      'whoosh_heavy.wav', // OV-1 chapter @ 1.5s (clip 0 start=0 skipped)
      'whoosh_soft_1.wav', // HOST-002 @ 4.0s
      'whoosh_heavy.wav', // IMG-003 whip @ 8.0s
      'cash_cha_ching.wav', // word 'million' @ 10.4s
    ]);
    expect(res.cues[3].time).toBeCloseTo(10.4, 2);
  });

  it('prevents overcrowding within minSpacingSec and protects subscribe/bell/endscreen windows', () => {
    const clips: Clip[] = [
      makeClip({
        id: 'IMG-001',
        index: 0,
        start: 0,
        end: 10,
        text: 'The sudden explosion shocked everyone.',
      }),
      makeClip({
        id: 'IMG-002',
        index: 1,
        start: 5.0,
        end: 10.0,
        archetype: 'COMMUNITY_DEBATE_CARD',
      }),
    ];
    const overlays: Overlay[] = [
      // Collides within +-1.0s of bell cue at 5.2s
      makeOverlay({ id: 'OV-NEAR', type: 'callout', start: 5.4, clipId: 'IMG-002' }),
      makeOverlay({ id: 'OV-SAFE', type: 'stat', start: 8.5, clipId: 'IMG-002' }),
    ];
    const existing: SfxCue[] = [
      makeSfxCue('UI-BELL', 'subscribe_bell.wav', 5.2),
      makeSfxCue('OLD-1', 'whoosh_soft_2.wav', 8.0),
    ];

    const keepRes = autoPlanSfxCues(clips, overlays, existing, { minSpacingSec: 2.2 });
    // OV-NEAR at 5.4 collides with UI-BELL (5.2, <1s); OV-SAFE at 8.5 collides with OLD-1 (8.0, <2.2s)
    // Keyword boom_impact falls at min(0.6, 10*0.35)=0.6s -> allowed!
    expect(keepRes.cues.some((c) => c.id === 'UI-BELL')).toBe(true);
    expect(keepRes.cues.some((c) => c.id === 'OLD-1')).toBe(true);
    expect(keepRes.cues.some((c) => c.file === 'boom_impact.wav')).toBe(true);
    expect(keepRes.cues.some((c) => c.file === 'tick_counter_1.wav')).toBe(false);

    const replaceRes = autoPlanSfxCues(clips, overlays, existing, {
      minSpacingSec: 2.2,
      replaceExisting: true,
    });
    // UI-BELL survives replaceExisting, OLD-1 is dropped, freeing 8.5s for OV-SAFE
    expect(replaceRes.cues.some((c) => c.id === 'UI-BELL')).toBe(true);
    expect(replaceRes.cues.some((c) => c.id === 'OLD-1')).toBe(false);
    expect(replaceRes.cues.some((c) => c.file === 'tick_counter_1.wav')).toBe(true);
    expect(replaceRes.cues.some((c) => c.file === 'marker_sweep.wav')).toBe(false);
  });
});
