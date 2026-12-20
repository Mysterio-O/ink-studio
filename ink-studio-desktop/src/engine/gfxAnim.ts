/**
 * GFX Card & Inner-Element Animation Engine.
 *
 * Pure, deterministic progress & transform math shared 1:1 between live PreviewEngine,
 * ephemeral animation preview, and offline CFR MP4 export.
 */

import type {
  GfxCardAnim,
  GfxInnerAnim,
  GfxInnerExitMode,
  Overlay,
  OverlayAnimation,
  OverlayType,
} from '../types/project';
import { easeOutCubic } from '../lib/timeline';

export interface ResolvedOverlayAnim {
  entry: GfxCardAnim;
  exit: GfxCardAnim;
  inner: GfxInnerAnim;
  innerExit: GfxInnerExitMode;
  inDur: number;
  outDur: number;
  stagger: number;
}

export const GFX_CARD_ANIM_ENTRY_LABELS: Record<GfxCardAnim, string> = {
  none: 'None (Cut In)',
  fade: 'Fade',
  'slide-up': 'Slide Up',
  'slide-down': 'Slide Down',
  'slide-left': 'Slide From Left',
  'slide-right': 'Slide From Right',
  'pop-spring': 'Pop / Spring Scale',
  'wipe-left': 'Clip-Mask Wipe (Horizontal)',
  'wipe-up': 'Clip-Mask Wipe (Vertical)',
  'drop-zoom': 'Zoom-Blur Drop-In',
  'flip-x': '3D Flip / Unfold (Vertical)',
  'flip-y': '3D Flip / Unfold (Horizontal)',
  'glitch-snap': 'Glitch / Snap Cut-In',
};

export const GFX_CARD_ANIM_EXIT_LABELS: Record<GfxCardAnim, string> = {
  none: 'None (Cut Out)',
  fade: 'Fade',
  'slide-up': 'Slide Up & Out',
  'slide-down': 'Slide Down & Out',
  'slide-left': 'Slide Out Left',
  'slide-right': 'Slide Out Right',
  'pop-spring': 'Shrink / Pop Out',
  'wipe-left': 'Clip-Mask Wipe Out (Horizontal)',
  'wipe-up': 'Clip-Mask Wipe Out (Vertical)',
  'drop-zoom': 'Zoom-Blur Expand Out',
  'flip-x': '3D Fold Out (Vertical)',
  'flip-y': '3D Fold Out (Horizontal)',
  'glitch-snap': 'Glitch / Snap Cut-Out',
};

export const GFX_INNER_ANIM_LABELS: Record<GfxInnerAnim, string> = {
  none: 'None (Locked With Card)',
  'stagger-slide': 'Staggered Slide & Fade',
  'stagger-pop': 'Staggered Pop / Bounce',
  'mask-wipe': 'Editorial Mask Wipe',
  typewriter: 'Typewriter Text Reveal',
  'counter-roll': 'Number Counter Roll-Up',
};

export const GFX_INNER_EXIT_LABELS: Record<GfxInnerExitMode, string> = {
  'reverse-stagger': 'Reverse-Stagger Inner Elements Out',
  'with-card': 'Exit Together With Card',
};

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function clamp01(v: number): number {
  return clamp(v, 0, 1);
}

/** Damped spring overshoot curve: p in [0, 1] -> 0 .. ~1.06 .. 1 */
export function easeOutBack(p: number, overshoot = 1.55): number {
  const t = clamp01(p);
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const x = t - 1;
  return 1 + (overshoot + 1) * x * x * x + overshoot * x * x;
}

