// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { useEditorStore, __clearHistory } from '../store';
import { resolveGfxBox } from '../../engine/gfxLayout';

/**
 * Keyboard shortcut behavior is implemented in useGfxKeyboardShortcuts (React hook).
 * These tests exercise the same store mutations the hook performs.
 */
describe('GFX keyboard shortcut store ops', () => {
  it('nudges selected overlay by arrow-step amounts', () => {
    __clearHistory();
    useEditorStore.getState().addOverlay({
      id: 'GFX-001',
      type: 'stat',
      title: 'T',
      subtitle: '',
      badge: '',
      position: 'top-left',
      accent: 'gold',
      theme: 'dark',
      clipId: '',
      start: 0,
      duration: 3,
      offsetSec: 0,
      enabled: true,
      x: 0.1,
      y: 0.1,
      w: 0.3,
      h: 0.15,
    });
    useEditorStore.getState().setSelectedOverlayId('GFX-001');

    // simulate ArrowRight (step 0.008)
    useEditorStore.getState().setOverlayGeometry('GFX-001', {
      x: 0.108,
      y: 0.1,
      w: 0.3,
      h: 0.15,
    });
    expect(useEditorStore.getState().overlays[0].x).toBeCloseTo(0.108);

    // simulate Alt+ArrowRight resize
    useEditorStore.getState().setOverlayGeometry('GFX-001', {
      x: 0.108,
      y: 0.1,
      w: 0.312,
      h: 0.15,
    });
    expect(useEditorStore.getState().overlays[0].w).toBeCloseTo(0.312);
  });

  it('Delete removes selected overlay and clears selection', () => {
    __clearHistory();
    useEditorStore.getState().addOverlay({
      id: 'GFX-DEL',
      type: 'quote',
      title: 'X',
      subtitle: '',
      badge: '',
      position: 'center',
      accent: 'gold',
      theme: 'dark',
      clipId: '',
      start: 0,
      duration: 2,
      offsetSec: 0,
      enabled: true,
    });
    useEditorStore.getState().setSelectedOverlayId('GFX-DEL');
    useEditorStore.getState().removeOverlay('GFX-DEL');
    useEditorStore.getState().setSelectedOverlayId(null);
    expect(useEditorStore.getState().overlays.some((o) => o.id === 'GFX-DEL')).toBe(false);
    expect(useEditorStore.getState().selectedOverlayId).toBeNull();
  });

  it('resolves box used by shortcut nudge math', () => {
    const box = resolveGfxBox(
      {
        type: 'stat',
        position: 'top-left',
        x: 0.1,
        y: 0.2,
        w: 0.25,
        h: 0.1,
      },
      1920,
      1080,
    );
    expect(box.x).toBeCloseTo(192);
    expect(box.w).toBeCloseTo(480);
  });
});

describe('hook module exports', () => {
  it('useGfxKeyboardShortcuts is a function', async () => {
    const mod = await import('../../hooks/useGfxKeyboardShortcuts');
    expect(typeof mod.useGfxKeyboardShortcuts).toBe('function');
  });
});

// silence unused vi in case of future spies
void vi;
