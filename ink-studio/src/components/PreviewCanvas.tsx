import { useEffect, useMemo, useRef, useState } from 'react';
import { PreviewEngine } from '../engine/previewEngine';
import { createStudioFrameRenderer, defaultRenderSettings, type RenderSettings } from '../engine/render';
import type { GfxAnimPreviewState } from '../engine/gfxDraw';
import { computeAnimPreviewSchedule, resolveOverlayAnim } from '../engine/gfxAnim';
import { subscribeMediaReady, withMediaEls } from '../engine/mediaElements';
import { getEditorState, useEditorStore } from '../state/store';
import { getCanvasDims } from '../lib/timeline';
import { formatTime } from '../lib/format';
import { CanvasInteract } from './CanvasInteract';

/**
 * Compute the exact letterboxed content rectangle of an `object-fit: contain`
 * surface of aspect `frameW / frameH` inside a container of `boxW × boxH`.
 */
function computeContainedRect(
  boxW: number,
  boxH: number,
  frameW: number,
  frameH: number,
): { left: number; top: number; width: number; height: number } {
  if (boxW <= 0 || boxH <= 0 || frameW <= 0 || frameH <= 0) {
    return { left: 0, top: 0, width: Math.max(1, boxW), height: Math.max(1, boxH) };
  }
  const scale = Math.min(boxW / frameW, boxH / frameH);
  const width = frameW * scale;
  const height = frameH * scale;
  return {
    left: (boxW - width) * 0.5,
    top: (boxH - height) * 0.5,
    width,
    height,
  };
}

/**
 * Canvas host. React mounts the element and the engine; per-frame work stays in PreviewEngine.
 * Uses full 1080p backing resolution (1920×1080 for 16:9, 1080×1920 for 9:16) matching HTML v3.6.1
 * so preview typography, motion, and GFX cards are 1:1 identical to exported CFR MP4s.
 */
