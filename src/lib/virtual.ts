/**
 * Fixed-row list windowing. Pure so it can be unit-tested without DOM.
 * Used by the clips / SFX / overlays lists so large timelines don't rebuild every row.
 */

export interface VirtualWindow {
  /** First visible index (inclusive), overscan applied. */
  start: number;
  /** Last visible index (exclusive), overscan applied. */
  end: number;
  /** translateY for the first rendered row. */
  offsetY: number;
  /** Full scrollable height. */
  totalHeight: number;
  /** Number of rows currently rendered. */
  visibleCount: number;
}

export interface VirtualWindowInput {
  count: number;
  itemHeight: number;
  containerHeight: number;
  scrollTop: number;
  overscan?: number;
}

export function computeVirtualWindow(input: VirtualWindowInput): VirtualWindow {
  const count = Math.max(0, Math.floor(input.count));
  const itemHeight = Math.max(1, input.itemHeight);
  const overscan = Math.max(0, Math.floor(input.overscan ?? 4));
  const totalHeight = count * itemHeight;

  if (count === 0) {
    return { start: 0, end: 0, offsetY: 0, totalHeight: 0, visibleCount: 0 };
  }

  const scrollTop = clampNumber(input.scrollTop, 0, Math.max(0, totalHeight - 1));
  const viewportRows = Math.max(1, Math.ceil(input.containerHeight / itemHeight));
  const firstVisible = Math.floor(scrollTop / itemHeight);

  const start = Math.max(0, firstVisible - overscan);
  const end = Math.min(count, firstVisible + viewportRows + overscan);
  const visibleCount = Math.max(0, end - start);

  return {
    start,
    end,
    offsetY: start * itemHeight,
    totalHeight,
    visibleCount,
  };
}

function clampNumber(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.min(max, Math.max(min, v));
}