/** Smart default animation profile matched to each GFX card archetype. */
export function defaultAnimForOverlayType(type: OverlayType): ResolvedOverlayAnim {
  switch (type) {
    case 'stat':
    case 'stat-row':
    case 'compare':
    case 'countdown':
    case 'progress':
      return {
        entry: 'pop-spring',
        exit: 'fade',
        inner: 'counter-roll',
        innerExit: 'reverse-stagger',
        inDur: 0.38,
        outDur: 0.3,
        stagger: 0.12,
      };
    case 'chapter':
      return {
        entry: 'wipe-left',
        exit: 'fade',
        inner: 'mask-wipe',
        innerExit: 'reverse-stagger',
        inDur: 0.44,
        outDur: 0.32,
        stagger: 0.14,
      };
    case 'callout':
    case 'quote':
    case 'bullets':
      return {
        entry: 'slide-up',
        exit: 'fade',
        inner: 'stagger-slide',
        innerExit: 'reverse-stagger',
        inDur: 0.38,
        outDur: 0.3,
        stagger: 0.12,
      };
    case 'dateline':
    case 'lower-third':
    case 'timeline-pin':
      return {
        entry: 'slide-left',
        exit: 'fade',
        inner: 'stagger-slide',
        innerExit: 'reverse-stagger',
        inDur: 0.36,
        outDur: 0.28,
        stagger: 0.1,
      };
    case 'source':
      return {
        entry: 'slide-right',
        exit: 'fade',
        inner: 'typewriter',
        innerExit: 'with-card',
        inDur: 0.34,
        outDur: 0.26,
        stagger: 0.08,
      };
    case 'logo-bug':
      return {
        entry: 'drop-zoom',
        exit: 'fade',
        inner: 'stagger-pop',
        innerExit: 'with-card',
        inDur: 0.36,
        outDur: 0.28,
        stagger: 0.1,
      };
    default:
      return {
        entry: 'slide-up',
        exit: 'fade',
        inner: 'stagger-slide',
        innerExit: 'reverse-stagger',
        inDur: 0.38,
        outDur: 0.3,
        stagger: 0.12,
      };
  }
}

export function resolveOverlayAnim(
  ov: Pick<Overlay, 'type'> & { anim?: OverlayAnimation },
): ResolvedOverlayAnim {
  const base = defaultAnimForOverlayType(ov.type);
  const a = ov.anim;
  if (!a) return base;
  return {
    entry: a.entry ?? base.entry,
    exit: a.exit ?? base.exit,
    inner: a.inner ?? base.inner,
    innerExit: a.innerExit ?? base.innerExit,
    inDur: a.inDur != null && Number.isFinite(a.inDur) ? clamp(a.inDur, 0.05, 2.5) : base.inDur,
    outDur: a.outDur != null && Number.isFinite(a.outDur) ? clamp(a.outDur, 0.05, 2.5) : base.outDur,
    stagger: a.stagger != null && Number.isFinite(a.stagger) ? clamp(a.stagger, 0, 0.8) : base.stagger,
  };
}

export function computeEffectiveAnimWindows(
  duration: number,
  anim: ResolvedOverlayAnim,
): { dur: number; inDur: number; outDur: number; stagger: number } {
  const dur = Math.max(0.4, Number(duration) || 3.5);
  let inDur = anim.entry === 'none' ? 0 : anim.inDur;
  let outDur = anim.exit === 'none' ? 0 : anim.outDur;
  const maxCombined = dur * 0.88;
  if (inDur + outDur > maxCombined && inDur + outDur > 1e-6) {
    const k = maxCombined / (inDur + outDur);
    inDur *= k;
    outDur *= k;
  }
  const maxStagger = Math.max(0, (dur - outDur) * 0.28);
  const stagger = Math.min(anim.stagger, maxStagger);
  return { dur, inDur, outDur, stagger };
}

export interface GlitchSlice {
  yNorm: number;
  hNorm: number;
  dxPx: number;
  tint: 'cyan' | 'red';
}

export interface CardAnimTransform {
  phase: 'entry' | 'hold' | 'exit';
  rawP: number;
  alpha: number;
  tx: number;
  ty: number;
  scaleX: number;
  scaleY: number;
  skewX: number;
  skewY: number;
  blurPx: number;
  /** Normalized 0..1 clip box relative to the card bounds, or null when unclipped. */
  clipNorm: { x: number; y: number; w: number; h: number } | null;
  glitchSlices: GlitchSlice[];
}

const BASE_TRANSFORM: Omit<CardAnimTransform, 'phase' | 'rawP'> = {
  alpha: 1,
  tx: 0,
  ty: 0,
  scaleX: 1,
  scaleY: 1,
  skewX: 0,
  skewY: 0,
  blurPx: 0,
  clipNorm: null,
  glitchSlices: [],
};

const IDENTITY_CARD_TRANSFORM: CardAnimTransform = {
  phase: 'hold',
  rawP: 1,
  ...BASE_TRANSFORM,
};

