/**
 * GFX overlay painter — free-transform aware (normalized x/y/w/h).
 * Supports card shapes + extended type set + theme palette + color overrides
 * + Card Entry/Exit & Staggered Inner-Element animations.
 */

import type { Overlay, GfxCardShape, GfxInnerAnim } from '../types/project';
import {
  GFX_ACCENTS,
  gfxRoundRect,
  handleRects,
  resolveGfxBox,
  type ResolvedGfxBox,
} from './gfxLayout';
import { getTheme, type ThemePalette } from './gfxThemes';
import {
  SETTLED_INNER_PROGRESS,
  computeCardAnimTransform,
  computeInnerElementTransform,
  computeInnerElementsState,
  easeOutBack,
  formatInnerAnimatedText,
  resolveOverlayAnim,
  type CardAnimTransform,
  type InnerElementsProgress,
} from './gfxAnim';

export interface GfxAnimPreviewState {
  overlayId: string;
  elapsedSec: number;
  virtualDurSec: number;
}

export interface GfxDrawOptions {
  selectedId?: string | null;
  isExport?: boolean;
  isPlaying?: boolean;
  handleSize?: number;
  customThemes?: Parameters<typeof getTheme>[1];
  animPreview?: GfxAnimPreviewState | null;
}

/**
 * Single source of truth for resolving an overlay's active color/font palette.
 * Shared by canvas rendering and the GFX inspector's Color pickers.
 */
export function resolveOverlayPalette(
  ov: Overlay,
  customThemes?: GfxDrawOptions['customThemes'],
): ThemePalette {
  const theme = ov.themeId
    ? getTheme(ov.themeId, customThemes ?? [])
    : ov.theme === 'parchment'
      ? getTheme('parchment')
      : getTheme('ink-dark');
  const base = theme.palette;
  const legacyPresetAccent = !ov.themeId && ov.accent ? GFX_ACCENTS[ov.accent] : undefined;
  return {
    ...base,
    bg: ov.colors?.bg ?? base.bg,
    text: ov.colors?.text ?? base.text,
    accent: ov.colors?.accent ?? legacyPresetAccent ?? base.accent,
    border: ov.colors?.border ?? base.border,
    muted: base.muted,
    font: base.font,
    radius: base.radius,
  };
}

function fitFont(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxW: number,
  startPx: number,
  weight = 800,
  font = 'Inter',
): number {
  let px = startPx;
  ctx.font = `${weight} ${px}px ${font}, sans-serif`;
  const sample = text || 'M';
  for (let i = 0; i < 8; i++) {
    const tw = ctx.measureText(sample).width;
    if (tw <= maxW || px <= 10) break;
    px = Math.max(10, px * 0.9);
    ctx.font = `${weight} ${px}px ${font}, sans-serif`;
  }
  return px;
}

function clipRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x, y + h);
  ctx.closePath();
  ctx.clip();
}

/** Shape-path helper (does not fill/stroke). */
export function traceGfxShape(
  ctx: CanvasRenderingContext2D,
  box: ResolvedGfxBox,
  shape: GfxCardShape,
  radius = 10,
): void {
  const { x, y, w, h } = box;
  ctx.beginPath();
  switch (shape) {
    case 'pill': {
      const r = Math.min(w, h) / 2;
      gfxRoundRect(ctx, x, y, w, h, r);
      break;
    }
    case 'circle': {
      const r = Math.min(w, h) / 2;
      ctx.ellipse(x + w / 2, y + h / 2, r, r, 0, 0, Math.PI * 2);
      break;
    }
    case 'banner': {
      const notch = Math.min(h * 0.35, w * 0.06);
      ctx.moveTo(x, y);
      ctx.lineTo(x + w - notch, y);
      ctx.lineTo(x + w, y + h / 2);
      ctx.lineTo(x + w - notch, y + h);
      ctx.lineTo(x, y + h);
      ctx.closePath();
      break;
    }
    case 'notched': {
      const n = Math.min(w, h) * 0.12;
      ctx.moveTo(x + n, y);
      ctx.lineTo(x + w, y);
      ctx.lineTo(x + w, y + h - n);
      ctx.lineTo(x + w - n, y + h);
      ctx.lineTo(x, y + h);
      ctx.lineTo(x, y + n);
      ctx.closePath();
      break;
    }
    case 'glass': {
      gfxRoundRect(ctx, x, y, w, h, radius * 1.2);
      break;
    }
    case 'outline':
    case 'stamp':
    case 'rounded-rect':
    default: {
      gfxRoundRect(ctx, x, y, w, h, shape === 'stamp' ? 2 : radius);
      break;
    }
  }
}

