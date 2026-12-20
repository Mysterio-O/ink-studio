/**
 * Studio canvas compositor — Ken Burns motion, transitions, captions, GFX overlays.
 * Ported from v3.6.1 `renderCanvasFrameAt` / `drawSingleClipWithMotion` / overlays.
 * Pure drawing: takes a settings bag + clip list, never touches the store.
 */

import type { Clip, Overlay } from '../types/project';
import { buildPhraseChunksForClip, type CaptionChunk } from './audio';
import { easeInOutQuad, findClipIndexAtTime, localProgress } from '../lib/timeline';
import { paintTransition, resolveTransDur } from './transitions';
import {
  keyframesActive,
  sampleKeyframes,
  type ResolvedKeyframeProps,
} from './keyframes';
import { drawGfxOverlays, type GfxAnimPreviewState, type GfxDrawOptions } from './gfxDraw';
import type { GfxTheme } from './gfxThemes';
import type { FrameContext, FrameRenderer } from './previewEngine';

export interface RenderSettings {
  zoomIntensity: number;
  transDuration: number;
  cameraFloat: boolean;
  vignette: boolean;
  captionsEnabled: boolean;
  captionStyle: 'ink-karaoke' | 'hormozi-punch' | 'doc-box' | 'clean-outline';
  capWordsPerChunk: number;
  capWordGapPx: number;
  capFontSize: number;
  capYPos: number;
  capHighlightColor: string;
  capFontFamily: string;
  aspectRatio: '16:9' | '9:16';
  totalDuration: number;
  captionOffsetSec: number;
  showPlaceholderBadges: boolean;
  overlaysEnabled: boolean;
  overlays: Overlay[];
  selectedOverlayId?: string | null;
  customThemes?: GfxTheme[];
  isPlaying?: boolean;
  gfxAnimPreview?: GfxAnimPreviewState | null;
}

export type ClipWithMedia = Clip & {
  captionChunks?: CaptionChunk[];
  mediaType?: 'image' | 'video' | 'placeholder';
  mediaEl?: HTMLImageElement | HTMLVideoElement | null;
  mediaName?: string | null;
  index: number;
  useKeyframes?: boolean;
  keyframes?: import('./keyframes').Keyframe[];
};

export function defaultRenderSettings(): RenderSettings {
  return {
    zoomIntensity: 0.09,
    transDuration: 0.28,
    cameraFloat: true,
    vignette: true,
    captionsEnabled: true,
    captionStyle: 'ink-karaoke',
    capWordsPerChunk: 6,
    capWordGapPx: 20,
    capFontSize: 44,
    capYPos: 0.88,
    capHighlightColor: '#FACC15',
    capFontFamily: 'Inter',
    aspectRatio: '16:9',
    totalDuration: 640,
    captionOffsetSec: 0,
    showPlaceholderBadges: true,
    overlaysEnabled: true,
    overlays: [],
    selectedOverlayId: null,
    customThemes: [],
  };
}

export interface MotionTransform {
  scale: number;
  tx: number;
  ty: number;
}

