/**
 * Keyboard shortcuts for GFX free-transform.
 * - Arrow keys: nudge selected overlay (Shift = 10× step)
 * - Alt+Arrow: resize (grow/shrink)
 * - Delete/Backspace: remove selected overlay
 * - Escape: deselect
 */

import { useEffect } from 'react';
import { useEditorStore } from '../state/store';
import { resolveGfxBox } from '../engine/gfxLayout';

const NUDGE = 0.008; // normalized units per press
const RESIZE = 0.012;

export interface GfxKeyOptions {
  /** Frame size used to resolve default boxes when overlay has no x/y yet. */
  frameW?: number;
  frameH?: number;
  enabled?: boolean;
}

export function useGfxKeyboardShortcuts(options: GfxKeyOptions = {}): void {
  const { frameW = 1920, frameH = 1080, enabled = true } = options;

  useEffect(() => {
    if (!enabled) return;

    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) {
          return;
        }
      }

      const s = useEditorStore.getState();
      const id = s.selectedOverlayId;
      if (!id) {
        if (e.key === 'Escape') s.setSelectedOverlayId(null);
        return;
      }
      const ov = s.overlays.find((o) => o.id === id);
      if (!ov) return;

      const box = resolveGfxBox(ov, frameW, frameH);
      const cur = {
        x: ov.x ?? box.x / frameW,
        y: ov.y ?? box.y / frameH,
        w: ov.w ?? box.w / frameW,
        h: ov.h ?? box.h / frameH,
      };

      const step = e.shiftKey ? NUDGE * 10 : NUDGE;
      const rstep = e.shiftKey ? RESIZE * 10 : RESIZE;

      if (e.key === 'Escape') {
        s.setSelectedOverlayId(null);
        e.preventDefault();
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        s.removeOverlay(id);
        s.setSelectedOverlayId(null);
        e.preventDefault();
        return;
      }

      const isNudge = e.key.startsWith('Arrow');
      if (!isNudge) return;
      e.preventDefault();

      if (e.altKey) {
        // resize
        let { w, h } = cur;
        if (e.key === 'ArrowRight') w += rstep;
        if (e.key === 'ArrowLeft') w = Math.max(0.05, w - rstep);
        if (e.key === 'ArrowDown') h += rstep;
        if (e.key === 'ArrowUp') h = Math.max(0.03, h - rstep);
        s.setOverlayGeometry(id, { ...cur, w, h });
      } else {
        let { x, y } = cur;
        if (e.key === 'ArrowRight') x += step;
        if (e.key === 'ArrowLeft') x -= step;
        if (e.key === 'ArrowDown') y += step;
        if (e.key === 'ArrowUp') y -= step;
        x = Math.max(-0.1, Math.min(1.1, x));
        y = Math.max(-0.1, Math.min(1.1, y));
        s.setOverlayGeometry(id, { ...cur, x, y });
      }
    }

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [frameW, frameH, enabled]);
}