export function drawGfxCardShell(
  ctx: CanvasRenderingContext2D,
  box: ResolvedGfxBox,
  palette: ThemePalette,
  shape: GfxCardShape = 'rounded-rect',
): void {
  const radius = palette.radius ?? 10;
  ctx.save();
  if (shape === 'glass') {
    ctx.shadowColor = 'rgba(0,0,0,0.35)';
    ctx.shadowBlur = 22;
    ctx.shadowOffsetY = 8;
    ctx.fillStyle = palette.bg;
    traceGfxShape(ctx, box, shape, radius);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  } else if (shape === 'outline') {
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 2.5;
    traceGfxShape(ctx, box, shape, radius);
    ctx.stroke();
    ctx.fillStyle = palette.bg;
    traceGfxShape(ctx, box, shape, radius);
    ctx.fill();
  } else if (shape === 'stamp') {
    ctx.fillStyle = palette.bg;
    traceGfxShape(ctx, box, shape, 2);
    ctx.fill();
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 3;
    ctx.setLineDash([6, 4]);
    traceGfxShape(ctx, box, shape, 2);
    ctx.stroke();
    ctx.setLineDash([]);
  } else {
    ctx.shadowColor = 'rgba(0,0,0,0.4)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 6;
    ctx.fillStyle = palette.bg;
    traceGfxShape(ctx, box, shape, radius);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.strokeStyle = palette.border;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  ctx.restore();
}

function withInnerLayer(
  ctx: CanvasRenderingContext2D,
  box: ResolvedGfxBox,
  band: { x: number; y: number; w: number; h: number },
  p: number,
  mode: GfxInnerAnim,
  hasNumericCounter: boolean,
  drawFn: () => void,
): void {
  const tr = computeInnerElementTransform(p, mode, box.h, hasNumericCounter);
  if (tr.alpha <= 0.001) return;
  if (tr.wipeRatio !== null && tr.wipeRatio <= 0.001) return;

  ctx.save();
  ctx.globalAlpha *= tr.alpha;
  if (tr.wipeRatio !== null && tr.wipeRatio < 0.999) {
    clipRectPath(ctx, band.x, band.y, Math.max(1, band.w * tr.wipeRatio), band.h);
  }
  if (tr.ty !== 0 || tr.scale !== 1) {
    const cx = band.x + band.w * 0.5;
    const cy = band.y + band.h * 0.5;
    ctx.translate(cx, cy + tr.ty);
    if (tr.scale !== 1) ctx.scale(tr.scale, tr.scale);
    ctx.translate(-cx, -cy);
  }
  drawFn();
  ctx.restore();
}

function drawTypeContent(
  ctx: CanvasRenderingContext2D,
  ov: Overlay,
  box: ResolvedGfxBox,
  palette: ThemePalette,
  inner: InnerElementsProgress,
): void {
  const pad = Math.max(10, Math.min(box.w, box.h) * 0.12);
  const rawTitle = String(ov.title || '');
  const rawSub = String(ov.subtitle || '');
  const rawBadge = String(ov.badge || '');
  const font = palette.font || 'Inter';
  const ink = palette.text;
  const mute = palette.muted;
  const accent = palette.accent;
  const mode = inner.mode;

  const titleHasNum = /\d/.test(rawTitle);
  const badgeHasNum = /\d/.test(rawBadge);

  ctx.save();
  traceGfxShape(ctx, box, ov.shape ?? 'rounded-rect', palette.radius ?? 10);
  ctx.clip();
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';

  const drawTitle = (maxH: number, weight = 800, color = ink, allowCounter = true) => {
    const px = fitFont(ctx, rawTitle, box.w - pad * 2, maxH, weight, font);
    const display = formatInnerAnimatedText(rawTitle, inner.el1P, mode, allowCounter);
    const y = box.y + pad * 0.65;
    withInnerLayer(
      ctx,
      box,
      { x: box.x + pad * 0.5, y: box.y, w: box.w - pad, h: Math.min(box.h, px * 1.65 + pad) },
      inner.el1P,
      mode,
      allowCounter && titleHasNum,
      () => {
        ctx.font = `${weight} ${px}px ${font}, sans-serif`;
        ctx.fillStyle = color;
        ctx.fillText(display, box.x + pad, y, box.w - pad * 2);
      },
    );
    return px;
  };

  const drawSub = (y: number, maxH: number) => {
    if (!rawSub) return;
    const px = fitFont(ctx, rawSub, box.w - pad * 2, maxH, 500, font);
    const display = formatInnerAnimatedText(rawSub, inner.el2P, mode, false);
    withInnerLayer(
      ctx,
      box,
      { x: box.x + pad * 0.5, y: Math.max(box.y, y - px * 0.2), w: box.w - pad, h: px * 1.6 + pad * 0.5 },
      inner.el2P,
      mode,
      false,
      () => {
        ctx.font = `500 ${px}px ${font}, sans-serif`;
        ctx.fillStyle = mute;
        ctx.fillText(display, box.x + pad, y, box.w - pad * 2);
      },
    );
  };

  switch (ov.type) {
    case 'stat': {
      const accentBar = Math.max(4, box.w * 0.02);
      ctx.fillStyle = accent;
      ctx.fillRect(box.x, box.y, accentBar, box.h * inner.accentP);
      drawTitle(box.h * 0.42, 800, ink, true);
      if (rawSub) {
        const subUpper = rawSub.toUpperCase();
        const subPx = fitFont(ctx, subUpper, box.w - pad * 2.2, box.h * 0.18, 600, font);
        const displaySub = formatInnerAnimatedText(subUpper, inner.el2P, mode, false);
        const sy = box.y + box.h - pad * 0.7 - subPx;
        withInnerLayer(
          ctx,
          box,
          { x: box.x + pad, y: sy - subPx * 0.2, w: box.w - pad * 1.5, h: subPx * 1.6 },
          inner.el2P,
          mode,
          false,
          () => {
            ctx.font = `600 ${subPx}px ${font}, sans-serif`;
            ctx.fillStyle = accent;
            ctx.fillText(displaySub, box.x + pad + accentBar, sy, box.w - pad * 2.2);
          },
        );
      }
      break;
    }
    case 'dateline': {
      const dotR = Math.max(3, box.h * 0.07) * Math.max(0, easeOutBack(inner.accentP, 1.4));
      if (dotR > 0.2) {
        ctx.fillStyle = accent;
        ctx.beginPath();
        ctx.arc(box.x + pad * 0.7, box.y + box.h * 0.35, dotR, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = accent;
      ctx.fillRect(box.x, box.y + box.h - 3, box.w * inner.accentP, 3);

      const titleUpper = rawTitle.toUpperCase();
      const titlePx = fitFont(ctx, titleUpper, box.w - pad * 2.4, box.h * 0.28, 700, font);
      const displayTitle = formatInnerAnimatedText(titleUpper, inner.el1P, mode, true);
      withInnerLayer(
        ctx,
        box,
        { x: box.x + pad, y: box.y, w: box.w - pad * 1.5, h: box.h * 0.55 },
        inner.el1P,
        mode,
        titleHasNum,
        () => {
          ctx.font = `700 ${titlePx}px ${font}, sans-serif`;
          ctx.fillStyle = ink;
          ctx.fillText(displayTitle, box.x + pad * 1.5, box.y + pad * 0.55, box.w - pad * 2.4);
        },
      );
      drawSub(box.y + box.h * 0.55, box.h * 0.22);
      break;
    }
    case 'chapter': {
      const ruleW = box.w * 0.7 * inner.accentP;
      ctx.fillStyle = accent;
      ctx.fillRect(box.x + (box.w - ruleW) * 0.5, box.y + box.h * 0.42, ruleW, 2.5);
      ctx.textAlign = 'center';

      const titleUpper = rawTitle.toUpperCase();
      const tPx = fitFont(ctx, titleUpper, box.w - pad * 2, box.h * 0.18, 700, font);
      const displayTitle = formatInnerAnimatedText(titleUpper, inner.el1P, mode, false);
      withInnerLayer(
        ctx,
        box,
        { x: box.x + pad, y: box.y, w: box.w - pad * 2, h: box.h * 0.44 },
        inner.el1P,
        mode,
        false,
        () => {
          ctx.textAlign = 'center';
          ctx.font = `700 ${tPx}px ${font}, sans-serif`;
          ctx.fillStyle = accent;
          ctx.fillText(displayTitle, box.x + box.w * 0.5, box.y + box.h * 0.18, box.w - pad * 2);
        },
      );

      if (rawSub) {
        const subUpper = rawSub.toUpperCase();
        const sPx = fitFont(ctx, subUpper, box.w - pad * 2, box.h * 0.28, 800, font);
        const displaySub = formatInnerAnimatedText(subUpper, inner.el2P, mode, false);
        withInnerLayer(
          ctx,
          box,
          { x: box.x + pad, y: box.y + box.h * 0.45, w: box.w - pad * 2, h: box.h * 0.5 },
          inner.el2P,
          mode,
          false,
          () => {
            ctx.textAlign = 'center';
            ctx.font = `800 ${sPx}px ${font}, sans-serif`;
            ctx.fillStyle = ink;
            ctx.fillText(displaySub, box.x + box.w * 0.5, box.y + box.h * 0.55, box.w - pad * 2);
          },
        );
      }
      ctx.textAlign = 'left';
      break;
    }
    case 'source': {
      ctx.fillStyle = accent;
      ctx.fillRect(box.x, box.y, Math.max(3, box.w * 0.015), box.h * inner.accentP);
      const fullLabel = rawTitle.toUpperCase().startsWith('SOURCE')
        ? rawTitle.toUpperCase()
        : `SOURCE · ${rawTitle.toUpperCase()}`;
      const px = fitFont(ctx, fullLabel, box.w - pad * 1.8, box.h * 0.42, 600, font);
      const displayLabel = formatInnerAnimatedText(fullLabel, inner.el1P, mode, false);
      withInnerLayer(
        ctx,
        box,
        { x: box.x + pad * 0.6, y: box.y, w: box.w - pad, h: box.h },
        inner.el1P,
        mode,
        false,
        () => {
          ctx.font = `600 ${px}px ${font}, sans-serif`;
          ctx.fillStyle = ink;
          ctx.fillText(displayLabel, box.x + pad, box.y + (box.h - px) * 0.5, box.w - pad * 1.8);
        },
      );
      break;
    }
    case 'callout': {
      const hlP = inner.accentP;
      const hlW = (box.w - pad * 2) * Math.max(0, Math.min(1, hlP));
      ctx.fillStyle = accent;
      ctx.fillRect(box.x + pad, box.y + pad * 0.6, hlW, box.h * 0.38);
      const titlePx = fitFont(ctx, rawTitle, box.w - pad * 2.2, box.h * 0.36, 800, font);
      const displayTitle = formatInnerAnimatedText(rawTitle, inner.el1P, mode, true);
      withInnerLayer(
        ctx,
        box,
        { x: box.x + pad, y: box.y + pad * 0.3, w: box.w - pad * 2, h: box.h * 0.5 },
        inner.el1P,
        mode,
        titleHasNum,
        () => {
          ctx.font = `800 ${titlePx}px ${font}, sans-serif`;
          ctx.fillStyle = hlP > 0.35 ? '#121416' : ink;
          ctx.fillText(displayTitle, box.x + pad * 1.2, box.y + pad * 0.7, box.w - pad * 2.2);
        },
      );
      drawSub(box.y + box.h * 0.58, box.h * 0.18);
      break;
    }
    case 'compare': {
      ctx.fillStyle = accent;
      ctx.fillRect(box.x, box.y, Math.max(4, box.w * 0.012), box.h * inner.accentP);
      const titlePx = fitFont(ctx, rawTitle, box.w - pad * 2.4, box.h * 0.36, 800, font);
      const displayTitle = formatInnerAnimatedText(rawTitle, inner.el1P, mode, true);
      withInnerLayer(
        ctx,
        box,
        { x: box.x + pad * 0.6, y: box.y, w: box.w - pad * 1.4, h: box.h * 0.6 },
        inner.el1P,
        mode,
        titleHasNum,
        () => {
          ctx.font = `800 ${titlePx}px ${font}, sans-serif`;
          ctx.fillStyle = ink;
          ctx.fillText(displayTitle, box.x + pad, box.y + pad * 0.55, box.w - pad * 2.4);
        },
      );
      if (rawBadge) {
        const bPx = fitFont(ctx, rawBadge, box.w * 0.3, box.h * 0.28, 800, font);
        const bw = ctx.measureText(rawBadge).width + bPx * 0.8;
        const bx = box.x + box.w - pad - bw;
        const by = box.y + pad * 0.5;
        const bh = bPx * 1.4;
        const displayBadge = formatInnerAnimatedText(rawBadge, inner.el2P, mode, true);
        withInnerLayer(
          ctx,
          box,
          { x: bx - 4, y: by - 4, w: bw + 8, h: bh + 8 },
          inner.el2P,
          mode === 'counter-roll' ? 'stagger-pop' : mode,
          badgeHasNum,
          () => {
            ctx.fillStyle = accent;
            gfxRoundRect(ctx, bx, by, bw, bh, 4);
            ctx.fill();
            ctx.font = `800 ${bPx}px ${font}, sans-serif`;
            ctx.fillStyle = '#121416';
            ctx.fillText(displayBadge, bx + bPx * 0.4, by + bPx * 0.2, bw - bPx * 0.5);
          },
        );
      }
      if (rawSub) {
        const subP = rawBadge ? inner.el3P : inner.el2P;
        const px = fitFont(ctx, rawSub, box.w - pad * 2, box.h * 0.2, 500, font);
        const displaySub = formatInnerAnimatedText(rawSub, subP, mode, false);
        const sy = box.y + box.h * 0.62;
        withInnerLayer(
          ctx,
          box,
          { x: box.x + pad * 0.5, y: sy - px * 0.2, w: box.w - pad, h: px * 1.6 },
          subP,
          mode,
          false,
          () => {
            ctx.font = `500 ${px}px ${font}, sans-serif`;
            ctx.fillStyle = mute;
            ctx.fillText(displaySub, box.x + pad, sy, box.w - pad * 2);
          },
        );
      }
      break;
    }
    case 'lower-third': {
      const accentBar = Math.max(3, box.w * 0.012);
      ctx.fillStyle = accent;
      ctx.fillRect(box.x, box.y, accentBar, box.h * inner.accentP);
      drawTitle(box.h * 0.38, 800, ink, true);
      drawSub(box.y + box.h * 0.52, box.h * 0.22);
      break;
    }
    case 'quote': {
      withInnerLayer(
        ctx,
        box,
        { x: box.x, y: box.y, w: pad * 2, h: box.h * 0.6 },
        inner.accentP,
        'stagger-pop',
        false,
        () => {
          ctx.fillStyle = accent;
          ctx.font = `800 ${Math.round(box.h * 0.45)}px Georgia, serif`;
          ctx.fillText('“', box.x + pad * 0.5, box.y + pad * 0.2);
        },
      );
      const titlePx = fitFont(ctx, rawTitle, box.w - pad * 2.2, box.h * 0.32, 600, font);
      const displayTitle = formatInnerAnimatedText(rawTitle, inner.el1P, mode, false);
      withInnerLayer(
        ctx,
        box,
        { x: box.x + pad, y: box.y + pad * 0.4, w: box.w - pad * 1.5, h: box.h * 0.52 },
        inner.el1P,
        mode,
        false,
        () => {
          ctx.font = `600 italic ${titlePx}px ${font}, sans-serif`;
          ctx.fillStyle = ink;
          ctx.fillText(displayTitle, box.x + pad * 1.3, box.y + pad * 0.8, box.w - pad * 2.2);
        },
      );
      drawSub(box.y + box.h * 0.62, box.h * 0.18);
      break;
    }
    case 'bullets': {
      const items = [rawTitle, rawSub, rawBadge].filter(Boolean);
      const rowH = box.h / Math.max(1, items.length);
      const itemProgress = [inner.el1P, inner.el2P, inner.el3P];
      items.forEach((line, i) => {
        const y = box.y + rowH * i + rowH * 0.25;
        const p = itemProgress[i] ?? inner.el3P;
        const hasNum = /\d/.test(line);
        const displayLine = formatInnerAnimatedText(line, p, mode, true);
        withInnerLayer(
          ctx,
          box,
          { x: box.x + pad * 0.5, y: box.y + rowH * i, w: box.w - pad, h: rowH },
          p,
          mode,
          hasNum,
          () => {
            ctx.fillStyle = accent;
            ctx.beginPath();
            ctx.arc(box.x + pad, y + rowH * 0.25, Math.max(3, rowH * 0.1), 0, Math.PI * 2);
            ctx.fill();
            const px = fitFont(ctx, line, box.w - pad * 2.4, rowH * 0.35, 600, font);
            ctx.font = `600 ${px}px ${font}, sans-serif`;
            ctx.fillStyle = i === 0 ? ink : mute;
            ctx.fillText(displayLine, box.x + pad * 1.6, y, box.w - pad * 2.4);
          },
        );
      });
      break;
    }
    case 'stat-row': {
      const cols = [rawTitle, rawSub, rawBadge].filter(Boolean);
      const colW = box.w / Math.max(1, cols.length);
      const colProgress = [inner.el1P, inner.el2P, inner.el3P];
      cols.forEach((val, i) => {
        const cx = box.x + colW * i + colW * 0.5;
        const p = colProgress[i] ?? inner.el3P;
        const hasNum = /\d/.test(val);
        const displayVal = formatInnerAnimatedText(val, p, mode, true);
        withInnerLayer(
          ctx,
          box,
          { x: box.x + colW * i, y: box.y, w: colW, h: box.h },
          p,
          mode,
          hasNum,
          () => {
            ctx.textAlign = 'center';
            const px = fitFont(ctx, val, colW * 0.85, box.h * 0.38, 800, font);
            ctx.font = `800 ${px}px ${font}, sans-serif`;
            ctx.fillStyle = i === 1 ? accent : ink;
            ctx.fillText(displayVal, cx, box.y + box.h * 0.28, colW * 0.85);
          },
        );
        if (i < cols.length - 1) {
          ctx.fillStyle = palette.border;
          ctx.fillRect(
            box.x + colW * (i + 1),
            box.y + box.h * (0.5 - 0.3 * inner.accentP),
            1,
            box.h * 0.6 * inner.accentP,
          );
        }
      });
      ctx.textAlign = 'left';
      break;
    }
    case 'logo-bug': {
      const side = Math.min(box.w, box.h);
      const tileX = box.x + pad * 0.4;
      const tileY = box.y + (box.h - side * 0.7) / 2;
      const tileS = side * 0.7;
      withInnerLayer(
        ctx,
        box,
        { x: tileX, y: tileY, w: tileS, h: tileS },
        inner.accentP,
        'stagger-pop',
        false,
        () => {
          ctx.fillStyle = accent;
          gfxRoundRect(ctx, tileX, tileY, tileS, tileS, 8);
          ctx.fill();
          const letter = (rawTitle || 'N').slice(0, 1).toUpperCase();
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.font = `800 ${Math.round(side * 0.35)}px ${font}, sans-serif`;
          ctx.fillStyle = '#111';
          ctx.fillText(letter, tileX + side * 0.35, box.y + box.h * 0.5);
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
        },
      );
      if (rawSub) {
        const px = fitFont(ctx, rawSub, box.w - side, box.h * 0.28, 700, font);
        const displaySub = formatInnerAnimatedText(rawSub, inner.el2P, mode, false);
        const sx = box.x + side + pad * 0.6;
        const sy = box.y + (box.h - px) * 0.5;
        withInnerLayer(
          ctx,
          box,
          { x: sx - 4, y: box.y, w: Math.max(20, box.w - side), h: box.h },
          inner.el2P,
          mode,
          false,
          () => {
            ctx.font = `700 ${px}px ${font}, sans-serif`;
            ctx.fillStyle = ink;
            ctx.fillText(displaySub, sx, sy, box.w - side - pad);
          },
        );
      }
      break;
    }
    case 'progress': {
      drawTitle(box.h * 0.32, 700, ink, true);
      const parsedPct = Number(rawBadge);
      const targetPct =
        rawBadge.trim() !== '' && Number.isFinite(parsedPct)
          ? Math.max(0, Math.min(1, parsedPct > 1 ? parsedPct / 100 : parsedPct))
          : 0.75;
      const animatedPct = targetPct * inner.accentP;
      const barY = box.y + box.h * 0.62;
      const barH = Math.max(6, box.h * 0.16);
      const barW = Math.max(12, box.w - pad * 2);
      ctx.fillStyle = palette.border;
      gfxRoundRect(ctx, box.x + pad, barY, barW, barH, barH / 2);
      ctx.fill();
      if (animatedPct > 0.005) {
        ctx.fillStyle = accent;
        gfxRoundRect(ctx, box.x + pad, barY, Math.max(barH, barW * animatedPct), barH, barH / 2);
        ctx.fill();
      }
      break;
    }
    case 'countdown': {
      const val = rawTitle || '3';
      const px = fitFont(ctx, val, box.w * 0.7, box.h * 0.55, 800, font);
      const displayVal = formatInnerAnimatedText(val, inner.el1P, mode, true);
      withInnerLayer(
        ctx,
        box,
        { x: box.x, y: box.y, w: box.w, h: box.h * 0.68 },
        inner.el1P,
        mode === 'counter-roll' ? 'stagger-pop' : mode,
        /\d/.test(val),
        () => {
          ctx.textAlign = 'center';
          ctx.font = `800 ${px}px ${font}, sans-serif`;
          ctx.fillStyle = accent;
          ctx.fillText(displayVal, box.x + box.w * 0.5, box.y + box.h * 0.15, box.w * 0.8);
        },
      );
      if (rawSub) {
        const sPx = fitFont(ctx, rawSub, box.w * 0.85, box.h * 0.2, 700, font);
        const displaySub = formatInnerAnimatedText(rawSub, inner.el2P, mode, false);
        withInnerLayer(
          ctx,
          box,
          { x: box.x, y: box.y + box.h * 0.62, w: box.w, h: box.h * 0.36 },
          inner.el2P,
          mode,
          false,
          () => {
            ctx.textAlign = 'center';
            ctx.font = `700 ${sPx}px ${font}, sans-serif`;
            ctx.fillStyle = ink;
            ctx.fillText(displaySub, box.x + box.w * 0.5, box.y + box.h * 0.68, box.w * 0.85);
          },
        );
      }
      ctx.textAlign = 'left';
      break;
    }
    case 'timeline-pin': {
      const basePinR = Math.max(4, box.h * 0.11);
      const pinR = basePinR * Math.max(0, easeOutBack(inner.accentP, 1.4));
      const pinCx = box.x + pad + basePinR;
      const pinCy = box.y + box.h * 0.5;
      const textX = pinCx + basePinR + Math.max(12, pad * 0.9);
      const textMaxW = Math.max(24, box.x + box.w - pad - textX);

      if (pinR > 0.2) {
        ctx.fillStyle = accent;
        ctx.beginPath();
        ctx.arc(pinCx, pinCy, pinR, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = accent;
      ctx.fillRect(box.x, box.y + box.h - 3, box.w * inner.accentP, 3);

      const tPx = fitFont(ctx, rawTitle, textMaxW, box.h * 0.3, 800, font);
      const displayTitle = formatInnerAnimatedText(rawTitle, inner.el1P, mode, true);
      withInnerLayer(
        ctx,
        box,
        { x: textX - 4, y: box.y, w: textMaxW + 8, h: box.h * 0.54 },
        inner.el1P,
        mode,
        titleHasNum,
        () => {
          ctx.font = `800 ${tPx}px ${font}, sans-serif`;
          ctx.fillStyle = ink;
          ctx.fillText(displayTitle, textX, box.y + pad * 0.65, textMaxW);
        },
      );

      if (rawSub) {
        const sPx = fitFont(ctx, rawSub, textMaxW, box.h * 0.22, 500, font);
        const displaySub = formatInnerAnimatedText(rawSub, inner.el2P, mode, false);
        const sy = box.y + box.h * 0.54;
        withInnerLayer(
          ctx,
          box,
          { x: textX - 4, y: sy - 4, w: textMaxW + 8, h: box.h * 0.44 },
          inner.el2P,
          mode,
          false,
          () => {
            ctx.font = `500 ${sPx}px ${font}, sans-serif`;
            ctx.fillStyle = mute;
            ctx.fillText(displaySub, textX, sy, textMaxW);
          },
        );
      }
      break;
    }
    default: {
      drawTitle(box.h * 0.4, 800, ink, true);
      drawSub(box.y + box.h * 0.55, box.h * 0.28);
    }
  }

  ctx.restore();
}

function drawAnimatedOverlayCard(
  ctx: CanvasRenderingContext2D,
  ov: Overlay,
  box: ResolvedGfxBox,
  palette: ThemePalette,
  shape: GfxCardShape,
  cardAnim: CardAnimTransform,
  innerAnim: InnerElementsProgress,
  opacityMultiplier = 1,
): void {
  const alpha = cardAnim.alpha * opacityMultiplier;
  if (alpha <= 0.001) return;
  if (cardAnim.clipNorm && (cardAnim.clipNorm.w <= 0.001 || cardAnim.clipNorm.h <= 0.001)) {
    return;
  }

  ctx.save();
  ctx.globalAlpha = alpha;

  if (cardAnim.clipNorm) {
    // Pad slightly so borders/shadows on unclipped edges stay crisp
    const padClip = 26;
    const cx = box.x - padClip + (box.w + padClip * 2) * cardAnim.clipNorm.x;
    const cy = box.y - padClip + (box.h + padClip * 2) * cardAnim.clipNorm.y;
    const cw = (box.w + padClip * 2) * cardAnim.clipNorm.w;
    const ch = (box.h + padClip * 2) * cardAnim.clipNorm.h;
    clipRectPath(ctx, cx, cy, cw, ch);
  }

  const centerX = box.x + box.w * 0.5;
  const centerY = box.y + box.h * 0.5;
  const hasSpatial =
    cardAnim.tx !== 0 ||
    cardAnim.ty !== 0 ||
    cardAnim.scaleX !== 1 ||
    cardAnim.scaleY !== 1 ||
    cardAnim.skewX !== 0 ||
    cardAnim.skewY !== 0;

  if (hasSpatial) {
    ctx.translate(centerX + cardAnim.tx, centerY + cardAnim.ty);
    if (
      (cardAnim.skewX !== 0 || cardAnim.skewY !== 0) &&
      typeof (ctx as CanvasRenderingContext2D & { transform?: unknown }).transform === 'function'
    ) {
      ctx.transform(1, cardAnim.skewY, cardAnim.skewX, 1, 0, 0);
    }
    if (cardAnim.scaleX !== 1 || cardAnim.scaleY !== 1) {
      ctx.scale(cardAnim.scaleX, cardAnim.scaleY);
    }
    ctx.translate(-centerX, -centerY);
  }

  if (cardAnim.blurPx > 0.1 && 'filter' in ctx) {
    try {
      ctx.filter = `blur(${cardAnim.blurPx.toFixed(1)}px)`;
    } catch {
      /* headless canvas fallback */
    }
  }

  drawGfxCardShell(ctx, box, palette, shape);
  drawTypeContent(ctx, ov, box, palette, innerAnim);

  if (cardAnim.blurPx > 0.1 && 'filter' in ctx) {
    try {
      ctx.filter = 'none';
    } catch {
      /* noop */
    }
  }

  // Deterministic chromatic slice accents during glitch-snap transition
  if (cardAnim.glitchSlices.length > 0) {
    for (const slice of cardAnim.glitchSlices) {
      const sy = box.y + box.h * slice.yNorm;
      const sh = Math.max(4, box.h * slice.hNorm);
      ctx.fillStyle =
        slice.tint === 'cyan' ? 'rgba(34, 211, 238, 0.28)' : 'rgba(244, 63, 94, 0.28)';
      ctx.fillRect(box.x + slice.dxPx, sy, box.w, sh);
    }
  }

  ctx.restore();
}

export function drawSelectionChrome(
  ctx: CanvasRenderingContext2D,
  box: ResolvedGfxBox,
  handleSize = 10,
): void {
  ctx.save();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.95)';
  ctx.lineWidth = 2;
  ctx.setLineDash([6, 4]);
  ctx.strokeRect(box.x, box.y, box.w, box.h);
  ctx.setLineDash([]);

  const rects = handleRects(box, handleSize);
  for (const id of Object.keys(rects) as (keyof typeof rects)[]) {
    const r = rects[id];
    ctx.fillStyle = '#38BDF8';
    ctx.fillRect(r.x, r.y, r.w, r.h);
    ctx.strokeStyle = '#0B0F17';
    ctx.lineWidth = 1;
    ctx.strokeRect(r.x, r.y, r.w, r.h);
  }
  ctx.restore();
}

export function drawGfxOverlays(
  ctx: CanvasRenderingContext2D,
  overlays: Overlay[],
  enabled: boolean,
  t: number,
  w: number,
  h: number,
  options: GfxDrawOptions = {},
): void {
  if (!enabled || !Array.isArray(overlays) || overlays.length === 0) return;

  for (const ov of overlays) {
    const startT = Math.max(0, (Number(ov.start) || 0) + (Number(ov.offsetSec) || 0));
    const dur = Math.max(0.6, Number(ov.duration) || 3.5);
    const endT = startT + dur;
    const isSelected = options.selectedId === ov.id;
    const visible = t >= startT && t <= endT;
    const isPreviewingThis =
      !options.isExport && options.animPreview != null && options.animPreview.overlayId === ov.id;

    if (!visible && !isPreviewingThis && !(isSelected && !options.isExport)) continue;
    if (ov.enabled === false && !isSelected && !isPreviewingThis) continue;

    const box = resolveGfxBox(ov, w, h);
    const palette = resolveOverlayPalette(ov, options.customThemes);
    const shape = ov.shape ?? 'rounded-rect';
    const anim = resolveOverlayAnim(ov);

    if (isPreviewingThis && options.animPreview) {
      const pElapsed = options.animPreview.elapsedSec;
      const pDur = options.animPreview.virtualDurSec;
      const cardTr = computeCardAnimTransform(pElapsed, pDur, anim, box);
      const innerSt = computeInnerElementsState(pElapsed, pDur, anim);
      drawAnimatedOverlayCard(ctx, ov, box, palette, shape, cardTr, innerSt, 1);
    } else if (isSelected && !options.isExport && !options.isPlaying) {
      // Settled 100% view while paused & editing so Type, Shape, Theme & Color edits are always visible
      const settledCard: CardAnimTransform = {
        phase: 'hold',
        rawP: 1,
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
      const settledInner: InnerElementsProgress = {
        ...SETTLED_INNER_PROGRESS,
        mode: anim.inner,
      };
      const dimMult = !visible || ov.enabled === false ? 0.82 : 1;
      drawAnimatedOverlayCard(ctx, ov, box, palette, shape, settledCard, settledInner, dimMult);
    } else if (visible && ov.enabled !== false) {
      const elapsed = t - startT;
      const cardTr = computeCardAnimTransform(elapsed, dur, anim, box);
      const innerSt = computeInnerElementsState(elapsed, dur, anim);
      drawAnimatedOverlayCard(ctx, ov, box, palette, shape, cardTr, innerSt, 1);
    }

    if (isSelected && !options.isExport) {
      drawSelectionChrome(ctx, box, options.handleSize ?? 10);
    }
  }
}

/** Re-export accents for existing tests/callers. */
export { GFX_ACCENTS };