function styleTransform(
  style: GfxCardAnim,
  pRaw: number,
  isExit: boolean,
  box: { w: number; h: number },
): Omit<CardAnimTransform, 'phase' | 'rawP'> {
  const p = clamp01(pRaw);
  if (style === 'none' || p >= 0.9999) {
    return { ...BASE_TRANSFORM };
  }

  const z = (v: number) => (Math.abs(v) < 1e-7 ? 0 : v);
  const e = easeOutCubic(p);
  const remain = 1 - e;
  const distX = Math.max(28, Math.min(120, box.w * 0.28));
  const distY = Math.max(22, Math.min(90, box.h * 0.45));

  switch (style) {
    case 'fade':
      return {
        ...BASE_TRANSFORM,
        alpha: e,
      };
    case 'slide-up':
      return {
        ...BASE_TRANSFORM,
        alpha: clamp01(p * 1.45),
        ty: z((isExit ? -1 : 1) * distY * remain),
      };
    case 'slide-down':
      return {
        ...BASE_TRANSFORM,
        alpha: clamp01(p * 1.45),
        ty: z((isExit ? 1 : -1) * distY * remain),
      };
    case 'slide-left':
      return {
        ...BASE_TRANSFORM,
        alpha: clamp01(p * 1.45),
        tx: z(-distX * remain),
      };
    case 'slide-right':
      return {
        ...BASE_TRANSFORM,
        alpha: clamp01(p * 1.45),
        tx: z(distX * remain),
      };
    case 'pop-spring': {
      const s = isExit ? 0.72 + 0.28 * e : 0.62 + 0.38 * easeOutBack(p, 1.6);
      return {
        ...BASE_TRANSFORM,
        alpha: clamp01(p * (isExit ? 1.3 : 2.1)),
        scaleX: s,
        scaleY: s,
      };
    }
    case 'wipe-left': {
      const w = clamp01(e);
      return {
        ...BASE_TRANSFORM,
        alpha: 1,
        clipNorm: isExit ? { x: 1 - w, y: 0, w, h: 1 } : { x: 0, y: 0, w, h: 1 },
      };
    }
    case 'wipe-up': {
      const h = clamp01(e);
      return {
        ...BASE_TRANSFORM,
        alpha: 1,
        clipNorm: isExit ? { x: 0, y: 0, w: 1, h } : { x: 0, y: 1 - h, w: 1, h },
      };
    }
    case 'drop-zoom': {
      const curve = isExit ? e : easeOutBack(p, 1.08);
      const scale = 1 + (1 - curve) * (isExit ? 0.26 : 0.34);
      return {
        ...BASE_TRANSFORM,
        alpha: clamp01(p * 1.75),
        ty: z((isExit ? 1 : -1) * Math.min(24, box.h * 0.22) * remain),
        scaleX: scale,
        scaleY: scale,
        blurPx: z(Math.max(0, (1 - e) * 6.5)),
      };
    }
    case 'flip-x': {
      const curve = isExit ? e : easeOutBack(p, 1.18);
      return {
        ...BASE_TRANSFORM,
        alpha: clamp01(p * 1.85),
        scaleY: Math.max(0.03, curve),
        skewX: z((1 - p) * (isExit ? -0.15 : 0.15)),
      };
    }
    case 'flip-y': {
      const curve = isExit ? e : easeOutBack(p, 1.18);
      return {
        ...BASE_TRANSFORM,
        alpha: clamp01(p * 1.85),
        scaleX: Math.max(0.03, curve),
        skewY: z((1 - p) * (isExit ? -0.11 : 0.11)),
      };
    }
    case 'glitch-snap': {
      if (p < 0.05) {
        return { ...BASE_TRANSFORM, alpha: 0 };
      }
      if (p >= 0.86) {
        return { ...BASE_TRANSFORM, alpha: 1 };
      }
      // Deterministic stepped jitter (identical across preview & offline CFR export)
      const step = Math.floor(p * 8);
      const dir = step % 2 === 0 ? 1 : -1;
      const amp = (1 - p) * Math.max(10, box.w * 0.06);
      const flicker = step === 2 || step === 5 ? 0.62 : 0.96;
      const slices: GlitchSlice[] = [
        { yNorm: 0.12 + (step % 3) * 0.14, hNorm: 0.16, dxPx: dir * amp * 1.15, tint: 'cyan' },
        { yNorm: 0.56 - (step % 2) * 0.12, hNorm: 0.14, dxPx: -dir * amp * 0.95, tint: 'red' },
      ];
      return {
        ...BASE_TRANSFORM,
        alpha: flicker,
        tx: z(dir * amp * 0.55),
        ty: z((step % 3 === 0 ? -1 : 1) * (1 - p) * 3),
        scaleX: 1 + (1 - p) * (step % 2 === 0 ? 0.035 : -0.02),
        glitchSlices: slices,
      };
    }
  }
}

