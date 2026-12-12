import { describe, expect, it } from 'vitest';
import {
  computeMotionTransform,
  defaultRenderSettings,
  drawMotionOverlays,
  drawStyledCaptions,
  gfxRoundRect,
  GFX_ACCENTS,
  renderStudioFrame,
  type ClipWithMedia,
} from '../render';
import type { Overlay } from '../../types/project';

function mockCtx() {
  const calls: Array<{ op: string; args: unknown[] }> = [];
  const record =
    (op: string) =>
    (...args: unknown[]) => {
      calls.push({ op, args });
    };
  const ctx = {
    save: record('save'),
    restore: record('restore'),
    clearRect: record('clearRect'),
    fillRect: record('fillRect'),
    strokeRect: record('strokeRect'),
    fillText: record('fillText'),
    strokeText: record('strokeText'),
    fill: record('fill'),
    stroke: record('stroke'),
    beginPath: record('beginPath'),
    closePath: record('closePath'),
    moveTo: record('moveTo'),
    lineTo: record('lineTo'),
    arc: record('arc'),
    arcTo: record('arcTo'),
    ellipse: record('ellipse'),
    quadraticCurveTo: record('quadraticCurveTo'),
    translate: record('translate'),
    scale: record('scale'),
    rotate: record('rotate'),
    clip: record('clip'),
    setLineDash: record('setLineDash'),
    drawImage: record('drawImage'),
    measureText: (t: string) => ({ width: String(t).length * 8 }),
    createLinearGradient: () => ({ addColorStop: record('addColorStop') }),
    createRadialGradient: () => ({ addColorStop: record('addColorStop') }),
    shadowColor: '',
    shadowBlur: 0,
    shadowOffsetY: 0,
    globalAlpha: 1,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    miterLimit: 10,
    lineDashOffset: 0,
    font: '',
    textAlign: 'left',
    textBaseline: 'top',
    roundRect: record('roundRect'),
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls };
}

function makeClip(partial: Partial<ClipWithMedia> & { start: number; end: number }): ClipWithMedia {
  return {
    index: 1,
    id: 'IMG-001',
    isHybridVid: false,
    archetype: 'SCENE',
    text: 'hello world',
    motion: 'zoom-in',
    transition: 'cut',
    label: 'LABEL',
    ...partial,
  };
}

const settings = defaultRenderSettings();

describe('computeMotionTransform', () => {
  it('zoom-in scales up over progress', () => {
    const a = computeMotionTransform('zoom-in', 0, 0, 1, 1920, { zoomIntensity: 0.1, cameraFloat: false });
    const b = computeMotionTransform('zoom-in', 1, 0, 1, 1920, { zoomIntensity: 0.1, cameraFloat: false });
    expect(a.scale).toBeCloseTo(1.0);
    expect(b.scale).toBeCloseTo(1.1);
  });

  it('zoom-out scales down over progress', () => {
    const a = computeMotionTransform('zoom-out', 0, 0, 1, 1920, { zoomIntensity: 0.1, cameraFloat: false });
    const b = computeMotionTransform('zoom-out', 1, 0, 1, 1920, { zoomIntensity: 0.1, cameraFloat: false });
    expect(a.scale).toBeCloseTo(1.1);
    expect(b.scale).toBeCloseTo(1.0);
  });

  it('pan-right moves leftward (negative tx) then eases right', () => {
    const start = computeMotionTransform('pan-right', 0, 0, 1, 1000, { zoomIntensity: 0.1, cameraFloat: false });
    const mid = computeMotionTransform('pan-right', 0.5, 0, 1, 1000, { zoomIntensity: 0.1, cameraFloat: false });
    const end = computeMotionTransform('pan-right', 1, 0, 1, 1000, { zoomIntensity: 0.1, cameraFloat: false });
    expect(start.tx).toBeLessThan(0);
    expect(Math.abs(mid.tx)).toBeLessThan(Math.abs(start.tx));
    expect(end.tx).toBeGreaterThan(start.tx);
  });

  it('camera float adds a small wobble', () => {
    const withFloat = computeMotionTransform('zoom-in', 0.5, 1, 3, 1920, {
      zoomIntensity: 0.1,
      cameraFloat: true,
    });
    const without = computeMotionTransform('zoom-in', 0.5, 1, 3, 1920, {
      zoomIntensity: 0.1,
      cameraFloat: false,
    });
    expect(withFloat.scale).toBeGreaterThan(without.scale);
    expect(withFloat.tx).not.toBe(without.tx);
  });
});

