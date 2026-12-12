import type { AspectRatio, Clip } from '../types/project';
import { clamp } from './format';

export function getCanvasDims(ratio: AspectRatio, res: '720' | '1080'): { w: number; h: number } {
  const isVertical = ratio === '9:16';
  if (res === '720') {
    return isVertical ? { w: 720, h: 1280 } : { w: 1280, h: 720 };
  }
  return isVertical ? { w: 1080, h: 1920 } : { w: 1920, h: 1080 };
}

/** Binary-search friendly linear scan — clip lists are small (≤ a few hundred). */
export function findClipIndexAtTime(clips: Clip[], t: number): number {
  if (clips.length === 0) return -1;
  const time = clamp(t, 0, Number.POSITIVE_INFINITY);
  for (let i = 0; i < clips.length; i++) {
    const c = clips[i];
    const isLast = i === clips.length - 1;
    if (time >= c.start && (time < c.end || isLast)) return i;
  }
  return clips.length - 1;
}

export function clipDuration(clip: Clip): number {
  return Math.max(0, clip.end - clip.start);
}

export function localProgress(clip: Clip, t: number): number {
  const dur = Math.max(0.001, clipDuration(clip));
  return clamp((t - clip.start) / dur, 0, 1);
}

export function easeInOutQuad(x: number): number {
  return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;
}

export function easeOutCubic(x: number): number {
  const t = clamp(x, 0, 1);
  return 1 - Math.pow(1 - t, 3);
}
