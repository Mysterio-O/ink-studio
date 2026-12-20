/**
 * GFX card layout — single source of truth for draw + hit-test + handles.
 * Coordinates are normalized 0–1 relative to the video frame (works on 16:9 and 9:16).
 */

import type { Overlay, OverlayPosition } from '../types/project';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const GFX_ACCENTS: Record<string, string> = {
  gold: '#E8B949',
  red: '#E74C3C',
  emerald: '#2E8B78',
  cyan: '#38BDF8',
};

export function gfxRoundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

export interface HandleId {
  id: 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
}

export const HANDLE_IDS: HandleId['id'][] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

/** Legacy enum → normalized anchor (top-left of card) for 16:9-style frames. */
export function legacyPositionToXY(pos: OverlayPosition): { x: number; y: number } {
  switch (pos) {
    case 'top-right':
      return { x: 0.58, y: 0.05 };
    case 'lower-left':
      return { x: 0.04, y: 0.62 };
    case 'center':
      return { x: 0.22, y: 0.36 };
    case 'top-left':
    default:
      return { x: 0.04, y: 0.05 };
  }
}

export interface ResolvedGfxBox {
  /** pixels */
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Resolve overlay box in pixels for a frame of size (frameW, frameH).
 * Prefers explicit x/y/w/h; falls back to legacy `position` + type default size.
 */
export function resolveGfxBox(
  ov: Pick<Overlay, 'x' | 'y' | 'w' | 'h' | 'position' | 'type'>,
  frameW: number,
  frameH: number,
): ResolvedGfxBox {
  const def = defaultBoxForType(ov.type, frameW, frameH, ov.position);
  const nx = ov.x != null && Number.isFinite(ov.x) ? clamp01(ov.x) : def.x / frameW;
  const ny = ov.y != null && Number.isFinite(ov.y) ? clamp01(ov.y) : def.y / frameH;
  const nw = ov.w != null && Number.isFinite(ov.w) ? clamp(ov.w, 0.05, 1.2) : def.w / frameW;
  const nh = ov.h != null && Number.isFinite(ov.h) ? clamp(ov.h, 0.03, 1.2) : def.h / frameH;

  return {
    x: nx * frameW,
    y: ny * frameH,
    w: Math.max(24, nw * frameW),
    h: Math.max(18, nh * frameH),
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}
function clamp01(v: number): number {
  return clamp(v, 0, 1);
}

/** Pixel default box used when no explicit geometry (also visual baseline). */
export function defaultBoxForType(
  type: string,
  frameW: number,
  frameH: number,
  position?: OverlayPosition,
): ResolvedGfxBox {
  const scale = Math.min(frameW / 1920, frameH / 1080) * (frameW < frameH ? 1.15 : 1);
  const padX = 64 * scale;
  const padTop = 58 * scale;
  const lowerY = frameH * 0.72;

  let base: ResolvedGfxBox;
  switch (type) {
    case 'dateline':
      base = { x: padX, y: lowerY - 78 * scale, w: 420 * scale, h: 78 * scale };
      break;
    case 'chapter':
      base = { x: padX, y: frameH * 0.4, w: frameW - padX * 2, h: 172 * scale };
      break;
    case 'source':
      base = { x: frameW - padX - 320 * scale, y: padTop, w: 320 * scale, h: 42 * scale };
      break;
    case 'callout':
      base = { x: padX, y: padTop, w: 520 * scale, h: 104 * scale };
      break;
    case 'compare':
      base = { x: padX, y: padTop, w: 560 * scale, h: 96 * scale };
      break;
    case 'quote':
      base = { x: padX, y: padTop, w: 560 * scale, h: 124 * scale };
      break;
    case 'stat-row':
      base = { x: padX, y: padTop, w: 620 * scale, h: 116 * scale };
      break;
    case 'bullets':
      base = { x: padX, y: padTop, w: 520 * scale, h: 148 * scale };
      break;
    case 'lower-third':
      base = { x: padX, y: lowerY - 96 * scale, w: 500 * scale, h: 96 * scale };
      break;
    case 'timeline-pin':
      base = { x: padX, y: lowerY - 92 * scale, w: 460 * scale, h: 92 * scale };
      break;
    case 'logo-bug':
      base = { x: padX, y: padTop, w: 340 * scale, h: 92 * scale };
      break;
    case 'progress':
      base = { x: padX, y: padTop, w: 480 * scale, h: 108 * scale };
      break;
    case 'countdown':
      base = { x: padX, y: padTop, w: 300 * scale, h: 148 * scale };
      break;
    case 'stat':
    default:
      base = { x: padX, y: padTop, w: 460 * scale, h: 112 * scale };
      break;
  }

  if (!position) return base;
  if (position === 'top-left') {
    if (type === 'lower-third' || type === 'timeline-pin') return base;
    return { ...base, x: padX, y: padTop };
  }
  if (position === 'top-right') return { ...base, x: frameW - padX - base.w };
  if (position === 'lower-left') return { ...base, y: Math.max(padTop, lowerY - base.h) };
  if (position === 'center') {
    return { ...base, x: (frameW - base.w) * 0.5, y: (frameH - base.h) * 0.5 };
  }
  return base;
}

/** Hit-test point (px) against overlay list — topmost (last) wins. */
export function hitTestOverlays(
  overlays: Overlay[],
  px: number,
  py: number,
  frameW: number,
  frameH: number,
  onlyEnabled = true,
): { overlay: Overlay; index: number } | null {
  for (let i = overlays.length - 1; i >= 0; i--) {
    const ov = overlays[i];
    if (onlyEnabled && ov.enabled === false) continue;
    const box = resolveGfxBox(ov, frameW, frameH);
    if (px >= box.x && px <= box.x + box.w && py >= box.y && py <= box.y + box.h) {
      return { overlay: ov, index: i };
    }
  }
  return null;
}

/** Handle rects (in px) around a box — 8-point resize. */
export function handleRects(box: ResolvedGfxBox, handleSize = 10): Record<HandleId['id'], Rect> {
  const s = handleSize;
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  return {
    nw: { x: box.x - s / 2, y: box.y - s / 2, w: s, h: s },
    n: { x: cx - s / 2, y: box.y - s / 2, w: s, h: s },
    ne: { x: box.x + box.w - s / 2, y: box.y - s / 2, w: s, h: s },
    e: { x: box.x + box.w - s / 2, y: cy - s / 2, w: s, h: s },
    se: { x: box.x + box.w - s / 2, y: box.y + box.h - s / 2, w: s, h: s },
    s: { x: cx - s / 2, y: box.y + box.h - s / 2, w: s, h: s },
    sw: { x: box.x - s / 2, y: box.y + box.h - s / 2, w: s, h: s },
    w: { x: box.x - s / 2, y: cy - s / 2, w: s, h: s },
  };
}

export function hitTestHandle(
  box: ResolvedGfxBox,
  px: number,
  py: number,
  handleSize = 12,
): HandleId['id'] | null {
  const rects = handleRects(box, handleSize);
  for (const id of HANDLE_IDS) {
    const r = rects[id];
    if (px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h) return id;
  }
  return null;
}

export type DragMode = 'move' | 'resize';

export interface DragState {
  mode: DragMode;
  handle: HandleId['id'] | null;
  overlayId: string;
  startPointer: { x: number; y: number };
  startBox: Rect;
}

/** Snap a value to a 1/12 grid when enabled. */
export function snapNormalized(v: number, enabled: boolean): number {
  if (!enabled) return clamp01(v);
  return clamp01(Math.round(v * 12) / 12);
}

/**
 * Apply a pointer drag to a starting normalized box.
 * Returns new normalized {x,y,w,h} — does not mutate.
 */
export function applyDrag(
  startBox: Rect,
  startPointer: { x: number; y: number },
  pointer: { x: number; y: number },
  frameW: number,
  frameH: number,
  mode: DragMode,
  handle: HandleId['id'] | null,
  options: { snap?: boolean; minW?: number; minH?: number; aspectLock?: boolean } = {},
): { x: number; y: number; w: number; h: number } {
  const minW = options.minW ?? 0.05;
  const minH = options.minH ?? 0.03;
  const snap = options.snap ?? false;
  const dx = (pointer.x - startPointer.x) / frameW;
  const dy = (pointer.y - startPointer.y) / frameH;

  if (mode === 'move') {
    const x = snapNormalized(startBox.x + dx, snap);
    const y = snapNormalized(startBox.y + dy, snap);
    return { x, y, w: startBox.w, h: startBox.h };
  }

  // resize
  let { x, y, w, h } = startBox;
  const handleId = handle ?? 'se';

  if (handleId.includes('e')) w = startBox.w + dx;
  if (handleId.includes('w')) {
    w = startBox.w - dx;
    x = startBox.x + dx;
  }
  if (handleId.includes('s')) h = startBox.h + dy;
  if (handleId.includes('n')) {
    h = startBox.h - dy;
    y = startBox.y + dy;
  }

  // aspect lock on corners
  if (options.aspectLock && handleId.length === 2) {
    const aspect = startBox.w / Math.max(1e-6, startBox.h);
    if (Math.abs(dx) > Math.abs(dy)) h = w / aspect;
    else w = h * aspect;
    if (handleId.includes('w')) x = startBox.x + (startBox.w - w);
    if (handleId.includes('n')) y = startBox.y + (startBox.h - h);
  }

  w = Math.max(minW, w);
  h = Math.max(minH, h);
  if (x < 0) {
    w += x;
    x = 0;
  }
  if (y < 0) {
    h += y;
    y = 0;
  }
  w = Math.min(w, 1.2 - x);
  h = Math.min(h, 1.2 - y);

  return {
    x: snapNormalized(x, snap),
    y: snapNormalized(y, snap),
    w: snap ? snapNormalized(Math.max(minW, w), snap) : Math.max(minW, w),
    h: snap ? snapNormalized(Math.max(minH, h), snap) : Math.max(minH, h),
  };
}

/** Convert resolved px box back to normalized overlay geometry patch. */
export function boxToOverlayPatch(box: ResolvedGfxBox, frameW: number, frameH: number): {
  x: number;
  y: number;
  w: number;
  h: number;
} {
  return {
    x: box.x / frameW,
    y: box.y / frameH,
    w: box.w / frameW,
    h: box.h / frameH,
  };
}

export function overlayToNormalized(
  ov: Pick<Overlay, 'x' | 'y' | 'w' | 'h' | 'position' | 'type'>,
  frameW: number,
  frameH: number,
): { x: number; y: number; w: number; h: number } {
  const b = resolveGfxBox(ov, frameW, frameH);
  return {
    x: b.x / frameW,
    y: b.y / frameH,
    w: b.w / frameW,
    h: b.h / frameH,
  };
}