describe('gfxRoundRect', () => {
  it('emits a closed path', () => {
    const { calls, ctx } = mockCtx();
    gfxRoundRect(ctx, 0, 0, 100, 50, 8);
    const ops = calls.map((c) => c.op);
    expect(ops).toContain('beginPath');
    expect(ops).toContain('closePath');
    expect(ops).toContain('arcTo');
  });
});

describe('renderStudioFrame', () => {
  it('draws empty state without clips', () => {
    const { calls, ctx } = mockCtx();
    const result = renderStudioFrame(ctx, 640, 360, 0, [], settings);
    expect(result.clip).toBeNull();
    expect(calls.some((c) => c.op === 'fillText' && String(c.args[0]).includes('INK EXPLAINER'))).toBe(true);
  });

  it('draws a clip with motion + vignette + captions', () => {
    const { calls, ctx } = mockCtx();
    const clips: ClipWithMedia[] = [
      makeClip({
        start: 0,
        end: 10,
        captionChunks: [
          {
            start: 0,
            end: 5,
            words: [
              { word: 'hello', start: 0, end: 2.5 },
              { word: 'world', start: 2.5, end: 5 },
            ],
          },
        ],
      }),
    ];
    const result = renderStudioFrame(ctx, 640, 360, 1, clips, settings);
    expect(result.idx).toBe(0);
    expect(result.clip?.id).toBe('IMG-001');
    // vignette is drawn via drawImage
    expect(calls.some((c) => c.op === 'drawImage')).toBe(true);
    // caption words rendered
    const texts = calls.filter((c) => c.op === 'fillText' || c.op === 'strokeText').map((c) => String(c.args[0]));
    expect(texts).toContain('hello');
    expect(texts).toContain('world');
  });

  it('renders dissolve transition by drawing the previous clip', () => {
    const { calls, ctx } = mockCtx();
    const clips: ClipWithMedia[] = [
      makeClip({ index: 1, id: 'IMG-001', start: 0, end: 5, motion: 'static-pop' }),
      makeClip({
        index: 2,
        id: 'IMG-002',
        start: 5,
        end: 10,
        transition: 'dissolve',
        motion: 'zoom-in',
      }),
    ];
    renderStudioFrame(ctx, 640, 360, 5.1, clips, { ...settings, transDuration: 0.5, vignette: false });
    // both clip badge labels should appear (current + previous under dissolve)
    const texts = calls.filter((c) => c.op === 'fillText').map((c) => String(c.args[0]));
    expect(texts.some((t) => t.includes('IMG-002'))).toBe(true);
    expect(texts.some((t) => t.includes('IMG-001'))).toBe(true);
  });

  it('draws GFX overlays only inside their time window', () => {
    const overlays: Overlay[] = [
      {
        id: 'GFX-001',
        type: 'stat',
        title: '$725M',
        subtitle: 'SOLD',
        badge: '',
        position: 'top-left',
        accent: 'gold',
        theme: 'dark',
        clipId: 'IMG-001',
        start: 2,
        duration: 2,
        offsetSec: 0,
        enabled: true,
      },
    ];

    const inside = mockCtx();
    drawMotionOverlays(inside.ctx, overlays, true, 3, 1920, 1080);
    const insideTexts = inside.calls.filter((c) => c.op === 'fillText').map((c) => String(c.args[0]));
    expect(insideTexts).toContain('$725M');

    const outside = mockCtx();
    drawMotionOverlays(outside.ctx, overlays, true, 10, 1920, 1080);
    expect(outside.calls.filter((c) => c.op === 'fillText').map((c) => String(c.args[0]))).not.toContain('$725M');

    const disabled = mockCtx();
    drawMotionOverlays(disabled.ctx, overlays, false, 3, 1920, 1080);
    expect(disabled.calls.filter((c) => c.op === 'fillText')).toHaveLength(0);
  });

  it('drawStyledCaptions highlights the active word', () => {
    const { calls, ctx } = mockCtx();
    const clips: ClipWithMedia[] = [
      makeClip({
        start: 0,
        end: 4,
        captionChunks: [
          {
            start: 0,
            end: 4,
            words: [
              { word: 'alpha', start: 0, end: 2 },
              { word: 'beta', start: 2, end: 4 },
            ],
          },
        ],
      }),
    ];
    const result = drawStyledCaptions(ctx, clips, 3, 1920, 1080, settings);
    expect(result.activeWord).toBe('beta');
    expect(calls.some((c) => c.op === 'fillText' && c.args[0] === 'beta')).toBe(true);
    expect(calls.some((c) => c.op === 'fillText' && c.args[0] === 'alpha')).toBe(true);
  });

  it('keyframes override preset Ken Burns motion and cameraFloat instead of stacking', () => {
    const { calls, ctx } = mockCtx();
    const clips: ClipWithMedia[] = [
      makeClip({
        start: 0,
        end: 4,
        motion: 'zoom-in',
        useKeyframes: true,
        keyframes: [
          { id: 'kf-1', t: 0, easing: 'linear', props: { scale: 1.2, x: 0.1, y: -0.05 } },
          { id: 'kf-2', t: 4, easing: 'linear', props: { scale: 1.6, x: 0.1, y: -0.05 } },
        ],
      }),
    ];
    renderStudioFrame(ctx, 1000, 500, 2, clips, {
      ...settings,
      zoomIntensity: 0.2,
      cameraFloat: true,
      vignette: false,
      captionsEnabled: false,
      overlaysEnabled: false,
    });
    const firstScale = calls.find((c) => c.op === 'scale');
    const firstTranslate = calls.find((c) => c.op === 'translate');
    // At t=2 (midpoint), scale must be exactly 1.4 (not multiplied by zoom-in * cameraFloat)
    expect(firstScale?.args[0]).toBeCloseTo(1.4, 5);
    expect(firstScale?.args[1]).toBeCloseTo(1.4, 5);
    // tx = 0.1 * 1000 * 0.5 = 50 -> translateX = 500 + 50 = 550; ty = -0.05 * 500 * 0.5 = -12.5 -> 250 - 12.5 = 237.5
    expect(firstTranslate?.args[0]).toBeCloseTo(550, 5);
    expect(firstTranslate?.args[1]).toBeCloseTo(237.5, 5);
  });
});

describe('GFX_ACCENTS', () => {
  it('exposes the four accent colors', () => {
    expect(Object.keys(GFX_ACCENTS).sort()).toEqual(['cyan', 'emerald', 'gold', 'red']);
    expect(GFX_ACCENTS.gold).toMatch(/^#/);
  });
});

describe('createStudioFrameRenderer adapter shape', () => {
  it('is re-exported and usable as a FrameRenderer', async () => {
    const { createStudioFrameRenderer } = await import('../render');
    const { ctx, calls } = mockCtx();
    const renderer = createStudioFrameRenderer(() => ({
      clips: [makeClip({ start: 0, end: 5 })],
      settings,
    }));
    renderer({
      ctx,
      w: 640,
      h: 360,
      t: 1,
      clip: null,
      clipIndex: -1,
      localP: 0,
      isExport: false,
      isVertical: false,
    });
    expect(calls.some((c) => c.op === 'fillText')).toBe(true);
  });
});