export function computeCardAnimTransform(
  elapsed: number,
  duration: number,
  anim: ResolvedOverlayAnim,
  box: { w: number; h: number },
): CardAnimTransform {
  const { dur, inDur, outDur } = computeEffectiveAnimWindows(duration, anim);
  const t = clamp(elapsed, 0, dur);
  const remain = dur - t;

  if (inDur > 0 && t < inDur) {
    const rawP = clamp01(t / inDur);
    return {
      phase: 'entry',
      rawP,
      ...styleTransform(anim.entry, rawP, false, box),
    };
  }

  if (outDur > 0 && remain < outDur) {
    const rawP = clamp01(remain / outDur);
    return {
      phase: 'exit',
      rawP,
      ...styleTransform(anim.exit, rawP, true, box),
    };
  }

  return IDENTITY_CARD_TRANSFORM;
}

export interface InnerElementsProgress {
  mode: GfxInnerAnim;
  /** 0..1 progress for accent bars, rules, pins, highlighters, progress fill. */
  accentP: number;
  /** 0..1 progress for Primary inner element (Title / Main Stat / Line 1). */
  el1P: number;
  /** 0..1 progress for Secondary inner element (Subtitle / Badge / Line 2). */
  el2P: number;
  /** 0..1 progress for Tertiary inner element (Line 3 / Badge when paired with Subtitle). */
  el3P: number;
}

export const SETTLED_INNER_PROGRESS: InnerElementsProgress = {
  mode: 'none',
  accentP: 1,
  el1P: 1,
  el2P: 1,
  el3P: 1,
};

export function computeInnerElementsState(
  elapsed: number,
  duration: number,
  anim: ResolvedOverlayAnim,
): InnerElementsProgress {
  if (anim.inner === 'none') {
    return { ...SETTLED_INNER_PROGRESS, mode: 'none' };
  }

  const { dur, inDur, outDur, stagger } = computeEffectiveAnimWindows(duration, anim);
  const t = clamp(elapsed, 0, dur);
  const remain = dur - t;

  const baseIn = Math.max(0.22, inDur > 0 ? inDur * 0.92 : 0.34);
  const el1Delay = inDur > 0 ? Math.min(0.06, inDur * 0.16) : 0;
  const el2Delay = el1Delay + stagger;
  const el3Delay = el1Delay + stagger * 1.75;

  let accentIn = clamp01(t / Math.max(0.14, baseIn * 0.85));
  let el1In = clamp01((t - el1Delay) / baseIn);
  let el2In = clamp01((t - el2Delay) / baseIn);
  let el3In = clamp01((t - el3Delay) / baseIn);

  if (anim.inner !== 'typewriter' && anim.inner !== 'counter-roll') {
    accentIn = easeOutCubic(accentIn);
    el1In = easeOutCubic(el1In);
    el2In = easeOutCubic(el2In);
    el3In = easeOutCubic(el3In);
  } else {
    accentIn = easeOutCubic(accentIn);
  }

  if (anim.innerExit === 'with-card' || outDur <= 0) {
    return {
      mode: anim.inner,
      accentP: accentIn,
      el1P: el1In,
      el2P: el2In,
      el3P: el3In,
    };
  }

  // reverse-stagger: tertiary -> secondary -> primary exit slightly ahead of / during card exit
  const baseOut = Math.max(0.14, outDur * 0.8);
  const accentOut = easeOutCubic(clamp01(remain / baseOut));
  const el1Out = easeOutCubic(clamp01(remain / baseOut));
  const el2Out = easeOutCubic(clamp01((remain - stagger * 0.65) / baseOut));
  const el3Out = easeOutCubic(clamp01((remain - stagger * 1.15) / baseOut));

  return {
    mode: anim.inner,
    accentP: Math.min(accentIn, accentOut),
    el1P: Math.min(el1In, el1Out),
    el2P: Math.min(el2In, el2Out),
    el3P: Math.min(el3In, el3Out),
  };
}

/**
 * Roll embedded numeric tokens from 0 -> target (preserving currency, signs, commas, decimals, units).
 * E.g. "$725M" @ p=0.5 -> "$363M", "-90.4%" @ p=0.5 -> "-45.2%", "1,392 stores" -> "696 stores".
 */
