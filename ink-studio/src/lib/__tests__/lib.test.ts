import { describe, expect, it } from 'vitest';
import { clamp, formatSrtTime, formatTime, round2 } from '../format';
import {
  clipDuration,
  easeInOutQuad,
  easeOutCubic,
  findClipIndexAtTime,
  getCanvasDims,
  localProgress,
} from '../timeline';
import { computeVirtualWindow } from '../virtual';
import type { Clip } from '../../types/project';

function clip(partial: Partial<Clip> & { start: number; end: number }): Clip {
  return {
    index: 1,
    id: 'IMG-001',
    isHybridVid: false,
    archetype: 'SCENE',
    text: '',
    motion: 'zoom-in',
    transition: 'cut',
    label: '',
    ...partial,
  };
}

describe('formatTime', () => {
  it('formats mm:ss.mmm', () => {
    expect(formatTime(0)).toBe('00:00.000');
    expect(formatTime(6.49)).toBe('00:06.490');
    expect(formatTime(75.5)).toBe('01:15.500');
    expect(formatTime(640)).toBe('10:40.000');
  });

  it('supports hours and optional ms', () => {
    expect(formatTime(3661.25)).toBe('1:01:01.250');
    expect(formatTime(6.49, false)).toBe('00:06');
    expect(formatTime(3661.25, false)).toBe('1:01:01');
  });

  it('clamps negatives to zero', () => {
    expect(formatTime(-3)).toBe('00:00.000');
  });
});

describe('formatSrtTime', () => {
  it('formats HH:MM:SS,mmm', () => {
    expect(formatSrtTime(0)).toBe('00:00:00,000');
    expect(formatSrtTime(3661.25)).toBe('01:01:01,250');
  });
});

describe('clamp / round2', () => {
  it('clamps and rounds', () => {
    expect(clamp(5, 0, 3)).toBe(3);
    expect(clamp(-1, 0, 3)).toBe(0);
    expect(round2(1.234)).toBe(1.23);
    expect(round2(1.005)).toBe(1);
  });
});

describe('timeline helpers', () => {
  const clips = [
    clip({ index: 1, id: 'IMG-001', start: 0, end: 10 }),
    clip({ index: 2, id: 'IMG-002', start: 10, end: 20 }),
    clip({ index: 3, id: 'IMG-003', start: 20, end: 30 }),
  ];

  it('getCanvasDims returns 16:9 and 9:16 sizes', () => {
    expect(getCanvasDims('16:9', '1080')).toEqual({ w: 1920, h: 1080 });
    expect(getCanvasDims('16:9', '720')).toEqual({ w: 1280, h: 720 });
    expect(getCanvasDims('9:16', '1080')).toEqual({ w: 1080, h: 1920 });
    expect(getCanvasDims('9:16', '720')).toEqual({ w: 720, h: 1280 });
  });

  it('findClipIndexAtTime maps time to clip', () => {
    expect(findClipIndexAtTime(clips, 0)).toBe(0);
    expect(findClipIndexAtTime(clips, 9.9)).toBe(0);
    expect(findClipIndexAtTime(clips, 10)).toBe(1);
    expect(findClipIndexAtTime(clips, 29.9)).toBe(2);
    expect(findClipIndexAtTime(clips, 99)).toBe(2);
    expect(findClipIndexAtTime([], 1)).toBe(-1);
  });

  it('clipDuration and localProgress', () => {
    expect(clipDuration(clips[1])).toBe(10);
    expect(localProgress(clips[1], 15)).toBeCloseTo(0.5);
    expect(localProgress(clips[1], 5)).toBe(0);
    expect(localProgress(clips[1], 25)).toBe(1);
  });

  it('easing curves stay in range', () => {
    expect(easeInOutQuad(0)).toBe(0);
    expect(easeInOutQuad(1)).toBe(1);
    expect(easeOutCubic(0)).toBe(0);
    expect(easeOutCubic(1)).toBe(1);
    expect(easeOutCubic(0.5)).toBeCloseTo(0.875);
  });
});

describe('computeVirtualWindow', () => {
  it('returns empty window for zero items', () => {
    expect(
      computeVirtualWindow({ count: 0, itemHeight: 96, containerHeight: 480, scrollTop: 0 }),
    ).toEqual({ start: 0, end: 0, offsetY: 0, totalHeight: 0, visibleCount: 0 });
  });

  it('windows a long list with overscan', () => {
    const win = computeVirtualWindow({
      count: 100,
      itemHeight: 100,
      containerHeight: 500,
      scrollTop: 2000,
      overscan: 2,
    });
    // firstVisible = 20; viewportRows = 5
    expect(win.start).toBe(18);
    expect(win.end).toBe(27);
    expect(win.offsetY).toBe(1800);
    expect(win.totalHeight).toBe(10000);
    expect(win.visibleCount).toBe(9);
  });

  it('clamps near the end of the list', () => {
    const win = computeVirtualWindow({
      count: 10,
      itemHeight: 50,
      containerHeight: 200,
      scrollTop: 99999,
      overscan: 1,
    });
    expect(win.end).toBe(10);
    expect(win.start).toBeLessThan(10);
    expect(win.start).toBeGreaterThanOrEqual(0);
  });

  it('always renders at least one row when items exist', () => {
    const win = computeVirtualWindow({
      count: 3,
      itemHeight: 200,
      containerHeight: 50,
      scrollTop: 0,
      overscan: 0,
    });
    expect(win.visibleCount).toBeGreaterThanOrEqual(1);
    expect(win.end).toBeGreaterThan(win.start);
  });
});
