/**
 * PreviewEngine — imperative canvas compositor & live audio/video clock coordinator.
 *
 * Contract: React owns the <canvas> element lifecycle only. The rAF loop, per-frame
 * drawing, live voiceover clock sync, live SFX scheduling, and video element playback
 * NEVER re-render React. UI reads live values via getEditorState(); HUD chrome that must
 * update with the playhead reads from engine.onFrame callbacks at a throttled rate.
 */

import type { Clip } from '../types/project';
import { findClipIndexAtTime, localProgress } from '../lib/timeline';
import type { EditorStore } from '../state/store';
import { getLiveVoiceoverTime, scheduleLiveSfxBetween } from './liveAudio';
import { syncVideoElements, withMediaEls } from './mediaElements';

export interface FrameContext {
  ctx: CanvasRenderingContext2D;
  w: number;
  h: number;
  t: number;
  clip: Clip | null;
  clipIndex: number;
  localP: number;
  isExport: boolean;
  isVertical: boolean;
}

export type FrameRenderer = (frame: FrameContext) => void;

export interface PreviewEngineOptions {
  canvas: HTMLCanvasElement;
  getState: () => EditorStore;
  /** Optional external clock (used by tests). Defaults to requestAnimationFrame. */
  now?: () => number;
  raf?: (cb: (ts: number) => void) => number;
  caf?: (id: number) => void;
}

const defaultRaf = (cb: (ts: number) => void) =>
  typeof requestAnimationFrame === 'function'
    ? requestAnimationFrame(cb)
    : (setTimeout(() => cb(Date.now()), 16) as unknown as number);
const defaultCaf = (id: number) => {
  if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(id);
  else clearTimeout(id as unknown as ReturnType<typeof setTimeout>);
};

export class PreviewEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private getState: () => EditorStore;
  private raf: (cb: (ts: number) => void) => number;
  private caf: (id: number) => void;

  private rafId: number | null = null;
  private lastTs: number | null = null;
  private frameRenderer: FrameRenderer;
  private disposed = false;

  /** Throttled HUD sink — called at most every `hudIntervalMs` while playing. */
  onFrame: ((info: { t: number; clipIndex: number; clip: Clip | null }) => void) | null = null;
  hudIntervalMs = 120;
  private lastHudTs = 0;

  constructor(opts: PreviewEngineOptions) {
    this.canvas = opts.canvas;
    const ctx = opts.canvas.getContext('2d');
    if (!ctx) throw new Error('PreviewEngine requires a 2d canvas context');
    this.ctx = ctx;
    this.getState = opts.getState;
    this.raf = opts.raf ?? defaultRaf;
    this.caf = opts.caf ?? defaultCaf;
    this.frameRenderer = drawPlaceholderFrame;
  }

  /** Plugs the full studio compositor. */
  setFrameRenderer(renderer: FrameRenderer): void {
    this.frameRenderer = renderer;
  }

  /** Match backing store to export/preview size without going through CSS layout. */
  setResolution(w: number, h: number): void {
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
    this.drawAt(this.getState().currentTime);
  }

  /** Draw one deterministic frame (preview path) + sync active video element. */
  drawAt(t: number): { clipIndex: number; clip: Clip | null } {
    const state = this.getState();
    const w = this.canvas.width;
    const h = this.canvas.height;
    const clipIndex = findClipIndexAtTime(state.clips, t);
    const clip = clipIndex >= 0 ? state.clips[clipIndex] : null;

    if (state.clips.length > 0) {
      syncVideoElements(withMediaEls(state.clips), t, {
        isPlaying: state.isPlaying,
        playbackRate: state.playbackRate,
        videoFitMode: state.videoFitMode,
        videoFoleyVolume: state.videoFoleyVolume,
        transDuration: state.transDuration,
      });
    }

    this.frameRenderer({
      ctx: this.ctx,
      w,
      h,
      t,
      clip,
      clipIndex,
      localP: clip ? localProgress(clip, t) : 0,
      isExport: false,
      isVertical: h > w,
    });

    this.emitHud(t, clipIndex, clip, !state.isPlaying);
    return { clipIndex, clip };
  }

  /** Start the playback loop. Safe to call when already running. */
  start(): void {
    if (this.disposed || this.rafId !== null) return;
    this.lastTs = null;
    const tick = (ts: number) => {
      if (this.disposed) return;
      const state = this.getState();
      if (!state.isPlaying) {
        this.rafId = null;
        this.lastTs = null;
        return;
      }
      if (this.lastTs === null) this.lastTs = ts;
      const dt = Math.max(0, (ts - this.lastTs) / 1000);
      this.lastTs = ts;

      const prevT = state.currentTime;
      const voTime = getLiveVoiceoverTime();
      const next = voTime !== null ? voTime : prevT + dt * state.playbackRate;

      scheduleLiveSfxBetween(prevT, next, state.sfxCues ?? [], {
        sfxEnabled: state.sfxEnabled ?? true,
        sfxMasterGain: state.sfxMasterGain ?? 1.4,
      });

      const total = Math.max(0, state.totalDuration);
      const setPlayhead = state.setPlayheadFromEngine ?? state.setCurrentTime;

      if (total > 0 && next >= total) {
        setPlayhead(total);
        state.pause();
        this.drawAt(total);
        this.emitHud(total, findClipIndexAtTime(state.clips, total), null, true);
        this.rafId = null;
        return;
      }
      setPlayhead(next);
      this.drawAt(next);
      this.rafId = this.raf(tick);
    };
    this.rafId = this.raf(tick);
  }

  /** Stop the loop (keeps last frame). */
  stop(): void {
    if (this.rafId !== null) {
      this.caf(this.rafId);
      this.rafId = null;
    }
    this.lastTs = null;
  }

  get isRunning(): boolean {
    return this.rafId !== null;
  }

  dispose(): void {
    this.stop();
    this.disposed = true;
    this.onFrame = null;
  }

  private emitHud(t: number, clipIndex: number, clip: Clip | null, force = false): void {
    if (!this.onFrame) return;
    const now = Date.now();
    if (!force && now - this.lastHudTs < this.hudIntervalMs) return;
    this.lastHudTs = now;
    this.onFrame({ t, clipIndex, clip });
  }
}