/** Pure Ken Burns math — unit-testable without canvas. */
export function computeMotionTransform(
  motion: Clip['motion'],
  p: number,
  timeSec: number,
  clipIndex: number,
  w: number,
  settings: Pick<RenderSettings, 'zoomIntensity' | 'cameraFloat'>,
): MotionTransform {
  const progress = Math.max(0, Math.min(1, p));
  const zMax = settings.zoomIntensity || 0.09;
  let scale = 1.0;
  let tx = 0;
  let ty = 0;

  const m = motion || 'zoom-in';
  if (m === 'zoom-in') {
    scale = 1.0 + zMax * progress;
  } else if (m === 'zoom-out') {
    scale = 1.0 + zMax - zMax * progress;
  } else if (m === 'pan-right') {
    scale = 1.0 + Math.max(0.08, zMax);
    const maxShift = w * (scale - 1) * 0.42;
    tx = -maxShift + 2 * maxShift * easeInOutQuad(progress);
  } else if (m === 'pan-left') {
    scale = 1.0 + Math.max(0.08, zMax);
    const maxShift = w * (scale - 1) * 0.42;
    tx = maxShift - 2 * maxShift * easeInOutQuad(progress);
  } else {
    scale = 1.01;
  }

  if (settings.cameraFloat) {
    scale *= 1.015;
    tx += Math.sin(timeSec * 1.35 + clipIndex) * 6.5;
    ty += Math.cos(timeSec * 1.05 + clipIndex * 0.7) * 4.5;
  }

  return { scale, tx, ty };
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

export function drawStickmanCharacter(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  scale: number,
  pose: 'normal' | 'idea' | 'walk' = 'normal',
  animPhase = 0,
): void {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);

  const swing = Math.sin(animPhase * 6) * 14;

  ctx.fillStyle = '#7A5230';
  ctx.strokeStyle = '#1E1E1E';
  ctx.lineWidth = 6;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  ctx.beginPath();
  ctx.moveTo(-22, -10);
  ctx.lineTo(22, -10);
  ctx.lineTo(28, 70);
  ctx.lineTo(-28, 70);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.beginPath();
  if (pose === 'idea') {
    ctx.moveTo(-22, 5); ctx.lineTo(-55, 45);
    ctx.moveTo(22, 5); ctx.lineTo(52, -35 + swing);
  } else if (pose === 'walk') {
    ctx.moveTo(-22, 5); ctx.lineTo(-48 + swing, 38);
    ctx.moveTo(22, 5); ctx.lineTo(48 - swing, 25);
  } else {
    ctx.moveTo(-22, 5); ctx.lineTo(-45, 48);
    ctx.moveTo(22, 5); ctx.lineTo(45, 48);
  }
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(-14, 70); ctx.lineTo(-24 - swing * 0.7, 135);
  ctx.moveTo(14, 70); ctx.lineTo(24 + swing * 0.7, 135);
  ctx.stroke();

  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.arc(0, -52, 42, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#6E472B';
  ctx.beginPath();
  ctx.moveTo(-36, -72);
  ctx.lineTo(-22, -102);
  ctx.lineTo(-6, -88);
  ctx.lineTo(8, -105);
  ctx.lineTo(22, -88);
  ctx.lineTo(36, -96);
  ctx.lineTo(38, -70);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#1E1E1E';
  ctx.beginPath();
  ctx.arc(-13, -54, 4.5, 0, Math.PI * 2);
  ctx.arc(13, -54, 4.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.beginPath();
  ctx.arc(0, -36, 9, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.stroke();

  ctx.restore();
}

export function drawProceduralStoryboardFrame(
  ctx: CanvasRenderingContext2D,
  clip: ClipWithMedia,
  w: number,
  h: number,
  timeSec: number,
  showPlaceholderBadges = true,
): void {
  const arch = (clip.archetype || 'SCENE').toUpperCase();
  const animPhase = clip.isHybridVid ? timeSec : 0;

  if (arch.includes('DIAGRAM')) {
    ctx.fillStyle = '#F5EEDB';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = '#1E1E1E';
    ctx.lineWidth = 7;
    ctx.fillStyle = '#DFC8A8';
    ctx.beginPath();
    ctx.arc(w * 0.5, h * 0.48, 155, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = '#E74C3C';
    ctx.lineWidth = 9;
    ctx.beginPath();
    const pulse = clip.isHybridVid ? 1 + 0.08 * Math.sin(timeSec * 8) : 1;
    ctx.arc(w * 0.54, h * 0.45, 72 * pulse, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = '#1E1E1E';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(w * 0.34, h * 0.25);
    ctx.quadraticCurveTo(w * 0.44, h * 0.28, w * 0.49, h * 0.39);
    ctx.stroke();
  } else if (arch.includes('MAP')) {
    ctx.fillStyle = '#76B8E8';
    ctx.fillRect(0, 0, w, h);

    ctx.fillStyle = '#F7DC6F';
    ctx.strokeStyle = '#1E1E1E';
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.ellipse(w * 0.5, h * 0.5, 340, 210, -0.12, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.save();
    ctx.strokeStyle = '#E74C3C';
    ctx.lineWidth = 8;
    ctx.setLineDash([18, 14]);
    (ctx as CanvasRenderingContext2D & { lineDashOffset: number }).lineDashOffset = clip.isHybridVid
      ? -timeSec * 60
      : 0;
    ctx.beginPath();
    ctx.moveTo(w * 0.36, h * 0.58);
    ctx.quadraticCurveTo(w * 0.5, h * 0.35, w * 0.66, h * 0.44);
    ctx.stroke();
    ctx.restore();
  } else if (arch.includes('SPLIT')) {
    ctx.fillStyle = '#27AE60';
    ctx.fillRect(0, 0, w * 0.5, h);
    ctx.fillStyle = '#E67E22';
    ctx.fillRect(w * 0.5, 0, w * 0.5, h);

    ctx.strokeStyle = '#1E1E1E';
    ctx.lineWidth = 12;
    ctx.beginPath();
    ctx.moveTo(w * 0.5, 0);
    ctx.lineTo(w * 0.5, h);
    ctx.stroke();

    drawStickmanCharacter(ctx, w * 0.26, h * 0.52, 1.15, 'normal', animPhase);
    drawStickmanCharacter(ctx, w * 0.74, h * 0.52, 1.15, 'idea', animPhase);
  } else {
    const isNight = clip.index % 4 === 0;
    ctx.fillStyle = isNight ? '#1A252F' : '#E67E22';
    ctx.fillRect(0, 0, w, h);

    ctx.fillStyle = isNight ? '#0E141B' : '#D2B48C';
    ctx.fillRect(0, h * 0.68, w, h * 0.32);
    ctx.strokeStyle = '#1E1E1E';
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(0, h * 0.68);
    ctx.lineTo(w, h * 0.68);
    ctx.stroke();

    drawStickmanCharacter(ctx, w * 0.5, h * 0.54, 1.35, clip.index % 2 === 0 ? 'idea' : 'walk', animPhase);
  }

  if (showPlaceholderBadges) {
    ctx.save();
    const prefix = clip.isHybridVid ? '🎬 HYBRID VIDEO: ' : '';
    const badgeText = `${prefix}${clip.id} • ${clip.label || clip.archetype}`;
    let badgeFont = w < h ? 30 : 40;
    ctx.font = `900 ${badgeFont}px "Inter", sans-serif`;
    let tw = ctx.measureText(badgeText).width;
    const maxBadgeW = w * 0.84;
    if (tw > maxBadgeW && tw > 0) {
      badgeFont = Math.max(18, Math.floor(badgeFont * (maxBadgeW / tw)));
      ctx.font = `900 ${badgeFont}px "Inter", sans-serif`;
      tw = ctx.measureText(badgeText).width;
    }
    const padX = w < h ? 20 : 28;
    const boxH = badgeFont + 32;
    const bx = (w - tw) * 0.5 - padX;
    const by = w < h ? Math.round(h * 0.11) : 68;
    ctx.fillStyle = clip.isHybridVid ? '#F3E8FF' : '#F5EEDB';
    ctx.strokeStyle = '#1E1E1E';
    ctx.lineWidth = 6;
    ctx.beginPath();
    if (typeof (ctx as CanvasRenderingContext2D & { roundRect?: unknown }).roundRect === 'function') {
      (ctx as CanvasRenderingContext2D & { roundRect: typeof ctx.roundRect }).roundRect(bx, by, tw + padX * 2, boxH, 14);
    } else {
      gfxRoundRect(ctx, bx, by, tw + padX * 2, boxH, 14);
    }
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#1E1E1E';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(badgeText, w * 0.5, by + boxH * 0.5 + 1);
    ctx.restore();
  }
}

export function drawSingleClipWithMotion(
  ctx: CanvasRenderingContext2D,
  clip: ClipWithMedia,
  p: number,
  timeSec: number,
  w: number,
  h: number,
  settings: RenderSettings,
): void {
  ctx.save();

  const clipLocalT = timeSec - clip.start;
  const useKf = keyframesActive(clip);
  const kf: ResolvedKeyframeProps | null = useKf
    ? sampleKeyframes(clip.keyframes, clipLocalT, Math.max(0.1, clip.end - clip.start))
    : null;

  // Preset Ken Burns (overridden when keyframes are active)
  const motion = kf
    ? null
    : computeMotionTransform(clip.motion, p, timeSec, clip.index ?? 0, w, settings);

  const scale = kf ? kf.scale : motion!.scale;
  // keyframe x/y are normalized -1..1 of the frame
  const tx = kf ? kf.x * w * 0.5 : motion!.tx;
  const ty = kf ? kf.y * h * 0.5 : motion!.ty;
  const rotation = kf ? (kf.rotation * Math.PI) / 180 : 0;
  const opacity = kf ? kf.opacity : 1;
  const blurPx = kf ? kf.blur : 0;
  const brightness = kf ? kf.brightness : 1;

  ctx.globalAlpha = clamp01(opacity);

  // CSS filter where supported (blur / brightness)
  const anyCtx = ctx as CanvasRenderingContext2D & { filter?: string };
  const filters: string[] = [];
  if (blurPx > 0.05) filters.push(`blur(${blurPx.toFixed(2)}px)`);
  if (Math.abs(brightness - 1) > 0.01) filters.push(`brightness(${brightness.toFixed(3)})`);
  if (filters.length > 0) anyCtx.filter = filters.join(' ');

  ctx.translate(w * 0.5 + tx, h * 0.5 + ty);
  if (rotation !== 0) ctx.rotate(rotation);
  ctx.scale(scale, scale);
  ctx.translate(-w * 0.5, -h * 0.5);

  const el = clip.mediaEl;
  if ((clip.mediaType === 'image' || clip.mediaType === 'video') && el) {
    // Only draw once the element reports real intrinsic size. A not-yet-decoded
    // image/video has naturalWidth/videoWidth === 0; drawing it paints nothing
    // and leaves a flat frame, so fall through to the storyboard placeholder.
    const iw = 'naturalWidth' in el ? el.naturalWidth : 0;
    const ih = 'naturalHeight' in el ? el.naturalHeight : 0;
    const vw = 'videoWidth' in el ? el.videoWidth : 0;
    const vh = 'videoHeight' in el ? el.videoHeight : 0;
    const mw = iw || vw;
    const mh = ih || vh;
    if (mw > 0 && mh > 0) {
      const scaleCover = Math.max(w / mw, h / mh);
      const dw = mw * scaleCover;
      const dh = mh * scaleCover;
      ctx.drawImage(el, (w - dw) * 0.5, (h - dh) * 0.5, dw, dh);
    } else {
      drawProceduralStoryboardFrame(ctx, clip, w, h, timeSec, settings.showPlaceholderBadges);
    }
  } else {
    drawProceduralStoryboardFrame(ctx, clip, w, h, timeSec, settings.showPlaceholderBadges);
  }

  if (filters.length > 0) anyCtx.filter = 'none';
  ctx.restore();
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

export function drawStyledCaptions(
  ctx: CanvasRenderingContext2D,
  clips: ClipWithMedia[],
  t: number,
  w: number,
  h: number,
  settings: RenderSettings,
): { activeWord: string | null } {
  if (!settings.captionsEnabled || clips.length === 0) return { activeWord: null };

  const capLookupTime = Math.max(0, Math.min(settings.totalDuration, t - (settings.captionOffsetSec || 0)));
  const capClipIdx = findClipIndexAtTime(clips, capLookupTime);
  const clip = clips[capClipIdx];
  if (!clip) return { activeWord: null };

  const chunks =
    clip.captionChunks && clip.captionChunks.length > 0
      ? clip.captionChunks
      : clip.text
        ? buildPhraseChunksForClip(clip, { wordsPerChunk: settings.capWordsPerChunk || 6 })
        : null;
  if (!chunks || chunks.length === 0) return { activeWord: null };

  let chunk = chunks.find((ch) => capLookupTime >= ch.start && capLookupTime <= ch.end);
  if (!chunk) {
    const lastCh = chunks[chunks.length - 1];
    if (lastCh && capLookupTime > lastCh.end) chunk = lastCh;
    else chunk = chunks[0];
  }
  if (!chunk || !chunk.words || chunk.words.length === 0) return { activeWord: null };

  ctx.save();
  // Scale caption typography proportionally to frame short-edge (1080p = 1.0x, 720p = 0.667x)
  const resScale = Math.min(w, h) / 1080;
  let fontSize = Math.max(14, Math.round((settings.capFontSize || 44) * resScale));
  const fontFam = settings.capFontFamily || 'Inter';
  ctx.font = `900 ${fontSize}px "${fontFam}", sans-serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';

  const yCenter = h * (settings.capYPos || 0.88);
  const styleMode = settings.captionStyle || 'ink-karaoke';

  let wordsToRender = chunk.words;
  if (styleMode === 'hormozi-punch') {
    const activeIdx = Math.max(0, chunk.words.findIndex((wt) => capLookupTime >= wt.start && capLookupTime <= wt.end));
    const pairStart = Math.floor(activeIdx / 2) * 2;
    wordsToRender = chunk.words.slice(pairStart, pairStart + 2);
  }

  let spaceW = Math.max(Math.round((settings.capWordGapPx || 18) * resScale), Math.round(fontSize * 0.34));
  let wordWidths = wordsToRender.map((wt) => ctx.measureText(wt.word).width);
  let totalWidth = wordWidths.reduce((a, b) => a + b, 0) + spaceW * Math.max(0, wordsToRender.length - 1);

  const maxAllowedWidth = w * (settings.aspectRatio === '9:16' ? 0.82 : 0.9);
  if (totalWidth > maxAllowedWidth && totalWidth > 0) {
    const scaleFactor = maxAllowedWidth / totalWidth;
    fontSize = Math.max(Math.round(24 * resScale), Math.floor(fontSize * scaleFactor));
    ctx.font = `900 ${fontSize}px "${fontFam}", sans-serif`;
    spaceW = Math.max(Math.round(12 * resScale), Math.round(spaceW * scaleFactor));
    wordWidths = wordsToRender.map((wt) => ctx.measureText(wt.word).width);
    totalWidth = wordWidths.reduce((a, b) => a + b, 0) + spaceW * Math.max(0, wordsToRender.length - 1);
  }

  if (styleMode === 'doc-box') {
    const padX = Math.round(32 * resScale);
    const padY = Math.round(20 * resScale);
    ctx.fillStyle = 'rgba(11, 15, 23, 0.84)';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
    ctx.lineWidth = Math.max(1.5, 3 * resScale);
    ctx.beginPath();
    gfxRoundRect(
      ctx,
      (w - totalWidth) * 0.5 - padX,
      yCenter - fontSize * 0.58 - padY * 0.5,
      totalWidth + padX * 2,
      fontSize * 1.2 + padY,
      Math.round(16 * resScale),
    );
    ctx.fill();
    ctx.stroke();
  }

  let xCursor = (w - totalWidth) * 0.5;
  let activeWordDebug: string | null = null;
  const activeLift = Math.round(4 * resScale);

  wordsToRender.forEach((wt, idx) => {
    const isActive = capLookupTime >= wt.start && capLookupTime <= wt.end;
    if (isActive) activeWordDebug = wt.word;
    const ww = wordWidths[idx];

    ctx.save();
    const yDraw = isActive && styleMode !== 'clean-outline' ? yCenter - activeLift : yCenter;
    if (isActive && styleMode !== 'clean-outline') {
      ctx.translate(xCursor + ww * 0.5, yDraw);
      ctx.scale(1.04, 1.04);
      ctx.translate(-(xCursor + ww * 0.5), -yDraw);
    }

    ctx.lineJoin = 'round';
    ctx.miterLimit = 2;
    ctx.strokeStyle = '#111111';
    ctx.lineWidth = Math.max(Math.round(6 * resScale), Math.round(fontSize * 0.21));
    ctx.strokeText(wt.word, xCursor, yDraw);

    ctx.fillStyle = isActive && styleMode !== 'clean-outline' ? settings.capHighlightColor || '#FACC15' : '#FFFFFF';
    ctx.fillText(wt.word, xCursor, yDraw);
    ctx.restore();

    xCursor += ww + spaceW;
  });

  ctx.restore();
  return { activeWord: activeWordDebug };
}

const _vignetteCache = new Map<string, HTMLCanvasElement | OffscreenCanvas>();

export function getCachedVignetteCanvas(w: number, h: number): HTMLCanvasElement | OffscreenCanvas {
  const key = `${w}x${h}`;
  let c = _vignetteCache.get(key);
  if (!c) {
    if (typeof OffscreenCanvas !== 'undefined') {
      c = new OffscreenCanvas(w, h);
    } else if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
      const el = document.createElement('canvas');
      el.width = w;
      el.height = h;
      c = el;
    } else {
      // Node/test fallback: opaque stub so drawImage still has a source
      c = { width: w, height: h, getContext: () => null } as unknown as HTMLCanvasElement;
      _vignetteCache.set(key, c);
      return c;
    }
    const vctx = c.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
    if (vctx) {
      const grad = vctx.createRadialGradient(w * 0.5, h * 0.5, w * 0.28, w * 0.5, h * 0.5, w * 0.62);
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(1, 'rgba(0,0,0,0.42)');
      vctx.fillStyle = grad;
      vctx.fillRect(0, 0, w, h);
    }
    _vignetteCache.set(key, c);
  }
  return c;
}

/** Test helper. */
export function __clearVignetteCache(): void {
  _vignetteCache.clear();
}

/**
 * Compatibility wrapper — new free-transform painter lives in gfxDraw.ts.
 * Accepts optional selection chrome.
 */
export function drawMotionOverlays(
  ctx: CanvasRenderingContext2D,
  overlays: Overlay[],
  enabled: boolean,
  t: number,
  w: number,
  h: number,
  options: GfxDrawOptions = {},
): void {
  drawGfxOverlays(ctx, overlays, enabled, t, w, h, options);
}

export interface StudioFrameResult {
  idx: number;
  clip: ClipWithMedia | null;
  activeWord: string | null;
}

export function renderStudioFrame(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  t: number,
  clips: ClipWithMedia[],
  settings: RenderSettings,
  opts: { isExport?: boolean; isRendering?: boolean } = {},
): StudioFrameResult {
  const isExport = Boolean(opts.isExport);
  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = '#0B0F17';
  ctx.fillRect(0, 0, w, h);

  if (clips.length === 0) {
    ctx.save();
    ctx.fillStyle = '#0F172A';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#F59E0B';
    ctx.font = `800 ${h < w ? 54 : 44}px Inter, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText('INK EXPLAINER STUDIO', w * 0.5, h * 0.34);
    ctx.fillStyle = '#94A3B8';
    ctx.font = `500 ${h < w ? 24 : 23}px Inter, sans-serif`;
    ctx.fillText('Load a project to begin', w * 0.5, h * 0.5);
    ctx.restore();
    return { idx: 0, clip: null, activeWord: null };
  }

  const idx = findClipIndexAtTime(clips, t);
  const clip = clips[idx];
  const clipDur = Math.max(0.1, clip.end - clip.start);
  const localP = (t - clip.start) / clipDur;

  const transDur = resolveTransDur(clip.transDur, settings.transDuration || 0.28, clip.transition);
  const elapsedInClip = t - clip.start;
  const inTransition =
    idx > 0 && transDur > 0 && elapsedInClip >= 0 && elapsedInClip < transDur && clip.transition !== 'cut';

  if (inTransition) {
    const prevClip = clips[idx - 1];
    const tp = transDur > 0 ? elapsedInClip / transDur : 1;
    paintTransition(clip.transition, {
      ctx,
      w,
      h,
      p: tp,
      drawPrev: (c) => drawSingleClipWithMotion(c, prevClip, 1.0, t, w, h, settings),
      drawNext: (c) => drawSingleClipWithMotion(c, clip, localP, t, w, h, settings),
    });
  } else {
    drawSingleClipWithMotion(ctx, clip, localP, t, w, h, settings);
  }

  if (settings.vignette) {
    const vig = getCachedVignetteCanvas(w, h);
    ctx.drawImage(vig as CanvasImageSource, 0, 0);
  }

  drawMotionOverlays(ctx, settings.overlays, settings.overlaysEnabled, t, w, h, {
    selectedId: settings.selectedOverlayId ?? null,
    isExport,
    isPlaying: settings.isPlaying,
    customThemes: settings.customThemes,
    animPreview: settings.gfxAnimPreview ?? null,
  });

  const { activeWord } = drawStyledCaptions(ctx, clips, t, w, h, settings);

  // Preview-only YouTube Shorts safe-zone guides (never during export)
  if (!isExport && !opts.isRendering && settings.aspectRatio === '9:16') {
    ctx.save();
    ctx.fillStyle = 'rgba(244, 63, 94, 0.14)';
    ctx.strokeStyle = 'rgba(244, 63, 94, 0.65)';
    ctx.lineWidth = 3;
    ctx.setLineDash([12, 8]);
    const botY = h * 0.75;
    ctx.fillRect(0, botY, w, h - botY);
    ctx.beginPath();
    ctx.moveTo(0, botY);
    ctx.lineTo(w, botY);
    ctx.stroke();
    const rightX = w * 0.82;
    ctx.fillRect(rightX, h * 0.38, w - rightX, h * 0.37);
    ctx.strokeRect(rightX, h * 0.38, w - rightX, h * 0.37);
    const topH = h * 0.08;
    ctx.fillRect(0, 0, w, topH);
    ctx.beginPath();
    ctx.moveTo(0, topH);
    ctx.lineTo(w, topH);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(255, 228, 230, 0.9)';
    ctx.font = '700 22px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('YOUTUBE SHORTS UI ZONE (KEEP TEXT ABOVE)', w * 0.5, botY + 42);
    ctx.restore();
  }

  return { idx, clip, activeWord };
}

/**
 * Adapter for PreviewEngine.setFrameRenderer.
 * Reads clips + settings from a getter so the engine stays store-agnostic.
 */
export function createStudioFrameRenderer(get: () => {
  clips: ClipWithMedia[];
  settings: RenderSettings;
}): FrameRenderer {
  return (frame: FrameContext) => {
    const { clips, settings } = get();
    renderStudioFrame(frame.ctx, frame.w, frame.h, frame.t, clips, settings, {
      isExport: frame.isExport,
    });
  };
}

export { localProgress };
