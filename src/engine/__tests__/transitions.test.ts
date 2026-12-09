import { describe, expect, it } from 'vitest';
import {
  TRANSITION_PAINTERS,
  dissolveAlpha,
  dipBlackAlpha,
  flashAlpha,
  glitchJitter,
  isKnownTransition,
  paintTransition,
  resolveTransDur,
  slideOffset,
  transitionNeedsPrev,
  whipOffset,
  wipeClipRatio,
  zoomThroughScale,
} from '../transitions';
import { CLIP_TRANSITIONS, TRANSITION_DEFAULT_DURATIONS } from '../../types/project';

function mockCtx() {
  const calls: Array<{ op: string; args: unknown[] }> = [];
  const rec =
    (op: string) =>
    (...args: unknown[]) => {
      calls.push({ op, args });
    };
  const ctx = {
    save: rec('save'),
    restore: rec('restore'),
    clearRect: rec('clearRect'),
    fillRect: rec('fillRect'),
    strokeRect: rec('strokeRect'),
    fillText: rec('fillText'),
    strokeText: rec('strokeText'),
    fill: rec('fill'),
    stroke: rec('stroke'),
    beginPath: rec('beginPath'),
    closePath: rec('closePath'),
    moveTo: rec('moveTo'),
    lineTo: rec('lineTo'),
    arc: rec('arc'),
    arcTo: rec('arcTo'),
    ellipse: rec('ellipse'),
    quadraticCurveTo: rec('quadraticCurveTo'),
    translate: rec('translate'),
    scale: rec('scale'),
    rotate: rec('rotate'),
    clip: rec('clip'),
    setLineDash: rec('setLineDash'),
    drawImage: rec('drawImage'),
    rect: rec('rect'),
    measureText: (t: string) => ({ width: String(t).length * 8 }),
    createLinearGradient: () => ({ addColorStop: rec('addColorStop') }),
    createRadialGradient: () => ({ addColorStop: rec('addColorStop') }),
    globalAlpha: 1,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'top',
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

describe('transition progress math', () => {
  it('dissolveAlpha goes 1 → 0', () => {
    expect(dissolveAlpha(0)).toBeCloseTo(1);
    expect(dissolveAlpha(1)).toBeCloseTo(0);
    expect(dissolveAlpha(0.5)).toBeLessThan(0.6);
  });

  it('dipBlackAlpha is dark at midpoint', () => {
    expect(dipBlackAlpha(0)).toBeCloseTo(1);
    expect(dipBlackAlpha(0.5)).toBeCloseTo(0);
    expect(dipBlackAlpha(1)).toBeCloseTo(1);
  });

  it('whipOffset slides from w to 0', () => {
    expect(whipOffset(0, 1000)).toBeCloseTo(1000);
    expect(whipOffset(1, 1000)).toBeCloseTo(0);
    expect(whipOffset(0.5, 1000)).toBeGreaterThan(0);
  });

  it('slideOffset directions', () => {
    expect(slideOffset(0, 100, 50, 'left')).toEqual({ dx: -100, dy: 0 });
    expect(slideOffset(1, 100, 50, 'left')).toEqual({ dx: 0, dy: 0 });
    expect(slideOffset(0, 100, 50, 'up').dy).toBeCloseTo(50);
  });

  it('wipeClipRatio eases 0 → 1', () => {
    expect(wipeClipRatio(0)).toBeCloseTo(0);
    expect(wipeClipRatio(1)).toBeCloseTo(1);
  });

  it('zoomThroughScale pushes prev past 1 and brings next home', () => {
    const a = zoomThroughScale(0);
    const b = zoomThroughScale(1);
    expect(a.prev).toBeCloseTo(1);
    expect(b.prev).toBeGreaterThan(1.3);
    expect(b.next).toBeCloseTo(1);
  });

  it('flashAlpha peaks at midpoint', () => {
    expect(flashAlpha(0)).toBeCloseTo(0);
    expect(flashAlpha(0.5)).toBeGreaterThan(0.8);
    expect(flashAlpha(1)).toBeCloseTo(0);
  });

  it('glitchJitter is zero at edges and finite inside', () => {
    expect(glitchJitter(0, 1)).toBe(0);
    expect(glitchJitter(1, 1)).toBe(0);
    expect(Number.isFinite(glitchJitter(0.5, 3))).toBe(true);
    expect(Math.abs(glitchJitter(0.5, 3))).toBeLessThanOrEqual(18);
  });
});

describe('resolveTransDur', () => {
  it('prefers explicit per-clip duration', () => {
    expect(resolveTransDur(0.55, 0.3, 'dissolve')).toBe(0.55);
    expect(resolveTransDur(0, 0.3, 'cut')).toBe(0); // explicit 0
  });

  it('falls back to global then type default', () => {
    expect(resolveTransDur(null, 0.3, 'dissolve')).toBe(0.3);
    expect(resolveTransDur(null, 0, 'glitch')).toBe(TRANSITION_DEFAULT_DURATIONS.glitch);
    expect(resolveTransDur(undefined, 0, 'cut')).toBe(0);
  });

  it('clamps ridiculous values', () => {
    expect(resolveTransDur(99, 0.3, 'dissolve')).toBe(3);
    expect(resolveTransDur(-1, 0.3, 'dissolve')).toBe(0.3); // invalid → global
  });
});

describe('transitionNeedsPrev', () => {
  it('flags crossfade-style transitions', () => {
    expect(transitionNeedsPrev('dissolve')).toBe(true);
    expect(transitionNeedsPrev('whip')).toBe(true);
    expect(transitionNeedsPrev('wipe')).toBe(true);
    expect(transitionNeedsPrev('flash')).toBe(true);
    expect(transitionNeedsPrev('cut')).toBe(false);
    expect(transitionNeedsPrev('pop')).toBe(false);
  });
});

describe('paintTransition', () => {
  const draws = {
    drawPrev: (c: CanvasRenderingContext2D) => {
      c.fillRect(0, 0, 1, 1);
    },
    drawNext: (c: CanvasRenderingContext2D) => {
      c.fillRect(0, 0, 2, 2);
    },
  };

  it('has a painter for every declared transition type', () => {
    for (const t of CLIP_TRANSITIONS) {
      expect(typeof TRANSITION_PAINTERS[t]).toBe('function');
    }
  });

  it('paints without throwing at 0 / 0.5 / 1 for all types', () => {
    for (const t of CLIP_TRANSITIONS) {
      for (const p of [0, 0.5, 1]) {
        const { ctx } = mockCtx();
        paintTransition(t, { ctx, w: 640, h: 360, p, ...draws });
      }
    }
    expect(true).toBe(true);
  });

  it('cut draws only the next frame', () => {
    const { calls, ctx } = mockCtx();
    paintTransition('cut', { ctx, w: 10, h: 10, p: 0.5, ...draws });
    const fills = calls.filter((c) => c.op === 'fillRect');
    // only drawNext's 2x2 fill
    expect(fills.some((c) => c.args[2] === 2)).toBe(true);
    expect(fills.some((c) => c.args[2] === 1 && c.args[3] === 1)).toBe(false);
  });

  it('dissolve draws both frames', () => {
    const { calls, ctx } = mockCtx();
    paintTransition('dissolve', { ctx, w: 10, h: 10, p: 0.4, ...draws });
    const fills = calls.filter((c) => c.op === 'fillRect');
    expect(fills.some((c) => c.args[2] === 2)).toBe(true);
    expect(fills.some((c) => c.args[2] === 1)).toBe(true);
  });

  it('isKnownTransition validates names', () => {
    expect(isKnownTransition('wipe')).toBe(true);
    expect(isKnownTransition('nope')).toBe(false);
  });
});
