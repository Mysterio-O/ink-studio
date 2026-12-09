/**
 * Keyframe engine — pure interpolation of clip transform properties.
 *
 * Semantics (approved plan):
 *   if (clip.useKeyframes && clip.keyframes.length >= 2) → sample keyframes
 *   else → Ken Burns preset motion
 *
 * Manual "add keyframe" sets useKeyframes = true so presets never silently override.
 */

import { clamp } from '../lib/format';

export const KEYFRAME_EASINGS = [
  'linear',
  'ease-in',
  'ease-out',
  'ease-in-out',
  'hold',
] as const;
export type KeyframeEasing = (typeof KEYFRAME_EASINGS)[number];

export interface KeyframeProps {
  opacity?: number; // 0–1
  scale?: number; // 0.25–4  (zoom in/out)
  x?: number; // -1..1 normalized frame offset
  y?: number; // -1..1
  rotation?: number; // degrees
  blur?: number; // px 0–40
  brightness?: number; // 0–2
}

export interface Keyframe {
  id: string;
  /** Seconds relative to clip start. */
  t: number;
  easing: KeyframeEasing;
  props: KeyframeProps;
}

export interface ResolvedKeyframeProps {
  opacity: number;
  scale: number;
  x: number;
  y: number;
  rotation: number;
  blur: number;
  brightness: number;
}

export const DEFAULT_KEYFRAME_PROPS: ResolvedKeyframeProps = {
  opacity: 1,
  scale: 1,
  x: 0,
  y: 0,
  rotation: 0,
  blur: 0,
  brightness: 1,
};

export const KEYFRAME_PROP_BOUNDS: Record<
  keyof KeyframeProps,
  { min: number; max: number; step: number }
> = {
  opacity: { min: 0, max: 1, step: 0.01 },
  scale: { min: 0.25, max: 4, step: 0.01 },
  x: { min: -1, max: 1, step: 0.01 },
  y: { min: -1, max: 1, step: 0.01 },
  rotation: { min: -180, max: 180, step: 1 },
  blur: { min: 0, max: 40, step: 0.5 },
  brightness: { min: 0, max: 2, step: 0.01 },
};

export function clampProps(props: KeyframeProps): KeyframeProps {
  const out: KeyframeProps = {};
  for (const key of Object.keys(props) as (keyof KeyframeProps)[]) {
    const v = props[key];
    if (v == null || !Number.isFinite(v)) continue;
    const b = KEYFRAME_PROP_BOUNDS[key];
    out[key] = clamp(v, b.min, b.max);
  }
  return out;
}

export function clampKeyframeTime(t: number, clipDuration: number): number {
  return clamp(Number.isFinite(t) ? t : 0, 0, Math.max(0, clipDuration));
}

/** Easing curves on normalized u in [0,1]. */
export function applyEasing(u: number, easing: KeyframeEasing): number {
  const x = clamp(u, 0, 1);
  switch (easing) {
    case 'linear':
      return x;
    case 'ease-in':
      return x * x;
    case 'ease-out':
      return 1 - (1 - x) * (1 - x);
    case 'ease-in-out':
      return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
    case 'hold':
      return x < 1 ? 0 : 1;
    default:
      return x;
  }
}

function lerp(a: number, b: number, u: number): number {
  return a + (b - a) * u;
}

/**
 * True when keyframes should drive the clip transform (override presets).
 */
export function keyframesActive(clip: {
  useKeyframes?: boolean;
  keyframes?: Keyframe[];
}): boolean {
  return Boolean(clip.useKeyframes) && (clip.keyframes?.length ?? 0) >= 2;
}

/**
 * Sample resolved transform props at clip-local time `t` (seconds from clip start).
 * Before first key → first key values; after last → last key values.
 * Missing props on a key inherit from the previous defined value or defaults.
 */
export function sampleKeyframes(
  keys: Keyframe[] | undefined,
  t: number,
  _clipDuration = Number.POSITIVE_INFINITY,
): ResolvedKeyframeProps {
  const result: ResolvedKeyframeProps = { ...DEFAULT_KEYFRAME_PROPS };
  if (!keys || keys.length === 0) return result;

  const sorted = [...keys].sort((a, b) => a.t - b.t);

  // Fill-forward each property so sparse keys interpolate against last known value
  const running: ResolvedKeyframeProps = { ...DEFAULT_KEYFRAME_PROPS };

  if (t <= sorted[0].t) {
    return mergeKeyProps(result, sorted[0].props);
  }
  if (t >= sorted[sorted.length - 1].t) {
    // apply all keys in order to pick up last defined values
    for (const k of sorted) Object.assign(running, clampProps(k.props));
    return running;
  }

  let prev = sorted[0];
  Object.assign(running, clampProps(prev.props));

  for (let i = 1; i < sorted.length; i++) {
    const next = sorted[i];
    if (t <= next.t) {
      const span = Math.max(1e-6, next.t - prev.t);
      const u = applyEasing((t - prev.t) / span, prev.easing);
      const from = running;
      const to = mergeResolved(running, clampProps(next.props));
      return {
        opacity: lerp(from.opacity, to.opacity, u),
        scale: lerp(from.scale, to.scale, u),
        x: lerp(from.x, to.x, u),
        y: lerp(from.y, to.y, u),
        rotation: lerp(from.rotation, to.rotation, u),
        blur: lerp(from.blur, to.blur, u),
        brightness: lerp(from.brightness, to.brightness, u),
      };
    }
    Object.assign(running, clampProps(next.props));
    prev = next;
  }

  return running;
}

