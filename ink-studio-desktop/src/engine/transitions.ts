/**
 * Transition library — pure progress math + canvas painters.
 * Used by renderStudioFrame for the A→B boundary between clips.
 *
 * Every transition receives `p` in [0, 1] (0 = fully previous clip, 1 = fully next clip)
 * and a pair of draw callbacks. Painters must not mutate store state.
 */

import type { ClipTransition } from '../types/project';
import { TRANSITION_DEFAULT_DURATIONS } from '../types/project';
import { clamp } from '../lib/format';
import { easeInOutQuad } from '../lib/timeline';

export interface TransitionDrawCtx {
  ctx: CanvasRenderingContext2D;
  w: number;
  h: number;
  p: number;
  drawPrev: (ctx: CanvasRenderingContext2D) => void;
  drawNext: (ctx: CanvasRenderingContext2D) => void;
}

export type TransitionPainter = (t: TransitionDrawCtx) => void;

export function resolveTransDur(
  clipTransDur: number | null | undefined,
  globalTransDur: number,
  kind: ClipTransition,
): number {
  if (clipTransDur != null && Number.isFinite(clipTransDur) && clipTransDur > 0) {
    return clamp(clipTransDur, 0, 3);
  }
  if (kind === 'cut') return 0;
  if (globalTransDur != null && Number.isFinite(globalTransDur) && globalTransDur > 0) {
    return clamp(globalTransDur, 0, 3);
  }
  return TRANSITION_DEFAULT_DURATIONS[kind] ?? 0.3;
}

/** Does this transition need the previous frame drawn (for crossfade/offset paths)? */
export function transitionNeedsPrev(kind: ClipTransition): boolean {
  return (
    kind === 'dissolve' ||
    kind === 'whip' ||
    kind === 'blur-dissolve' ||
    kind === 'slide-left' ||
    kind === 'slide-right' ||
    kind === 'slide-up' ||
    kind === 'wipe' ||
    kind === 'zoom-through' ||
    kind === 'flash' ||
    kind === 'glitch'
  );
}

// ---------------------------------------------------------------------------
// Progress helpers (unit-testable)
// ---------------------------------------------------------------------------

export function dissolveAlpha(p: number): number {
  return 1 - easeInOutQuad(clamp(p, 0, 1));
}

export function dipBlackAlpha(p: number): number {
  const t = clamp(p, 0, 1);
  return t < 0.5 ? 1 - t * 2 : (t - 0.5) * 2;
}

export function whipOffset(p: number, w: number): number {
  return (1 - easeInOutQuad(clamp(p, 0, 1))) * w;
}

export function slideOffset(p: number, w: number, h: number, dir: 'left' | 'right' | 'up'): { dx: number; dy: number } {
  const e = easeInOutQuad(clamp(p, 0, 1));
  const remain = 1 - e;
  // normalize -0 to 0 for clean equality checks
  const z = (v: number) => (v === 0 ? 0 : v);
  if (dir === 'left') return { dx: z(-w * remain), dy: 0 };
  if (dir === 'right') return { dx: z(w * remain), dy: 0 };
  return { dx: 0, dy: z(h * remain) };
}

export function wipeClipRatio(p: number): number {
  return easeInOutQuad(clamp(p, 0, 1));
}

export function zoomThroughScale(p: number): { prev: number; next: number } {
  const e = easeInOutQuad(clamp(p, 0, 1));
  return {
    prev: 1 + e * 0.35, // previous blows past camera
    next: 1.18 - e * 0.18, // next settles in
  };
}

export function flashAlpha(p: number): number {
  // Peak white at midpoint
  const t = clamp(p, 0, 1);
  return Math.sin(t * Math.PI) ** 1.5;
}

export function glitchJitter(p: number, seed: number): number {
  const t = clamp(p, 0, 1);
  if (t <= 0 || t >= 1) return 0;
  const n = Math.sin(seed * 12.9898 + t * 78.233) * 43758.5453;
  return ((n - Math.floor(n)) * 2 - 1) * 18 * (1 - t);
}

// ---------------------------------------------------------------------------
// Painters
// ---------------------------------------------------------------------------

function withAlpha(ctx: CanvasRenderingContext2D, alpha: number, fn: () => void): void {
  ctx.save();
  ctx.globalAlpha = clamp(alpha, 0, 1);
  fn();
  ctx.restore();
}

function drawScaled(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  scale: number,
  fn: (ctx: CanvasRenderingContext2D) => void,
): void {
  ctx.save();
  ctx.translate(w * 0.5, h * 0.5);
  ctx.scale(scale, scale);
  ctx.translate(-w * 0.5, -h * 0.5);
  fn(ctx);
  ctx.restore();
}

