import { describe, expect, it } from 'vitest';
import type { RhubarbMouthCue } from '../../../electron/desktopTypes';
import {
  eyeStateAtFrame,
  mouthShapeAtTime,
  resolveMouthLayerUrl,
} from '../hostRigRenderer';

describe('hostRigRenderer helpers', () => {
  const cues: RhubarbMouthCue[] = [
    { start: 0.0, end: 0.25, value: 'X' },
    { start: 0.25, end: 0.6, value: 'B' },
    { start: 0.6, end: 0.95, value: 'G' },
    { start: 1.2, end: 1.5, value: 'D' },
  ];

  it('samples Rhubarb mouth shape by timestamp and defaults gaps to X', () => {
    expect(mouthShapeAtTime([], 0.5)).toBe('X');
    expect(mouthShapeAtTime(cues, 0.1)).toBe('X');
    expect(mouthShapeAtTime(cues, 0.35)).toBe('B');
    expect(mouthShapeAtTime(cues, 0.7)).toBe('G');
    expect(mouthShapeAtTime(cues, 1.05)).toBe('X');
    expect(mouthShapeAtTime(cues, 1.45)).toBe('D');
  });

  it('computes deterministic blink cycle per frame index', () => {
    // Default cycle: interval=102, blinkClosed=2, blinkHalf=1 -> totalBlink=4, blinkStart=98
    expect(eyeStateAtFrame(0)).toBe('open');
    expect(eyeStateAtFrame(97)).toBe('open');
    expect(eyeStateAtFrame(98)).toBe('half');
    expect(eyeStateAtFrame(99)).toBe('closed');
    expect(eyeStateAtFrame(100)).toBe('closed');
    expect(eyeStateAtFrame(101)).toBe('half');
    expect(eyeStateAtFrame(102)).toBe('open');
  });

  it('resolves mouth PNG layer URLs with G->C and H->E fallbacks', () => {
    const partial: Record<string, string> = {
      A: 'url://A.png',
      B: 'url://B.png',
      C: 'url://C.png',
      E: 'url://E.png',
      X: 'url://X.png',
    };
    expect(resolveMouthLayerUrl(partial, 'B')).toBe('url://B.png');
    expect(resolveMouthLayerUrl(partial, 'G')).toBe('url://C.png');
    expect(resolveMouthLayerUrl(partial, 'H')).toBe('url://E.png');
    expect(resolveMouthLayerUrl(partial, 'F')).toBe('url://X.png');
    expect(resolveMouthLayerUrl({}, 'A')).toBeNull();
  });
});