function mergeKeyProps(base: ResolvedKeyframeProps, props: KeyframeProps): ResolvedKeyframeProps {
  return mergeResolved(base, clampProps(props));
}

function mergeResolved(base: ResolvedKeyframeProps, props: KeyframeProps): ResolvedKeyframeProps {
  return {
    opacity: props.opacity ?? base.opacity,
    scale: props.scale ?? base.scale,
    x: props.x ?? base.x,
    y: props.y ?? base.y,
    rotation: props.rotation ?? base.rotation,
    blur: props.blur ?? base.blur,
    brightness: props.brightness ?? base.brightness,
  };
}

/** Does this property already have a key at (or very near) time t? */
export function findKeyAtTime(
  keys: Keyframe[] | undefined,
  t: number,
  epsilon = 0.02,
): Keyframe | null {
  if (!keys) return null;
  for (const k of keys) {
    if (Math.abs(k.t - t) <= epsilon) return k;
  }
  return null;
}

/**
 * Insert or update a keyframe for the given props at time t.
 * Returns a new sorted array (does not mutate).
 */
export function upsertKeyframe(
  keys: Keyframe[] | undefined,
  t: number,
  props: KeyframeProps,
  easing: KeyframeEasing = 'ease-in-out',
  idFactory: () => string = () => `kf-${Math.random().toString(36).slice(2, 9)}`,
): Keyframe[] {
  const list = [...(keys ?? [])];
  const existing = findKeyAtTime(list, t);
  if (existing) {
    existing.props = clampProps({ ...existing.props, ...props });
    existing.easing = easing;
    return [...list].sort((a, b) => a.t - b.t);
  }
  list.push({
    id: idFactory(),
    t,
    easing,
    props: clampProps(props),
  });
  return list.sort((a, b) => a.t - b.t);
}

export function removeKeyframe(keys: Keyframe[] | undefined, id: string): Keyframe[] {
  return (keys ?? []).filter((k) => k.id !== id).sort((a, b) => a.t - b.t);
}

export function moveKeyframe(
  keys: Keyframe[] | undefined,
  id: string,
  newT: number,
  clipDuration: number,
): Keyframe[] {
  return (keys ?? [])
    .map((k) => (k.id === id ? { ...k, t: clampKeyframeTime(newT, clipDuration) } : k))
    .sort((a, b) => a.t - b.t);
}

/**
 * Zoom helper: insert start/end scale keys for a push-in or pull-out.
 * `mode: 'in'`  → scale from `from` to `to` (typically 1 → 1.15)
 * `mode: 'out'` → scale from `to` down to `from`
 */
export function applyZoomPreset(
  keys: Keyframe[] | undefined,
  clipDuration: number,
  mode: 'in' | 'out',
  options: { from?: number; to?: number; easing?: KeyframeEasing; idFactory?: () => string } = {},
): { keys: Keyframe[]; useKeyframes: true } {
  const from = options.from ?? 1;
  const to = options.to ?? 1.15;
  const easing = options.easing ?? 'ease-in-out';
  const idFactory = options.idFactory;
  const dur = Math.max(0.2, clipDuration);
  const startScale = mode === 'in' ? from : to;
  const endScale = mode === 'in' ? to : from;

  let next = upsertKeyframe(keys, 0, { scale: startScale }, easing, idFactory);
  next = upsertKeyframe(next, dur, { scale: endScale }, easing, idFactory);
  return { keys: next, useKeyframes: true };
}

/**
 * Fade helper: opacity 0→1 over the first `fadeSec`, hold to end.
 */
export function applyFadeIn(
  keys: Keyframe[] | undefined,
  clipDuration: number,
  fadeSec = 0.4,
  options: { easing?: KeyframeEasing; idFactory?: () => string } = {},
): { keys: Keyframe[]; useKeyframes: true } {
  const easing = options.easing ?? 'ease-out';
  let next = upsertKeyframe(keys, 0, { opacity: 0 }, easing, options.idFactory);
  next = upsertKeyframe(next, Math.min(fadeSec, clipDuration), { opacity: 1 }, 'linear', options.idFactory);
  return { keys: next, useKeyframes: true };
}

let _kfSeq = 0;
export function nextKeyframeId(): string {
  _kfSeq += 1;
  return `kf-${String(_kfSeq).padStart(4, '0')}`;
}