/**
 * Phase-1 placeholder compositor. Dark stage + clip identity + motion/transition
 * chips + safe-zone guides. Replaced in PreviewCanvas by the full studio compositor.
 */
export function drawPlaceholderFrame(frame: FrameContext): void {
  const { ctx, w, h, t, clip, isVertical } = frame;
  ctx.save();
  ctx.clearRect(0, 0, w, h);

  // Stage
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, '#141B2D');
  grad.addColorStop(1, '#0B0F17');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  if (!clip) {
    ctx.fillStyle = '#F59E0B';
    ctx.font = `800 ${Math.round(Math.min(w, h) * 0.06)}px Inter, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText('INK EXPLAINER STUDIO', w * 0.5, h * 0.42);
    ctx.fillStyle = '#94A3B8';
    ctx.font = `500 ${Math.round(Math.min(w, h) * 0.032)}px Inter, system-ui, sans-serif`;
    ctx.fillText('Load a project or paste a script preset', w * 0.5, h * 0.5);
    ctx.restore();
    return;
  }

  // Clip stage panel
  const pad = Math.round(Math.min(w, h) * 0.06);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
  ctx.lineWidth = 2;
  roundRect(ctx, pad, pad, w - pad * 2, h - pad * 2, Math.round(pad * 0.35));
  ctx.fill();
  ctx.stroke();

  // Accent bar scales with local progress (Ken Burns stand-in)
  const barW = (w - pad * 2) * Math.max(0.08, frame.localP);
  ctx.fillStyle = '#E8B949';
  ctx.fillRect(pad, pad, barW, Math.max(6, Math.round(h * 0.012)));

  const titleSize = Math.round(Math.min(w, h) * (isVertical ? 0.055 : 0.07));
  ctx.fillStyle = '#F8FAFC';
  ctx.font = `800 ${titleSize}px Inter, system-ui, sans-serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText(clip.id, pad * 1.5, pad * 1.7, w - pad * 3);

  ctx.fillStyle = '#E8B949';
  ctx.font = `700 ${Math.round(titleSize * 0.55)}px Inter, system-ui, sans-serif`;
  ctx.fillText(clip.label || clip.archetype, pad * 1.5, pad * 1.7 + titleSize * 1.25, w - pad * 3);

  ctx.fillStyle = '#CBD5E1';
  ctx.font = `500 ${Math.round(titleSize * 0.42)}px Inter, system-ui, sans-serif`;
  wrapText(ctx, clip.text, pad * 1.5, pad * 1.7 + titleSize * 2.1, w - pad * 3, titleSize * 0.55, 4);

  // Motion / transition chips
  const chipY = h - pad * 1.9;
  drawChip(ctx, clip.motion, pad * 1.5, chipY, '#38BDF8', titleSize * 0.38);
  drawChip(ctx, clip.transition, pad * 1.5 + titleSize * 3.2, chipY, '#A78BFA', titleSize * 0.38);

  // Timecode
  ctx.fillStyle = '#64748B';
  ctx.font = `600 ${Math.round(titleSize * 0.36)}px ui-monospace, monospace`;
  ctx.textAlign = 'right';
  ctx.fillText(formatClock(t), w - pad * 1.5, chipY + titleSize * 0.35);

  // 9:16 safe-zone guides (preview only)
  if (isVertical) {
    ctx.save();
    ctx.fillStyle = 'rgba(244, 63, 94, 0.10)';
    ctx.strokeStyle = 'rgba(244, 63, 94, 0.5)';
    ctx.lineWidth = 2;
    ctx.setLineDash([10, 8]);
    const botY = h * 0.75;
    ctx.fillRect(0, botY, w, h - botY);
    ctx.strokeRect(w * 0.82, h * 0.38, w * 0.18, h * 0.37);
    ctx.restore();
  }

  ctx.restore();
}

function drawChip(
  ctx: CanvasRenderingContext2D,
  label: string,
  x: number,
  y: number,
  color: string,
  fontSize: number,
): void {
  ctx.save();
  ctx.font = `700 ${fontSize}px Inter, system-ui, sans-serif`;
  const textW = ctx.measureText(label).width;
  const padX = fontSize * 0.7;
  const padY = fontSize * 0.45;
  ctx.fillStyle = color + '33';
  ctx.strokeStyle = color + '88';
  ctx.lineWidth = 1.5;
  roundRect(ctx, x, y, textW + padX * 2, fontSize + padY * 2, fontSize * 0.5);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x + padX, y + fontSize * 0.5 + padY);
  ctx.restore();
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxLines: number,
): void {
  const words = text.split(/\s+/);
  let line = '';
  let lineNo = 0;
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && line) {
      ctx.fillText(line, x, y + lineNo * lineHeight);
      lineNo += 1;
      if (lineNo >= maxLines) return;
      line = word;
    } else {
      line = test;
    }
  }
  if (line && lineNo < maxLines) ctx.fillText(line, x, y + lineNo * lineHeight);
}

function roundRect(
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

function formatClock(t: number): string {
  const s = Math.max(0, t);
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  const cs = Math.floor((s % 1) * 100);
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}
