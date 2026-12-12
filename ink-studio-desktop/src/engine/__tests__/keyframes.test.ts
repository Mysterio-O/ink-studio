import { describe, expect, it } from 'vitest';
import {
  DEFAULT_KEYFRAME_PROPS,
  applyEasing,
  applyFadeIn,
  applyZoomPreset,
  clampProps,
  findKeyAtTime,
  keyframesActive,
  moveKeyframe,
  nextKeyframeId,
  removeKeyframe,
  sampleKeyframes,
  upsertKeyframe,
  type Keyframe,
} from '../keyframes';

function kf(t: number, props: Keyframe['props'], id = `k-${t}`): Keyframe {
  return { id, t, easing: 'linear', props };
}

describe('applyEasing', () => {
  it('linear is identity', () => {
    expect(applyEasing(0.25, 'linear')).toBe(0.25);
  });

  it('hold stays at 0 until the end', () => {
    expect(applyEasing(0.99, 'hold')).toBe(0);
    expect(applyEasing(1, 'hold')).toBe(1);
  });

  it('ease-in / ease-out are monotonic', () => {
    expect(applyEasing(0, 'ease-in')).toBe(0);
    expect(applyEasing(1, 'ease-in')).toBe(1);
    expect(applyEasing(0.5, 'ease-in')).toBeLessThan(0.5);
    expect(applyEasing(0.5, 'ease-out')).toBeGreaterThan(0.5);
    expect(applyEasing(0.5, 'ease-in-out')).toBeCloseTo(0.5);
  });
});

describe('clampProps', () => {
  it('clamps each property to its bounds', () => {
    const c = clampProps({ opacity: 2, scale: 99, x: -5, rotation: 400, blur: -1, brightness: 5 });
    expect(c.opacity).toBe(1);
    expect(c.scale).toBe(4);
    expect(c.x).toBe(-1);
    expect(c.rotation).toBe(180);
    expect(c.blur).toBe(0);
    expect(c.brightness).toBe(2);
  });

  it('drops non-finite values', () => {
    expect(clampProps({ opacity: Number.NaN, scale: 1 })).toEqual({ scale: 1 });
  });
});

describe('sampleKeyframes', () => {
  it('returns defaults for empty keys', () => {
    expect(sampleKeyframes([], 0)).toEqual(DEFAULT_KEYFRAME_PROPS);
  });

  it('holds first key before t0 and last key after the end', () => {
    const keys = [kf(1, { scale: 2 }), kf(3, { scale: 1 })];
    expect(sampleKeyframes(keys, 0).scale).toBe(2);
    expect(sampleKeyframes(keys, 99).scale).toBe(1);
  });

  it('interpolates linearly between keys', () => {
    const keys = [kf(0, { scale: 1 }), kf(2, { scale: 3 }, 'b')];
    const mid = sampleKeyframes(keys, 1);
    expect(mid.scale).toBeCloseTo(2);
    expect(sampleKeyframes(keys, 0).scale).toBe(1);
    expect(sampleKeyframes(keys, 2).scale).toBe(3);
  });

  it('respects hold easing', () => {
    const keys: Keyframe[] = [
      { id: 'a', t: 0, easing: 'hold', props: { opacity: 0 } },
      { id: 'b', t: 2, easing: 'linear', props: { opacity: 1 } },
    ];
    expect(sampleKeyframes(keys, 1.9).opacity).toBe(0);
    expect(sampleKeyframes(keys, 2).opacity).toBe(1);
  });

  it('sparse keys inherit prior values for missing props', () => {
    const keys = [kf(0, { scale: 1.5, opacity: 0.5 }), kf(2, { opacity: 1 }, 'b')];
    const mid = sampleKeyframes(keys, 1);
    expect(mid.scale).toBeCloseTo(1.5); // unchanged
    expect(mid.opacity).toBeCloseTo(0.75);
  });

  it('zooms scale from 1 to 1.15 across a clip', () => {
    const { keys } = applyZoomPreset([], 2, 'in', { idFactory: nextKeyframeId });
    expect(keys).toHaveLength(2);
    expect(sampleKeyframes(keys, 0).scale).toBeCloseTo(1);
    expect(sampleKeyframes(keys, 1).scale).toBeCloseTo(1.075);
    expect(sampleKeyframes(keys, 2).scale).toBeCloseTo(1.15);
    expect(keyframesActive({ useKeyframes: true, keyframes: keys })).toBe(true);
  });

  it('zoom out is the reverse of zoom in', () => {
    const { keys } = applyZoomPreset([], 2, 'out', { idFactory: nextKeyframeId });
    expect(sampleKeyframes(keys, 0).scale).toBeCloseTo(1.15);
    expect(sampleKeyframes(keys, 2).scale).toBeCloseTo(1);
  });

  it('fade-in ramps opacity 0 → 1', () => {
    const { keys, useKeyframes } = applyFadeIn([], 4, 0.5, { idFactory: nextKeyframeId });
    expect(useKeyframes).toBe(true);
    expect(sampleKeyframes(keys, 0).opacity).toBeCloseTo(0);
    expect(sampleKeyframes(keys, 0.5).opacity).toBeCloseTo(1);
    expect(sampleKeyframes(keys, 2).opacity).toBeCloseTo(1);
  });
});

describe('keyframesActive', () => {
  it('requires useKeyframes AND at least 2 keys', () => {
    expect(keyframesActive({ useKeyframes: true, keyframes: [kf(0, {})] })).toBe(false);
    expect(keyframesActive({ useKeyframes: false, keyframes: [kf(0, {}), kf(1, {})] })).toBe(false);
    expect(keyframesActive({ useKeyframes: true, keyframes: [kf(0, {}), kf(1, {})] })).toBe(true);
  });
});

describe('keyframe CRUD', () => {
  it('upserts and sorts by time', () => {
    let keys = upsertKeyframe([], 2, { scale: 2 }, 'linear', () => 'b');
    keys = upsertKeyframe(keys, 0, { scale: 1 }, 'linear', () => 'a');
    expect(keys.map((k) => k.id)).toEqual(['a', 'b']);
  });

  it('updates an existing key at the same time', () => {
    let keys = upsertKeyframe([], 1, { scale: 1 }, 'linear', () => 'a');
    keys = upsertKeyframe(keys, 1.005, { opacity: 0.5 }, 'hold', () => 'new');
    expect(keys).toHaveLength(1);
    expect(keys[0].id).toBe('a');
    expect(keys[0].props.opacity).toBe(0.5);
    expect(keys[0].easing).toBe('hold');
    expect(keys[0].props.scale).toBe(1);
  });

  it('removes and moves keys', () => {
    let keys = upsertKeyframe([], 0, { scale: 1 }, 'linear', () => 'a');
    keys = upsertKeyframe(keys, 2, { scale: 2 }, 'linear', () => 'b');
    keys = moveKeyframe(keys, 'b', 1, 10);
    expect(keys[1].t).toBe(1);
    keys = removeKeyframe(keys, 'a');
    expect(keys).toHaveLength(1);
    expect(keys[0].id).toBe('b');
  });

  it('move clamps time to clip duration', () => {
    let keys = upsertKeyframe([], 0, { scale: 1 }, 'linear', () => 'a');
    keys = moveKeyframe(keys, 'a', 99, 5);
    expect(keys[0].t).toBe(5);
  });

  it('findKeyAtTime uses epsilon', () => {
    const keys = [kf(1, {}, 'hit')];
    expect(findKeyAtTime(keys, 1.01)?.id).toBe('hit');
    expect(findKeyAtTime(keys, 2)).toBeNull();
  });
});
