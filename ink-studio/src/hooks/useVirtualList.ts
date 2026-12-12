import { useCallback, useMemo, useRef, useState } from 'react';
import { computeVirtualWindow } from '../lib/virtual';

export interface UseVirtualListResult {
  containerRef: (node: HTMLElement | null) => void;
  scrollTop: number;
  onScroll: (event: { currentTarget: { scrollTop: number } }) => void;
  window: ReturnType<typeof computeVirtualWindow>;
  itemHeight: number;
  setContainerHeight: (h: number) => void;
}

export function useVirtualList(count: number, itemHeight: number, overscan = 4): UseVirtualListResult {
  const [scrollTop, setScrollTop] = useState(0);
  const [containerHeight, setContainerHeight] = useState(480);
  const nodeRef = useRef<HTMLElement | null>(null);

  const containerRef = useCallback((node: HTMLElement | null) => {
    nodeRef.current = node;
    if (node) {
      setContainerHeight(node.clientHeight || 480);
      if (typeof ResizeObserver !== 'undefined') {
        const ro = new ResizeObserver(() => {
          setContainerHeight(node.clientHeight || 480);
        });
        ro.observe(node);
      }
    }
  }, []);

  const win = useMemo(
    () =>
      computeVirtualWindow({
        count,
        itemHeight,
        containerHeight,
        scrollTop,
        overscan,
      }),
    [count, itemHeight, containerHeight, scrollTop, overscan],
  );

  const onScroll = useCallback((event: { currentTarget: { scrollTop: number } }) => {
    setScrollTop(event.currentTarget.scrollTop);
  }, []);

  return {
    containerRef,
    scrollTop,
    onScroll,
    window: win,
    itemHeight,
    setContainerHeight,
  };
}
