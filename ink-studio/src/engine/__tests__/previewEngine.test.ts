import { describe, expect, it, vi } from 'vitest';
import { PreviewEngine, drawPlaceholderFrame } from '../previewEngine';
import { useEditorStore, __clearHistory } from '../../state/store';
import type { Clip } from '../../types/project';
import type { EditorStore } from '../../state/store';

function makeClip(partial: Partial<Clip> & { start: number; end: number }): Clip {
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

function mockCanvas() {
  const calls: Array<{ op: string; args: unknown[] }> = [];
  const ctx = {
    save: () => calls.push({ op: 'save', args: [] }),
    restore: () => calls.push({ op: 'restore', args: [] }),
    clearRect: (...args: unknown[]) => calls.push({ op: 'clearRect', args }),
    fillRect: (...args: unknown[]) => calls.push({ op: 'fillRect', args }),
    strokeRect: (...args: unknown[]) => calls.push({ op: 'strokeRect', args }),
    fillText: (...args: unknown[]) => calls.push({ op: 'fillText', args }),
    fill: () => calls.push({ op: 'fill', args: [] }),
    stroke: () => calls.push({ op: 'stroke', args: [] }),
    beginPath: () => calls.push({ op: 'beginPath', args: [] }),
    closePath: () => calls.push({ op: 'closePath', args: [] }),
    moveTo: (...args: unknown[]) => calls.push({ op: 'moveTo', args }),
    arcTo: (...args: unknown[]) => calls.push({ op: 'arcTo', args }),
    lineTo: (...args: unknown[]) => calls.push({ op: 'lineTo', args }),
    setLineDash: (...args: unknown[]) => calls.push({ op: 'setLineDash', args }),
    measureText: (t: string) => ({ width: String(t).length * 8 }),
    createLinearGradient: () => ({ addColorStop: () => {} }),
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'top',
  };
  const canvas = {
    width: 640,
    height: 360,
    getContext: () => ctx,
  } as unknown as HTMLCanvasElement;
  return { canvas, calls, ctx };
}

function seedStore(clips: Clip[], totalDuration = 30) {
  __clearHistory();
  useEditorStore.getState().loadProject({
    studioVersion: '3.6.1',
    episodeId: 'IE-P',
    episodeTitle: 'Preview',
    aspectRatio: '16:9',
    totalDuration,
    captionOffsetSec: 0,
    trailingSilenceSec: 0.25,
    clips,
    sfxCues: [],
    overlays: [],
  });
  useEditorStore.getState().setCurrentTime(0);
  useEditorStore.getState().pause();
}

describe('drawPlaceholderFrame', () => {
  it('draws empty state when there is no clip', () => {
    const { ctx } = mockCanvas();
    drawPlaceholderFrame({
      ctx: ctx as unknown as CanvasRenderingContext2D,
      w: 640,
      h: 360,
      t: 0,
      clip: null,
      clipIndex: -1,
      localP: 0,
      isExport: false,
      isVertical: false,
    });
    // just ensure it does not throw
    expect(true).toBe(true);
  });

  it('draws clip identity and timecode', () => {
    const { calls, ctx } = mockCanvas();
    drawPlaceholderFrame({
      ctx: ctx as unknown as CanvasRenderingContext2D,
      w: 640,
      h: 360,
      t: 12.5,
      clip: makeClip({ start: 10, end: 20, id: 'VID-002', isHybridVid: true }),
      clipIndex: 1,
      localP: 0.25,
      isExport: false,
      isVertical: false,
    });
    const texts = calls.filter((c) => c.op === 'fillText').map((c) => String(c.args[0]));
    expect(texts.some((t) => t.includes('VID-002'))).toBe(true);
    expect(texts.some((t) => t.includes('LABEL'))).toBe(true);
    expect(texts.some((t) => t.includes('zoom-in'))).toBe(true);
    expect(texts.some((t) => t.includes('cut'))).toBe(true);
    expect(texts.some((t) => t.includes('00:12'))).toBe(true);
  });
});

describe('PreviewEngine', () => {
  it('draws via setFrameRenderer without touching React', () => {
    seedStore([makeClip({ start: 0, end: 10 })]);
    const { canvas, ctx, calls } = mockCanvas();
    const engine = new PreviewEngine({
      canvas,
      getState: () => useEditorStore.getState() as EditorStore,
    });

    const renderer = vi.fn((frame) => {
      frame.ctx.fillRect(0, 0, 10, 10);
    });
    engine.setFrameRenderer(renderer);

    const result = engine.drawAt(3);
    expect(renderer).toHaveBeenCalledTimes(1);
    expect(result.clipIndex).toBe(0);
    expect(result.clip?.id).toBe('IMG-001');
    expect(calls.some((c) => c.op === 'fillRect')).toBe(true);
    // default placeholder should NOT run once replaced
    expect(calls.some((c) => c.op === 'fillText' && String(c.args[0]).includes('INK EXPLAINER'))).toBe(false);
    void ctx;
  });

  it('advances playhead while running and stops at end of timeline', async () => {
    seedStore([makeClip({ start: 0, end: 0.1 })], 0.1);
    useEditorStore.getState().setPlaybackRate(1);
    useEditorStore.getState().setCurrentTime(0);
    useEditorStore.getState().play();

    const { canvas } = mockCanvas();
    const queue: Array<(ts: number) => void> = [];
    const engine = new PreviewEngine({
      canvas,
      getState: () => useEditorStore.getState() as EditorStore,
      raf: (cb) => {
        queue.push(cb);
        return queue.length;
      },
      caf: () => {
        queue.length = 0;
      },
    });

    engine.start();
    expect(engine.isRunning).toBe(true);

    // first tick: dt=0 → still near 0
    queue.shift()!(1000);
    // second tick: +0.2s → should hit the 0.1s end and pause
    queue.shift()!(1200);

    expect(useEditorStore.getState().currentTime).toBeCloseTo(0.1);
    expect(useEditorStore.getState().isPlaying).toBe(false);
    expect(engine.isRunning).toBe(false);
  });

  it('emits HUD updates', () => {
    seedStore([makeClip({ start: 0, end: 10, id: 'IMG-007' })]);
    const { canvas } = mockCanvas();
    const engine = new PreviewEngine({
      canvas,
      getState: () => useEditorStore.getState() as EditorStore,
    });
    const seen: Array<{ t: number; clipIndex: number }> = [];
    engine.onFrame = ({ t, clipIndex }) => seen.push({ t, clipIndex });
    engine.drawAt(4);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toEqual({ t: 4, clipIndex: 0 });
  });

  it('setResolution updates backing store and redraws', () => {
    seedStore([]);
    const { canvas } = mockCanvas();
    const engine = new PreviewEngine({
      canvas,
      getState: () => useEditorStore.getState() as EditorStore,
    });
    engine.setResolution(320, 180);
    expect(canvas.width).toBe(320);
    expect(canvas.height).toBe(180);
    engine.dispose();
    expect(engine.isRunning).toBe(false);
  });
});
