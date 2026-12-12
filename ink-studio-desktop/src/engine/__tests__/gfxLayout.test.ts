import { describe, expect, it } from 'vitest';
import {
  applyDrag,
  boxToOverlayPatch,
  defaultBoxForType,
  handleRects,
  hitTestHandle,
  hitTestOverlays,
  legacyPositionToXY,
  overlayToNormalized,
  resolveGfxBox,
  snapNormalized,
} from '../gfxLayout';
import type { Overlay } from '../../types/project';

function ov(partial: Partial<Overlay> = {}): Overlay {
  return {
    id: 'GFX-001',
    type: 'stat',
    title: 'T',
    subtitle: 'S',
    badge: '',
    position: 'top-left',
    accent: 'gold',
    theme: 'dark',
    clipId: '',
    start: 0,
    duration: 3,
    offsetSec: 0,
    enabled: true,
    ...partial,
  };
}

describe('resolveGfxBox', () => {
  it('uses explicit normalized geometry when present', () => {
    const box = resolveGfxBox(ov({ x: 0.1, y: 0.2, w: 0.3, h: 0.15 }), 1920, 1080);
    expect(box.x).toBeCloseTo(192);
    expect(box.y).toBeCloseTo(216);
    expect(box.w).toBeCloseTo(576);
    expect(box.h).toBeCloseTo(162);
  });

  it('falls back to legacy position defaults', () => {
    const a = resolveGfxBox(ov({ position: 'top-left' }), 1920, 1080);
    const b = resolveGfxBox(ov({ position: 'top-right' }), 1920, 1080);
    expect(a.x).toBeLessThan(b.x);
  });

  it('works on 9:16 frames with same normalized coords', () => {
    const landscape = resolveGfxBox(ov({ x: 0.1, y: 0.1, w: 0.4, h: 0.1 }), 1920, 1080);
    const portrait = resolveGfxBox(ov({ x: 0.1, y: 0.1, w: 0.4, h: 0.1 }), 1080, 1920);
    expect(portrait.x / 1080).toBeCloseTo(landscape.x / 1920);
    expect(portrait.y / 1920).toBeCloseTo(landscape.y / 1080);
  });

  it('clamps tiny sizes to a minimum', () => {
    const box = resolveGfxBox(ov({ x: 0, y: 0, w: 0.001, h: 0.001 }), 1920, 1080);
    expect(box.w).toBeGreaterThanOrEqual(24);
    expect(box.h).toBeGreaterThanOrEqual(18);
  });
});

describe('hitTestOverlays', () => {
  it('finds topmost overlay under a point', () => {
    const overlays = [
      ov({ id: 'A', x: 0, y: 0, w: 0.5, h: 0.5 }),
      ov({ id: 'B', x: 0.1, y: 0.1, w: 0.5, h: 0.5 }),
    ];
    const hit = hitTestOverlays(overlays, 200, 200, 1000, 1000, true);
    expect(hit?.overlay.id).toBe('B');
  });

  it('returns null outside all cards', () => {
    const overlays = [ov({ id: 'A', x: 0, y: 0, w: 0.1, h: 0.1 })];
    expect(hitTestOverlays(overlays, 900, 900, 1000, 1000, true)).toBeNull();
  });

  it('skips disabled overlays', () => {
    const overlays = [ov({ id: 'A', x: 0, y: 0, w: 1, h: 1, enabled: false })];
    expect(hitTestOverlays(overlays, 10, 10, 100, 100, true)).toBeNull();
    expect(hitTestOverlays(overlays, 10, 10, 100, 100, false)?.overlay.id).toBe('A');
  });
});

describe('handles + hitTestHandle', () => {
  it('places 8 handles around the box', () => {
    const box = { x: 100, y: 100, w: 200, h: 100 };
    const r = handleRects(box, 10);
    expect(r.nw.x).toBeCloseTo(95);
    expect(r.se.x).toBeCloseTo(295);
    expect(Object.keys(r)).toHaveLength(8);
    expect(hitTestHandle(box, 100, 100, 12)).toBe('nw');
    expect(hitTestHandle(box, 300, 200, 12)).toBe('se');
    expect(hitTestHandle(box, 200, 150, 12)).toBeNull();
  });
});