export function PreviewCanvas() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const engineRef = useRef<PreviewEngine | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const hudTimeRef = useRef<HTMLSpanElement | null>(null);
  const hudClipRef = useRef<HTMLSpanElement | null>(null);
  const gfxAnimPreviewRef = useRef<GfxAnimPreviewState | null>(null);
  const [frameSize, setFrameSize] = useState({ w: 640, h: 360 });
  const [engineSize, setEngineSize] = useState({ w: 1920, h: 1080 });

  const aspectRatio = useEditorStore((s) => s.aspectRatio);
  const totalDuration = useEditorStore((s) => s.totalDuration);
  const clipsLength = useEditorStore((s) => s.clips.length);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const engine = new PreviewEngine({
      canvas,
      getState: getEditorState,
    });
    engineRef.current = engine;

    engine.setFrameRenderer(
      createStudioFrameRenderer(() => {
        const s = getEditorState();
        const settings: RenderSettings = {
          ...defaultRenderSettings(),
          zoomIntensity: s.zoomIntensity,
          transDuration: s.transDuration,
          cameraFloat: s.cameraFloat,
          vignette: s.vignette,
          captionsEnabled: s.captionsEnabled,
          captionStyle: s.captionStyle,
          capWordsPerChunk: s.capWordsPerChunk,
          capWordGapPx: s.capWordGapPx,
          capFontSize: s.capFontSize,
          capYPos: s.capYPos,
          capHighlightColor: s.capHighlightColor,
          capFontFamily: s.capFontFamily,
          aspectRatio: s.aspectRatio,
          totalDuration: s.totalDuration,
          captionOffsetSec: s.captionOffsetSec,
          showPlaceholderBadges: s.showPlaceholderBadges,
          overlaysEnabled: s.overlaysEnabled,
          overlays: s.overlays,
          selectedOverlayId: s.selectedOverlayId,
          customThemes: s.customThemes,
          isPlaying: s.isPlaying,
          gfxAnimPreview: gfxAnimPreviewRef.current,
        };
        return {
          clips: withMediaEls(s.clips),
          settings,
        };
      }),
    );

    engine.onFrame = ({ t, clip }) => {
      if (hudTimeRef.current) hudTimeRef.current.textContent = formatTime(t);
      if (hudClipRef.current) {
        hudClipRef.current.textContent = clip
          ? `${clip.id} · ${clip.label || clip.archetype} · ${clip.motion}`
          : 'READY';
      }
    };

    const dims = getCanvasDims(getEditorState().aspectRatio, '1080');
    engine.setResolution(dims.w, dims.h);
    setEngineSize({ w: dims.w, h: dims.h });
    engine.drawAt(getEditorState().currentTime);

    // Redraw immediately whenever an async image decode or video seek completes while paused
    const unsubMedia = subscribeMediaReady(() => {
      const s = getEditorState();
      if (!s.isPlaying) {
        engineRef.current?.drawAt(s.currentTime);
      }
    });

    return () => {
      unsubMedia();
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  // Track CSS layout size of the frame for the interaction layer
  useEffect(() => {
    const el = frameRef.current;
    if (!el) return;
    const update = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) setFrameSize({ w: r.width, h: r.height });
    };
    update();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(update);
      ro.observe(el);
      return () => ro.disconnect();
    }
    return undefined;
  }, [aspectRatio]);

  // Resolution / content updates that are NOT per-frame
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const dims = getCanvasDims(aspectRatio, '1080');
    engine.setResolution(dims.w, dims.h);
    setEngineSize({ w: dims.w, h: dims.h });
    engine.drawAt(getEditorState().currentTime);
  }, [aspectRatio, totalDuration, clipsLength]);

  // Playback loop start/stop — subscribe only to isPlaying (boolean), not currentTime
  const isPlaying = useEditorStore((s) => s.isPlaying);
  const gfxPreviewRequest = useEditorStore((s) => s.gfxPreviewRequest);
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    if (isPlaying) {
      gfxAnimPreviewRef.current = null;
      engine.start();
    } else {
      engine.stop();
      engine.drawAt(getEditorState().currentTime);
    }
  }, [isPlaying]);

  // Ephemeral GFX animation preview (Entry -> brief Hold -> Exit -> settled 100%)
  useEffect(() => {
    if (!gfxPreviewRequest) return undefined;
    const s0 = getEditorState();
    if (s0.isPlaying) return undefined;
    const target = s0.overlays.find((o) => o.id === gfxPreviewRequest.overlayId);
    if (!target) return undefined;

    const nowFn = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const rafFn =
      typeof requestAnimationFrame === 'function'
        ? requestAnimationFrame
        : (cb: FrameRequestCallback) => window.setTimeout(() => cb(nowFn()), 16);
    const cafFn =
      typeof cancelAnimationFrame === 'function'
        ? cancelAnimationFrame
        : (id: number) => window.clearTimeout(id);

    const startMs = nowFn();
    let rafId: number | null = null;
    let cancelled = false;

    const tick = () => {
      if (cancelled) return;
      const st = getEditorState();
      if (st.isPlaying || st.selectedOverlayId !== gfxPreviewRequest.overlayId) {
        gfxAnimPreviewRef.current = null;
        if (!st.isPlaying) engineRef.current?.drawAt(st.currentTime);
        return;
      }
      const curOv = st.overlays.find((o) => o.id === gfxPreviewRequest.overlayId);
      if (!curOv) {
        gfxAnimPreviewRef.current = null;
        engineRef.current?.drawAt(st.currentTime);
        return;
      }
      const curSchedule = computeAnimPreviewSchedule(resolveOverlayAnim(curOv));
      const elapsedSec = Math.max(0, (nowFn() - startMs) / 1000);
      if (elapsedSec >= curSchedule.totalPreviewSec) {
        gfxAnimPreviewRef.current = null;
        engineRef.current?.drawAt(st.currentTime);
        return;
      }
      gfxAnimPreviewRef.current = {
        overlayId: curOv.id,
        elapsedSec,
        virtualDurSec: curSchedule.virtualCardDuration,
      };
      engineRef.current?.drawAt(st.currentTime);
      rafId = rafFn(tick);
    };

    rafId = rafFn(tick);
    return () => {
      cancelled = true;
      if (rafId !== null) cafFn(rafId);
      gfxAnimPreviewRef.current = null;
    };
  }, [gfxPreviewRequest]);

  // Scrub while paused + redraw on ANY visual/caption/effect/overlay/clip edit
  useEffect(() => {
    if (isPlaying) return;
    const unsub = useEditorStore.subscribe((s, prev) => {
      if (s.isPlaying) return;
      if (
        s.currentTime !== prev.currentTime ||
        s.clips !== prev.clips ||
        s.overlays !== prev.overlays ||
        s.selectedOverlayId !== prev.selectedOverlayId ||
        s.overlaysEnabled !== prev.overlaysEnabled ||
        s.customThemes !== prev.customThemes ||
        s.captionStyle !== prev.captionStyle ||
        s.captionsEnabled !== prev.captionsEnabled ||
        s.capFontSize !== prev.capFontSize ||
        s.capYPos !== prev.capYPos ||
        s.capHighlightColor !== prev.capHighlightColor ||
        s.capFontFamily !== prev.capFontFamily ||
        s.capWordsPerChunk !== prev.capWordsPerChunk ||
        s.capWordGapPx !== prev.capWordGapPx ||
        s.captionOffsetSec !== prev.captionOffsetSec ||
        s.zoomIntensity !== prev.zoomIntensity ||
        s.transDuration !== prev.transDuration ||
        s.cameraFloat !== prev.cameraFloat ||
        s.vignette !== prev.vignette ||
        s.showPlaceholderBadges !== prev.showPlaceholderBadges
      ) {
        engineRef.current?.drawAt(s.currentTime);
      }
    });
    return unsub;
  }, [isPlaying]);

  const contained = useMemo(
    () => computeContainedRect(frameSize.w, frameSize.h, engineSize.w, engineSize.h),
    [frameSize.w, frameSize.h, engineSize.w, engineSize.h],
  );

  return (
    <div className="preview-wrap">
      <div
        className={`preview-frame${aspectRatio === '9:16' ? ' is-vertical' : ''}`}
        ref={frameRef}
      >
        <canvas
          ref={canvasRef}
          className="preview-canvas"
          style={
            aspectRatio === '9:16'
              ? { aspectRatio: '9 / 16', width: 'auto', height: '100%' }
              : { aspectRatio: '16 / 9', width: '100%', height: '100%' }
          }
          aria-label="Video preview"
        />
        <CanvasInteract
          left={contained.left}
          top={contained.top}
          width={contained.width}
          height={contained.height}
          frameW={engineSize.w}
          frameH={engineSize.h}
        />
      </div>
      <div className="preview-hud">
        <span ref={hudClipRef} className="hud-chip">
          READY
        </span>
        <span ref={hudTimeRef} className="hud-time">
          00:00.000
        </span>
      </div>
    </div>
  );
}
