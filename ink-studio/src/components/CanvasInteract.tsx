import { useCallback, useRef, useState } from 'react';
import { useEditorStore } from '../state/store';
import type { Overlay } from '../types/project';
import {
  applyDrag,
  hitTestHandle,
  hitTestOverlays,
  resolveGfxBox,
  type DragState,
  type HandleId,
} from '../engine/gfxLayout';

interface Props {
  /** Offset of the letterboxed canvas content box inside `.preview-frame`. */
  left?: number;
  top?: number;
  /** CSS pixel size of the rendered canvas content box. */
  width: number;
  height: number;
  /** Backing-store size of the canvas (for mapping pointer → frame px). */
  frameW: number;
  frameH: number;
  enabled?: boolean;
}

function isOverlayVisibleAt(ov: Overlay, t: number, selectedId: string | null): boolean {
  if (selectedId && ov.id === selectedId) return true;
  if (ov.enabled === false) return false;
  const startT = Math.max(0, (Number(ov.start) || 0) + (Number(ov.offsetSec) || 0));
  const dur = Math.max(0.6, Number(ov.duration) || 3.5);
  return t >= startT && t <= startT + dur;
}

/**
 * Transparent interaction layer positioned directly over the rendered canvas content box.
 * Click to select visible GFX cards; drag to move; handles to resize.
 */
export function CanvasInteract({
  left = 0,
  top = 0,
  width,
  height,
  frameW,
  frameH,
  enabled = true,
}: Props) {
  const overlays = useEditorStore((s) => s.overlays);
  const overlaysEnabled = useEditorStore((s) => s.overlaysEnabled);
  const selectedOverlayId = useEditorStore((s) => s.selectedOverlayId);
  const setSelectedOverlayId = useEditorStore((s) => s.setSelectedOverlayId);
  const setOverlayGeometry = useEditorStore((s) => s.setOverlayGeometry);

  const dragRef = useRef<DragState | null>(null);
  const startScreenRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const hasMovedRef = useRef(false);
  const [cursor, setCursor] = useState<string>('default');

  const toFrame = useCallback(
    (e: React.PointerEvent) => {
      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
      const sx = frameW / Math.max(1, rect.width);
      const sy = frameH / Math.max(1, rect.height);
      return { x: (e.clientX - rect.left) * sx, y: (e.clientY - rect.top) * sy };
    },
    [frameW, frameH],
  );

  if (!enabled || !overlaysEnabled) return null;

  function activeOverlaysNow(): Overlay[] {
    const t = useEditorStore.getState().currentTime;
    return overlays.filter((ov) => isOverlayVisibleAt(ov, t, selectedOverlayId));
  }

  function onPointerDown(e: React.PointerEvent) {
    const pt = toFrame(e);
    startScreenRef.current = { x: e.clientX, y: e.clientY };
    hasMovedRef.current = false;
    if (selectedOverlayId) {
      const sel = overlays.find((o) => o.id === selectedOverlayId);
      if (sel) {
        const box = resolveGfxBox(sel, frameW, frameH);
        const handle = hitTestHandle(box, pt.x, pt.y, 18);
        if (handle) {
          e.currentTarget.setPointerCapture(e.pointerId);
          dragRef.current = {
            mode: 'resize',
            handle: handle as HandleId['id'],
            overlayId: sel.id,
            startPointer: pt,
            startBox: { x: box.x / frameW, y: box.y / frameH, w: box.w / frameW, h: box.h / frameH },
          };
          return;
        }
      }
    }

    const hit = hitTestOverlays(activeOverlaysNow(), pt.x, pt.y, frameW, frameH, false);
    if (hit) {
      setSelectedOverlayId(hit.overlay.id);
      e.currentTarget.setPointerCapture(e.pointerId);
      const box = resolveGfxBox(hit.overlay, frameW, frameH);
      dragRef.current = {
        mode: 'move',
        handle: null,
        overlayId: hit.overlay.id,
        startPointer: pt,
        startBox: { x: box.x / frameW, y: box.y / frameH, w: box.w / frameW, h: box.h / frameH },
      };
    } else {
      setSelectedOverlayId(null);
    }
  }

  function onPointerMove(e: React.PointerEvent) {
    const pt = toFrame(e);
    const drag = dragRef.current;
    if (!drag) {
      if (selectedOverlayId) {
        const sel = overlays.find((o) => o.id === selectedOverlayId);
        if (sel) {
          const box = resolveGfxBox(sel, frameW, frameH);
          const handle = hitTestHandle(box, pt.x, pt.y, 18);
          if (handle) {
            setCursor(handleCursor(handle));
            return;
          }
        }
      }
      const hit = hitTestOverlays(activeOverlaysNow(), pt.x, pt.y, frameW, frameH, false);
      setCursor(hit ? 'move' : 'default');
      return;
    }

    e.preventDefault();
    const screenDist = Math.hypot(
      e.clientX - startScreenRef.current.x,
      e.clientY - startScreenRef.current.y,
    );
    if (!hasMovedRef.current && screenDist < 3) return;
    hasMovedRef.current = true;

    const snap = e.shiftKey;
    const aspectLock = e.altKey && drag.mode === 'resize';
    const next = applyDrag(drag.startBox, drag.startPointer, pt, frameW, frameH, drag.mode, drag.handle, {
      snap,
      aspectLock,
    });
    setOverlayGeometry(drag.overlayId, next, { transient: true });
  }

  function onPointerUp(e: React.PointerEvent) {
    const drag = dragRef.current;
    const didMove = hasMovedRef.current;
    dragRef.current = null;
    hasMovedRef.current = false;
    if (drag && didMove) {
      const o = useEditorStore.getState().overlays.find((x) => x.id === drag.overlayId);
      if (o && o.x != null && o.y != null && o.w != null && o.h != null) {
        setOverlayGeometry(drag.overlayId, { x: o.x, y: o.y, w: o.w, h: o.h });
      }
    }
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* not captured */
    }
  }

  return (
    <div
      className="canvas-interact"
      style={{
        left,
        top,
        right: 'auto',
        bottom: 'auto',
        width,
        height,
        cursor,
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      data-testid="canvas-interact"
      role="presentation"
    />
  );
}

function handleCursor(handle: string): string {
  switch (handle) {
    case 'n':
    case 's':
      return 'ns-resize';
    case 'e':
    case 'w':
      return 'ew-resize';
    case 'nw':
    case 'se':
      return 'nwse-resize';
    case 'ne':
    case 'sw':
      return 'nesw-resize';
    default:
      return 'move';
  }
}