describe('applyDrag', () => {
  const startBox = { x: 0.2, y: 0.2, w: 0.3, h: 0.2 };
  const startPointer = { x: 200, y: 200 };

  it('moves the box by the pointer delta', () => {
    const next = applyDrag(startBox, startPointer, { x: 300, y: 250 }, 1000, 1000, 'move', null, {
      snap: false,
    });
    expect(next.x).toBeCloseTo(0.3);
    expect(next.y).toBeCloseTo(0.25);
    expect(next.w).toBeCloseTo(0.3);
    expect(next.h).toBeCloseTo(0.2);
  });

  it('snaps to 1/12 grid when requested', () => {
    const next = applyDrag(startBox, startPointer, { x: 210, y: 200 }, 1200, 1200, 'move', null, {
      snap: true,
    });
    expect(next.x).toBeCloseTo(Math.round(next.x * 12) / 12);
  });

  it('resizes from SE handle', () => {
    const next = applyDrag(startBox, startPointer, { x: 300, y: 300 }, 1000, 1000, 'resize', 'se', {});
    expect(next.w).toBeCloseTo(0.4);
    expect(next.h).toBeCloseTo(0.3);
    expect(next.x).toBeCloseTo(0.2);
    expect(next.y).toBeCloseTo(0.2);
  });

  it('resizes from NW handle (origin moves)', () => {
    const next = applyDrag(startBox, startPointer, { x: 100, y: 100 }, 1000, 1000, 'resize', 'nw', {});
    expect(next.x).toBeCloseTo(0.1);
    expect(next.y).toBeCloseTo(0.1);
    expect(next.w).toBeCloseTo(0.4);
    expect(next.h).toBeCloseTo(0.3);
  });

  it('enforces minimum size', () => {
    const next = applyDrag(startBox, startPointer, { x: 5000, y: 5000 }, 1000, 1000, 'resize', 'nw', {
      minW: 0.05,
      minH: 0.03,
    });
    expect(next.w).toBeGreaterThanOrEqual(0.05);
    expect(next.h).toBeGreaterThanOrEqual(0.03);
  });

  it('aspect-locks corner resize with Alt', () => {
    const next = applyDrag(startBox, startPointer, { x: 400, y: 210 }, 1000, 1000, 'resize', 'se', {
      aspectLock: true,
    });
    const aspect = 0.3 / 0.2;
    expect(next.w / next.h).toBeCloseTo(aspect, 1);
  });
});

describe('snapNormalized + patches', () => {
  it('snapNormalized quantizes to 1/12', () => {
    // 0.13 * 12 = 1.56 → 2/12
    expect(snapNormalized(0.13, true)).toBeCloseTo(2 / 12);
    expect(snapNormalized(0.07, true)).toBeCloseTo(1 / 12);
    expect(snapNormalized(0.13, false)).toBeCloseTo(0.13);
    expect(snapNormalized(1.5, false)).toBe(1);
  });

  it('boxToOverlayPatch / overlayToNormalized round-trip', () => {
    const box = { x: 192, y: 108, w: 384, h: 216 };
    const patch = boxToOverlayPatch(box, 1920, 1080);
    expect(patch.x).toBeCloseTo(0.1);
    expect(patch.y).toBeCloseTo(0.1);
    const box2 = resolveGfxBox(ov(patch), 1920, 1080);
    expect(box2.x).toBeCloseTo(192);
    const norm = overlayToNormalized(ov(patch), 1920, 1080);
    expect(norm.w).toBeCloseTo(0.2);
  });

  it('legacyPositionToXY covers enum slots', () => {
    expect(legacyPositionToXY('top-left').x).toBeLessThan(legacyPositionToXY('top-right').x);
    expect(legacyPositionToXY('lower-left').y).toBeGreaterThan(legacyPositionToXY('top-left').y);
    expect(legacyPositionToXY('center').x).toBeGreaterThan(0);
  });

  it('defaultBoxForType returns finite boxes', () => {
    for (const type of ['stat', 'dateline', 'chapter', 'source', 'callout', 'compare']) {
      const b = defaultBoxForType(type, 1920, 1080);
      expect(b.w).toBeGreaterThan(0);
      expect(b.h).toBeGreaterThan(0);
    }
  });
});