export const TRANSITION_PAINTERS: Record<ClipTransition, TransitionPainter> = {
  cut: ({ drawNext, ctx }) => {
    drawNext(ctx);
  },

  dissolve: ({ ctx, p, drawPrev, drawNext }) => {
    drawNext(ctx);
    withAlpha(ctx, dissolveAlpha(p), () => drawPrev(ctx));
  },

  whip: ({ ctx, w, p, drawPrev, drawNext }) => {
    drawNext(ctx);
    ctx.save();
    ctx.translate(-whipOffset(p, w), 0);
    drawPrev(ctx);
    ctx.restore();
  },

  pop: ({ ctx, w, h, p, drawNext }) => {
    drawNext(ctx);
    ctx.save();
    ctx.fillStyle = `rgba(255, 250, 235, ${(1 - clamp(p, 0, 1)) * 0.65})`;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  },

  'dip-black': ({ ctx, w, h, p, drawNext }) => {
    drawNext(ctx);
    ctx.save();
    ctx.fillStyle = `rgba(0, 0, 0, ${1 - dipBlackAlpha(p)})`;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  },

  'slide-left': ({ ctx, w, h, p, drawPrev, drawNext }) => {
    const off = slideOffset(p, w, h, 'left');
    ctx.save();
    ctx.translate(off.dx, 0);
    drawPrev(ctx);
    ctx.restore();
    ctx.save();
    ctx.translate(off.dx + w, 0);
    drawNext(ctx);
    ctx.restore();
  },

  'slide-right': ({ ctx, w, h, p, drawPrev, drawNext }) => {
    const off = slideOffset(p, w, h, 'right');
    ctx.save();
    ctx.translate(off.dx, 0);
    drawPrev(ctx);
    ctx.restore();
    ctx.save();
    ctx.translate(off.dx - w, 0);
    drawNext(ctx);
    ctx.restore();
  },

  'slide-up': ({ ctx, w, h, p, drawPrev, drawNext }) => {
    const off = slideOffset(p, w, h, 'up');
    ctx.save();
    ctx.translate(0, off.dy);
    drawPrev(ctx);
    ctx.restore();
    ctx.save();
    ctx.translate(0, off.dy - h);
    drawNext(ctx);
    ctx.restore();
  },

  wipe: ({ ctx, w, h, p, drawPrev, drawNext }) => {
    drawPrev(ctx);
    const ratio = wipeClipRatio(p);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w * ratio, h);
    ctx.clip();
    drawNext(ctx);
    ctx.restore();
    // leading edge
    ctx.save();
    ctx.fillStyle = 'rgba(232, 185, 73, 0.55)';
    ctx.fillRect(Math.max(0, w * ratio - 3), 0, 3, h);
    ctx.restore();
  },

  'blur-dissolve': ({ ctx, p, drawPrev, drawNext }) => {
    // Canvas 2d has no cheap blur filter on all engines — approximate with stacked alpha
    drawNext(ctx);
    const a = dissolveAlpha(p);
    if (a > 0.01) {
      for (let i = 0; i < 3; i++) {
        withAlpha(ctx, a * (0.45 - i * 0.1), () => {
          drawPrev(ctx);
        });
      }
    }
  },

  'zoom-through': ({ ctx, w, h, p, drawPrev, drawNext }) => {
    const { prev, next } = zoomThroughScale(p);
    drawScaled(ctx, w, h, next, drawNext);
    withAlpha(ctx, dissolveAlpha(p), () => {
      drawScaled(ctx, w, h, prev, drawPrev);
    });
  },

  flash: ({ ctx, w, h, p, drawPrev, drawNext }) => {
    if (p < 0.5) drawPrev(ctx);
    else drawNext(ctx);
    const a = flashAlpha(p);
    if (a > 0.01) {
      ctx.save();
      ctx.fillStyle = `rgba(255, 255, 255, ${a * 0.85})`;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }
  },

  glitch: ({ ctx, w, h, p, drawPrev, drawNext }) => {
    const jitter = glitchJitter(p, 1);
    ctx.save();
    ctx.translate(jitter, glitchJitter(p, 2) * 0.35);
    if (p < 0.45) drawPrev(ctx);
    else drawNext(ctx);
    ctx.restore();

    // RGB split slices
    const slices = 5;
    for (let i = 0; i < slices; i++) {
      const y = (h / slices) * i;
      const sh = h / slices;
      const jx = glitchJitter(p, 3 + i);
      if (Math.abs(jx) < 0.5) continue;
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, y, w, sh);
      ctx.clip();
      ctx.translate(jx, 0);
      if (p < 0.45) drawPrev(ctx);
      else drawNext(ctx);
      ctx.restore();
    }

    if (p > 0.2 && p < 0.8) {
      ctx.save();
      ctx.fillStyle = `rgba(56, 189, 248, ${(1 - Math.abs(p - 0.5) * 2) * 0.12})`;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }
  },
};

/** Apply a named transition between two draw callbacks. */
export function paintTransition(
  kind: ClipTransition,
  input: TransitionDrawCtx,
): void {
  const painter = TRANSITION_PAINTERS[kind] ?? TRANSITION_PAINTERS.cut;
  painter({ ...input, p: clamp(input.p, 0, 1) });
}

export function isKnownTransition(kind: string): kind is ClipTransition {
  return (CLIP_TRANSITIONS_LIST as readonly string[]).includes(kind);
}

const CLIP_TRANSITIONS_LIST: readonly ClipTransition[] = [
  'cut',
  'dissolve',
  'whip',
  'pop',
  'dip-black',
  'slide-left',
  'slide-right',
  'slide-up',
  'wipe',
  'blur-dissolve',
  'zoom-through',
  'flash',
  'glitch',
];