export function formatCounterRollText(text: string, pRaw: number): string {
  const p = clamp01(pRaw);
  if (!text || p >= 0.999) return text;
  const eased = easeOutCubic(p);
  return text.replace(/([+-]?)(\d[\d,]*)(?:\.(\d+))?/g, (_full, sign: string, intPart: string, decPart?: string) => {
    const hasCommas = intPart.includes(',');
    const rawNum = Number(`${intPart.replace(/,/g, '')}${decPart != null ? `.${decPart}` : ''}`);
    if (!Number.isFinite(rawNum)) return _full;
    const current = rawNum * eased;
    const decimals = decPart ? decPart.length : 0;
    const fixed = current.toFixed(decimals);
    const [curInt, curDec] = fixed.split('.');
    const formattedInt = hasCommas
      ? curInt.replace(/\B(?=(\d{3})+(?!\d))/g, ',')
      : curInt;
    const prefix = sign && (current > 0 || sign === '+' || sign === '-') ? sign : '';
    return curDec != null ? `${prefix}${formattedInt}.${curDec}` : `${prefix}${formattedInt}`;
  });
}

/** Format inner text according to active inner animation mode. */
export function formatInnerAnimatedText(
  text: string,
  pRaw: number,
  mode: GfxInnerAnim,
  allowCounter = true,
): string {
  if (!text) return '';
  const p = clamp01(pRaw);
  if (mode === 'typewriter') {
    if (p <= 0) return '';
    if (p >= 0.999) return text;
    const chars = Array.from(text);
    const count = Math.max(0, Math.min(chars.length, Math.ceil(chars.length * p)));
    return chars.slice(0, count).join('');
  }
  if (mode === 'counter-roll' && allowCounter && /\d/.test(text)) {
    return formatCounterRollText(text, p);
  }
  return text;
}

/** Per-element spatial transform (used around inner draw calls in gfxDraw). */
export interface InnerElementTransform {
  alpha: number;
  ty: number;
  scale: number;
  /** Horizontal wipe ratio 0..1 when mode === 'mask-wipe', else null. */
  wipeRatio: number | null;
}

export function computeInnerElementTransform(
  pRaw: number,
  mode: GfxInnerAnim,
  boxH: number,
  hasNumericCounter = false,
): InnerElementTransform {
  const p = clamp01(pRaw);
  if (mode === 'none' || p >= 0.999) {
    return { alpha: 1, ty: 0, scale: 1, wipeRatio: null };
  }
  if (p <= 0.001) {
    return { alpha: 0, ty: 0, scale: 1, wipeRatio: mode === 'mask-wipe' ? 0 : null };
  }
  switch (mode) {
    case 'stagger-slide':
      return {
        alpha: p,
        ty: (1 - p) * Math.max(8, Math.min(20, boxH * 0.16)),
        scale: 1,
        wipeRatio: null,
      };
    case 'stagger-pop': {
      const s = 0.72 + 0.28 * easeOutBack(p, 1.5);
      return {
        alpha: clamp01(p * 1.6),
        ty: 0,
        scale: s,
        wipeRatio: null,
      };
    }
    case 'mask-wipe':
      return {
        alpha: 1,
        ty: 0,
        scale: 1,
        wipeRatio: p,
      };
    case 'typewriter':
      return {
        alpha: 1,
        ty: 0,
        scale: 1,
        wipeRatio: null,
      };
    case 'counter-roll':
      if (hasNumericCounter) {
        return {
          alpha: clamp01(p * 2.2),
          ty: (1 - easeOutCubic(p)) * Math.max(5, boxH * 0.08),
          scale: 1,
          wipeRatio: null,
        };
      }
      return {
        alpha: easeOutCubic(p),
        ty: (1 - easeOutCubic(p)) * Math.max(8, Math.min(18, boxH * 0.14)),
        scale: 1,
        wipeRatio: null,
      };
  }
}

/** Total duration of a compact ephemeral preview (Entry -> 0.65s Hold -> Exit). */
export function computeAnimPreviewSchedule(anim: ResolvedOverlayAnim): {
  totalPreviewSec: number;
  virtualCardDuration: number;
} {
  const inDur = anim.entry === 'none' ? 0.18 : anim.inDur;
  const outDur = anim.exit === 'none' ? 0.18 : anim.outDur;
  const holdSec = Math.max(0.65, anim.stagger * 2 + 0.45);
  const virtualCardDuration = inDur + holdSec + outDur;
  return {
    totalPreviewSec: virtualCardDuration,
    virtualCardDuration,
  };
}
