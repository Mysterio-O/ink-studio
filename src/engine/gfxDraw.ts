/**
 * GFX overlay painter — free-transform aware (normalized x/y/w/h).
 * Supports card shapes + extended type set + theme palette + color overrides.
 */

import type { Overlay, GfxCardShape } from '../types/project';
import { easeOutCubic } from '../lib/timeline';
import {
  GFX_ACCENTS,
  gfxRoundRect,
  handleRects,
  resolveGfxBox,
  type ResolvedGfxBox,
} from './gfxLayout';
import { getTheme, type ThemePalette } from './gfxThemes';

export interface GfxDrawOptions {
  selectedId?: string | null;
  isExport?: boolean;
  handleSize?: number;
  customThemes?: Parameters<typeof getTheme>[1];
}

function resolvePalette(ov: Overlay, customThemes?: GfxDrawOptions['customThemes']): ThemePalette {
  const theme = ov.themeId
    ? getTheme(ov.themeId, customThemes ?? [])
    : ov.theme === 'parchment'
      ? getTheme('parchment')
      : getTheme('ink-dark');
  const base = theme.palette;
  return {
    ...base,
    bg: ov.colors?.bg ?? base.bg,
    text: ov.colors?.text ?? base.text,
    accent: ov.colors?.accent ?? base.accent,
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
  for (let i = 0; i < 8; i++) {
    const tw = ctx.measureText(text).width;
    if (tw <= maxW || px <= 10) break;
    px = Math.max(10, px * 0.9);
    ctx.font = `${weight} ${px}px ${font}, sans-serif`;
  }
  return px;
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

function drawTypeContent(
  ctx: CanvasRenderingContext2D,
  ov: Overlay,
  box: ResolvedGfxBox,
  palette: ThemePalette,
  elapsed: number,
  inP: number,
): void {
  const pad = Math.max(10, Math.min(box.w, box.h) * 0.12);
  const title = String(ov.title || '');
  const sub = String(ov.subtitle || '');
  const badge = String(ov.badge || '');
  const font = palette.font || 'Inter';
  const ink = palette.text;
  const mute = palette.muted;
  const accent = palette.accent;

  ctx.save();
  traceGfxShape(ctx, box, ov.shape ?? 'rounded-rect', palette.radius ?? 10);
  ctx.clip();
  ctx.textBaseline = 'top';
  ctx.textAlign = 'left';

  const drawTitle = (maxH: number, weight = 800, color = ink) => {
    const px = fitFont(ctx, title, box.w - pad * 2, maxH, weight, font);
    ctx.font = `${weight} ${px}px ${font}, sans-serif`;
    ctx.fillStyle = color;
    ctx.fillText(title, box.x + pad, box.y + pad * 0.65, box.w - pad * 2);
    return px;
  };
  const drawSub = (y: number, maxH: number) => {
    if (!sub) return;
    const px = fitFont(ctx, sub, box.w - pad * 2, maxH, 500, font);
    ctx.font = `500 ${px}px ${font}, sans-serif`;
    ctx.fillStyle = mute;
    ctx.fillText(sub, box.x + pad, y, box.w - pad * 2);
  };

  switch (ov.type) {
    case 'stat': {
      const accentBar = Math.max(4, box.w * 0.02);
      ctx.fillStyle = accent;
      ctx.fillRect(box.x, box.y, accentBar, box.h * inP);
      drawTitle(box.h * 0.42, 800, ink);
      if (sub) {
        const subPx = fitFont(ctx, sub.toUpperCase(), box.w - pad * 2.2, box.h * 0.18, 600, font);
        ctx.font = `600 ${subPx}px ${font}, sans-serif`;
        ctx.fillStyle = accent;
        ctx.fillText(sub.toUpperCase(), box.x + pad + accentBar, box.y + box.h - pad * 0.7 - subPx, box.w - pad * 2.2);
      }
      break;
    }
    case 'dateline': {
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.arc(box.x + pad * 0.7, box.y + box.h * 0.35, Math.max(3, box.h * 0.07), 0, Math.PI * 2);
      ctx.fill();
      ctx.fillRect(box.x, box.y + box.h - 3, box.w * inP, 3);
      const titlePx = fitFont(ctx, title.toUpperCase(), box.w - pad * 2.4, box.h * 0.28, 700, font);
      ctx.font = `700 ${titlePx}px ${font}, sans-serif`;
      ctx.fillStyle = ink;
      ctx.fillText(title.toUpperCase(), box.x + pad * 1.5, box.y + pad * 0.55, box.w - pad * 2.4);
      drawSub(box.y + box.h * 0.55, box.h * 0.22);
      break;
    }
    case 'chapter': {
      const ruleW = Math.min(box.w * 0.7, box.w * inP);
      ctx.fillStyle = accent;
      ctx.fillRect(box.x + (box.w - ruleW) * 0.5, box.y + box.h * 0.42, ruleW, 2.5);
      ctx.textAlign = 'center';
      const tPx = fitFont(ctx, title.toUpperCase(), box.w - pad * 2, box.h * 0.18, 700, font);
      ctx.font = `700 ${tPx}px ${font}, sans-serif`;
      ctx.fillStyle = accent;
      ctx.fillText(title.toUpperCase(), box.x + box.w * 0.5, box.y + box.h * 0.18, box.w - pad * 2);
      if (sub) {
        const sPx = fitFont(ctx, sub.toUpperCase(), box.w - pad * 2, box.h * 0.28, 800, font);
        ctx.font = `800 ${sPx}px ${font}, sans-serif`;
        ctx.fillStyle = ink;
        ctx.fillText(sub.toUpperCase(), box.x + box.w * 0.5, box.y + box.h * 0.55, box.w - pad * 2);
      }
      break;
    }
    case 'source': {
      ctx.fillStyle = accent;
      ctx.fillRect(box.x, box.y, Math.max(3, box.w * 0.015), box.h);
      const label = title.toUpperCase().startsWith('SOURCE')
        ? title.toUpperCase()
        : `SOURCE · ${title.toUpperCase()}`;
      const px = fitFont(ctx, label, box.w - pad * 1.8, box.h * 0.42, 600, font);
      ctx.font = `600 ${px}px ${font}, sans-serif`;
      ctx.fillStyle = ink;
      ctx.fillText(label, box.x + pad, box.y + (box.h - px) * 0.5, box.w - pad * 1.8);
      break;
    }
    case 'callout': {
      const hlP = easeOutCubic((elapsed - 0.12) / 0.4);
      const hlW = (box.w - pad * 2) * Math.max(0, Math.min(1, hlP));
      ctx.fillStyle = accent;
      ctx.fillRect(box.x + pad, box.y + pad * 0.6, hlW, box.h * 0.38);
      const titlePx = fitFont(ctx, title, box.w - pad * 2.2, box.h * 0.36, 800, font);
      ctx.font = `800 ${titlePx}px ${font}, sans-serif`;
      ctx.fillStyle = hlP > 0.35 ? '#121416' : ink;
      ctx.fillText(title, box.x + pad * 1.2, box.y + pad * 0.7, box.w - pad * 2.2);
      drawSub(box.y + box.h * 0.58, box.h * 0.18);
      break;
    }
    case 'compare': {
      ctx.fillStyle = accent;
      ctx.fillRect(box.x, box.y, Math.max(4, box.w * 0.012), box.h);
      const titlePx = fitFont(ctx, title, box.w - pad * 2.4, box.h * 0.36, 800, font);
      ctx.font = `800 ${titlePx}px ${font}, sans-serif`;
      ctx.fillStyle = ink;
      ctx.fillText(title, box.x + pad, box.y + pad * 0.55, box.w - pad * 2.4);
      if (badge) {
        const bPx = fitFont(ctx, badge, box.w * 0.3, box.h * 0.28, 800, font);
        const bw = ctx.measureText(badge).width + bPx * 0.8;
        const bx = box.x + box.w - pad - bw;
        ctx.fillStyle = accent;
        gfxRoundRect(ctx, bx, box.y + pad * 0.5, bw, bPx * 1.4, 4);
        ctx.fill();
        ctx.font = `800 ${bPx}px ${font}, sans-serif`;
        ctx.fillStyle = '#121416';
        ctx.fillText(badge, bx + bPx * 0.4, box.y + pad * 0.5 + bPx * 0.2, bw - bPx * 0.5);
      }
      drawSub(box.y + box.h * 0.62, box.h * 0.2);
      break;
    }
    case 'lower-third': {
      const accentBar = Math.max(3, box.w * 0.012);
      ctx.fillStyle = accent;
      ctx.fillRect(box.x, box.y, accentBar, box.h);
      drawTitle(box.h * 0.38, 800);
      drawSub(box.y + box.h * 0.52, box.h * 0.22);
      break;
    }
    case 'quote': {
      ctx.fillStyle = accent;
      ctx.font = `800 ${Math.round(box.h * 0.45)}px Georgia, serif`;
      ctx.fillText('“', box.x + pad * 0.5, box.y + pad * 0.2);
      const titlePx = fitFont(ctx, title, box.w - pad * 2.2, box.h * 0.32, 600, font);
      ctx.font = `600 italic ${titlePx}px ${font}, sans-serif`;
      ctx.fillStyle = ink;
      ctx.fillText(title, box.x + pad * 1.3, box.y + pad * 0.8, box.w - pad * 2.2);
      drawSub(box.y + box.h * 0.62, box.h * 0.18);
      break;
    }
    case 'bullets': {
      const items = [title, sub, badge].filter(Boolean);
      const rowH = box.h / Math.max(1, items.length);
      items.forEach((line, i) => {
        const y = box.y + rowH * i + rowH * 0.25;
        ctx.fillStyle = accent;
        ctx.beginPath();
        ctx.arc(box.x + pad, y + rowH * 0.25, Math.max(3, rowH * 0.1), 0, Math.PI * 2);
        ctx.fill();
        const px = fitFont(ctx, line, box.w - pad * 2.4, rowH * 0.35, 600, font);
        ctx.font = `600 ${px}px ${font}, sans-serif`;
        ctx.fillStyle = i === 0 ? ink : mute;
        ctx.fillText(line, box.x + pad * 1.6, y, box.w - pad * 2.4);
      });
      break;
    }
    case 'stat-row': {
      const cols = [title, sub, badge].filter(Boolean);
      const colW = box.w / Math.max(1, cols.length);
      cols.forEach((val, i) => {
        const cx = box.x + colW * i + colW * 0.5;
        ctx.textAlign = 'center';
        const px = fitFont(ctx, val, colW * 0.85, box.h * 0.38, 800, font);
        ctx.font = `800 ${px}px ${font}, sans-serif`;
        ctx.fillStyle = i === 1 ? accent : ink;
        ctx.fillText(val, cx, box.y + box.h * 0.28, colW * 0.85);
        if (i < cols.length - 1) {
          ctx.fillStyle = palette.border;
          ctx.fillRect(box.x + colW * (i + 1), box.y + box.h * 0.2, 1, box.h * 0.6);
        }
      });
      ctx.textAlign = 'left';
      break;
    }
    case 'logo-bug': {
      const side = Math.min(box.w, box.h);
      ctx.fillStyle = accent;
      gfxRoundRect(ctx, box.x + pad * 0.4, box.y + (box.h - side * 0.7) / 2, side * 0.7, side * 0.7, 8);
      ctx.fill();
      const letter = (title || 'N').slice(0, 1).toUpperCase();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `800 ${Math.round(side * 0.35)}px ${font}, sans-serif`;
      ctx.fillStyle = '#111';
      ctx.fillText(letter, box.x + pad * 0.4 + side * 0.35, box.y + box.h * 0.5);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      if (sub) {
        const px = fitFont(ctx, sub, box.w - side, box.h * 0.28, 700, font);
        ctx.font = `700 ${px}px ${font}, sans-serif`;
        ctx.fillStyle = ink;
        ctx.fillText(sub, box.x + side + pad * 0.6, box.y + (box.h - px) * 0.5, box.w - side - pad);
      }
      break;
    }
    case 'progress': {
      drawTitle(box.h * 0.32, 700);
      const pct = Math.max(0, Math.min(1, (Number(badge) || inP)));
      const barY = box.y + box.h * 0.62;
      const barH = Math.max(6, box.h * 0.16);
      ctx.fillStyle = palette.border;
      gfxRoundRect(ctx, box.x + pad, barY, box.w - pad * 2, barH, barH / 2);
      ctx.fill();
      ctx.fillStyle = accent;
      gfxRoundRect(ctx, box.x + pad, barY, (box.w - pad * 2) * pct, barH, barH / 2);
      ctx.fill();
      break;
    }
    case 'countdown': {
      ctx.textAlign = 'center';
      const px = fitFont(ctx, title || '3', box.w * 0.7, box.h * 0.55, 800, font);
      ctx.font = `800 ${px}px ${font}, sans-serif`;
      ctx.fillStyle = accent;
      ctx.fillText(title || '3', box.x + box.w * 0.5, box.y + box.h * 0.15, box.w * 0.8);
      if (sub) {
        const sPx = fitFont(ctx, sub, box.w * 0.85, box.h * 0.2, 700, font);
        ctx.font = `700 ${sPx}px ${font}, sans-serif`;
        ctx.fillStyle = ink;
        ctx.fillText(sub, box.x + box.w * 0.5, box.y + box.h * 0.68, box.w * 0.85);
      }
      ctx.textAlign = 'left';
      break;
    }
    case 'timeline-pin': {
      const pinR = Math.max(4, box.h * 0.11);
      const pinCx = box.x + pad + pinR;
      const pinCy = box.y + box.h * 0.5;
      const textX = pinCx + pinR + Math.max(12, pad * 0.9);
      const textMaxW = Math.max(24, box.x + box.w - pad - textX);

      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.arc(pinCx, pinCy, pinR, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillRect(box.x, box.y + box.h - 3, box.w * inP, 3);

      const tPx = fitFont(ctx, title, textMaxW, box.h * 0.3, 800, font);
      ctx.font = `800 ${tPx}px ${font}, sans-serif`;
      ctx.fillStyle = ink;
      ctx.fillText(title, textX, box.y + pad * 0.65, textMaxW);

      if (sub) {
        const sPx = fitFont(ctx, sub, textMaxW, box.h * 0.22, 500, font);
        ctx.font = `500 ${sPx}px ${font}, sans-serif`;
        ctx.fillStyle = mute;
        ctx.fillText(sub, textX, box.y + box.h * 0.54, textMaxW);
      }
      break;
    }
    default: {
      drawTitle(box.h * 0.4, 800);
      drawSub(box.y + box.h * 0.55, box.h * 0.28);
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

    if (!visible && !(isSelected && !options.isExport)) continue;
    if (ov.enabled === false && !isSelected) continue;

    const box = resolveGfxBox(ov, w, h);
    const palette = resolvePalette(ov, options.customThemes);
    const shape = ov.shape ?? 'rounded-rect';

    if (visible && ov.enabled !== false) {
      const elapsed = t - startT;
      const remain = endT - t;
      const inP = easeOutCubic(elapsed / Math.min(0.38, dur * 0.25));
      const outP = easeOutCubic(remain / Math.min(0.32, dur * 0.22));
      const alpha = Math.min(inP, outP);

      ctx.save();
      ctx.globalAlpha = alpha;
      drawGfxCardShell(ctx, box, palette, shape);
      drawTypeContent(ctx, ov, box, palette, elapsed, inP);
      ctx.restore();
    }

    if (isSelected && !options.isExport) {
      drawSelectionChrome(ctx, box, options.handleSize ?? 10);
    }
  }
}

/** Re-export accents for existing tests/callers. */
export { GFX_ACCENTS };
