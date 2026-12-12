import { useEffect, useRef, useState } from 'react';
import { getEditorState, useEditorStore } from '../state/store';
import { findClipIndexAtTime } from '../lib/timeline';
import { formatTime } from '../lib/format';
import type { Clip } from '../types/project';

const NUM_WAVE_BARS = 180;
const WAVE_ZOOM_OPTIONS = [2, 5, 10, 20] as const;

function findActiveSpokenWord(clip: Clip | null, timeSec: number, captionOffsetSec: number): string {
  if (!clip || !clip.captionChunks || clip.captionChunks.length === 0) return '';
  const lookup = Math.max(0, timeSec - (captionOffsetSec || 0));
  for (const ch of clip.captionChunks) {
    if (lookup >= ch.start && lookup <= ch.end) {
      const hit = ch.words.find((w) => lookup >= w.start && lookup <= w.end);
      if (hit?.word) return hit.word;
    }
  }
  return '';
}

/**
 * Bottom Timeline Deck ported from HTML v3.6.1:
 * 1) Real-time ±5s rolling Voice Energy Waveform canvas with green/slate voiced bars,
 *    IMG/VID scene cut lines, cyan SFX diamond pins, amber Motion GFX ribbons, and center playhead.
 * 2) Full-episode Timeline Overview Ribbon canvas showing all clips proportionally
 *    (Amber = Active, Emerald = Bound Media, Purple = Hybrid Video, Slate = Image)
 *    with hover preview, click-to-jump-clip, and drag-to-scrub.
 *
 * Uses imperative canvas drawing via Zustand subscription so 60fps playback never re-renders React.
 */
export function TimelineView() {
  const waveCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const ribbonCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeWordRef = useRef<HTMLSpanElement | null>(null);
  const activeClipRangeRef = useRef<HTMLSpanElement | null>(null);
  const [hoverInfo, setHoverInfo] = useState<string | null>(null);
  const waveSpanSec = useEditorStore((s) => s.waveSpanSec);
  const setWaveSpanSec = useEditorStore((s) => s.setWaveSpanSec);
  const ribbonDraggingRef = useRef(false);

  // Re-measure & paint both canvases imperatively without React re-renders per frame
  useEffect(() => {
    function syncCanvasSize(canvas: HTMLCanvasElement, cssHeight: number): { w: number; h: number; dpr: number } {
      const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;
      const rect = canvas.getBoundingClientRect();
      const cssW = Math.max(300, Math.round(rect.width || 720));
      const targetW = Math.round(cssW * dpr);
      const targetH = Math.round(cssHeight * dpr);
      if (canvas.width !== targetW) canvas.width = targetW;
      if (canvas.height !== targetH) canvas.height = targetH;
      return { w: cssW, h: cssHeight, dpr };
    }

    function paintWaveform() {
      const canvas = waveCanvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const { w: ww, h: wh, dpr } = syncCanvasSize(canvas, 54);
      const s = getEditorState();

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, ww, wh);
      ctx.fillStyle = '#070B12';
      ctx.fillRect(0, 0, ww, wh);

      const centerT = s.currentTime;
      const halfSpan = Math.max(1, s.waveSpanSec || 5);
      const startT = centerT - halfSpan;
      const endT = centerT + halfSpan;
      const span = halfSpan * 2;
      const totalDur = Math.max(0.1, s.totalDuration);

      const env = s.voiceoverEnvelope;
      const barStepSec = span / NUM_WAVE_BARS;
      const barWidth = Math.max(1.8, ww / NUM_WAVE_BARS - 1.4);

      // 1. Voice energy RMS bars (±5s window)
      for (let b = 0; b < NUM_WAVE_BARS; b++) {
        const t = startT + b * barStepSec;
        if (t < 0 || t > totalDur) continue;

        let amp = 0.25;
        let isVoiced = true;
        if (env && env.rms.length > 0) {
          const rIdx = Math.max(0, Math.min(env.rms.length - 1, Math.floor(t / env.winSec)));
          const rawRms = env.rms[rIdx];
          isVoiced = rawRms >= env.silenceThreshold;
          amp = Math.min(0.95, Math.pow(rawRms * 5.5, 0.7));
        } else {
          amp = 0.14 + 0.52 * Math.abs(Math.sin(t * 7.3) * Math.cos(t * 2.1));
          isVoiced = amp > 0.28;
        }

        const bh = Math.max(3, amp * (wh - 12));
        const bx = (b / NUM_WAVE_BARS) * ww;
        const by = (wh - bh) * 0.5;
        ctx.fillStyle = isVoiced ? '#10B981' : '#334155';
        ctx.fillRect(bx, by, barWidth, bh);
      }

      // 2. Scene cut markers (purple = VID, rose = IMG)
      for (const c of s.clips) {
        if (c.start >= startT && c.start <= endT) {
          const x = ((c.start - startT) / span) * ww;
          ctx.strokeStyle = c.isHybridVid ? '#A855F7' : '#F43F5E';
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x, wh);
          ctx.stroke();

          ctx.fillStyle = c.isHybridVid ? '#C084FC' : '#FDA4AF';
          ctx.font = '700 10px ui-monospace, monospace';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          ctx.fillText(c.id, x + 3, 2);
        }
      }

      // 3. SFX cue diamond pins (cyan)
      if (s.sfxEnabled && s.sfxCues.length > 0) {
        for (const cue of s.sfxCues) {
          if (cue.enabled === false) continue;
          const effT = Math.max(0, (Number(cue.time) || 0) + (Number(cue.offsetSec) || 0));
          if (effT >= startT && effT <= endT) {
            const sx = ((effT - startT) / span) * ww;
            const isSel = s.selectedSfxId === cue.id;
            ctx.strokeStyle = isSel ? '#67E8F9' : '#06B6D4';
            ctx.lineWidth = isSel ? 2.2 : 1.4;
            ctx.setLineDash([3, 2]);
            ctx.beginPath();
            ctx.moveTo(sx, 13);
            ctx.lineTo(sx, wh);
            ctx.stroke();
            ctx.setLineDash([]);

            ctx.fillStyle = isSel ? '#A5F3FC' : '#22D3EE';
            ctx.beginPath();
            ctx.moveTo(sx, wh - 12);
            ctx.lineTo(sx + 5, wh - 6);
            ctx.lineTo(sx, wh);
            ctx.lineTo(sx - 5, wh - 6);
            ctx.closePath();
            ctx.fill();

            ctx.font = '700 9px ui-monospace, monospace';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'bottom';
            const shortName = String(cue.file || '')
              .replace(/\.(wav|mp3|ogg)$/i, '')
              .slice(0, 12);
            ctx.fillText(shortName, sx + 5, wh - 2);
          }
        }
      }

      // 4. Motion Graphics overlay ribbons along top edge (amber)
      if (s.overlaysEnabled && s.overlays.length > 0) {
        for (const ov of s.overlays) {
          if (ov.enabled === false) continue;
          const ovStart = Math.max(0, (Number(ov.start) || 0) + (Number(ov.offsetSec) || 0));
          const ovDur = Math.max(0.5, Number(ov.duration) || 3.5);
          const ovEnd = ovStart + ovDur;
          if (ovEnd >= startT && ovStart <= endT) {
            const x1 = Math.max(0, ((ovStart - startT) / span) * ww);
            const x2 = Math.min(ww, ((ovEnd - startT) / span) * ww);
            const rw = Math.max(4, x2 - x1);
            const isSel = s.selectedOverlayId === ov.id;
            ctx.fillStyle = isSel ? 'rgba(251, 191, 36, 0.55)' : 'rgba(245, 158, 11, 0.28)';
            ctx.fillRect(x1, 0, rw, 12);
            ctx.strokeStyle = isSel ? '#FDE68A' : '#F59E0B';
            ctx.lineWidth = 1.2;
            ctx.strokeRect(x1, 0.5, rw, 11);
          }
        }
      }

      // 5. Center yellow playhead cursor
      ctx.strokeStyle = '#FACC15';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(ww * 0.5, 0);
      ctx.lineTo(ww * 0.5, wh);
      ctx.stroke();

      ctx.restore();
    }

    function paintRibbon() {
      const canvas = ribbonCanvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const { w: rw, h: rh, dpr } = syncCanvasSize(canvas, 26);
      const s = getEditorState();

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, rw, rh);
      ctx.fillStyle = '#070B12';
      ctx.fillRect(0, 0, rw, rh);

      const total = Math.max(0.1, s.totalDuration);
      const activeIdx = findClipIndexAtTime(s.clips, s.currentTime);

      if (s.clips.length > 0) {
        for (let i = 0; i < s.clips.length; i++) {
          const c = s.clips[i];
          const x1 = Math.max(0, Math.min(rw, (c.start / total) * rw));
          const x2 = Math.max(x1 + 1, Math.min(rw, (c.end / total) * rw));
          const segW = Math.max(1, x2 - x1 - (rw / s.clips.length > 3 ? 1 : 0));

          if (i === activeIdx) {
            ctx.fillStyle = '#F59E0B';
          } else if (c.mediaName) {
            ctx.fillStyle = 'rgba(16, 185, 129, 0.72)';
          } else if (c.isHybridVid) {
            ctx.fillStyle = 'rgba(168, 85, 247, 0.58)';
          } else {
            ctx.fillStyle = '#334155';
          }
          ctx.fillRect(x1, 0, segW, rh);
        }

        // Top amber ticks for GFX overlays across full timeline
        if (s.overlaysEnabled && s.overlays.length > 0) {
          ctx.fillStyle = '#FDE68A';
          for (const ov of s.overlays) {
            if (ov.enabled === false) continue;
            const st = Math.max(0, (Number(ov.start) || 0) + (Number(ov.offsetSec) || 0));
            const dur = Math.max(0.5, Number(ov.duration) || 3.5);
            const ox = (st / total) * rw;
            const ow = Math.max(2, (dur / total) * rw);
            ctx.fillRect(ox, 0, ow, 3);
          }
        }
      }

      // Full-timeline playhead needle
      const px = Math.max(1, Math.min(rw - 1, (s.currentTime / total) * rw));
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(px - 1, 0, 2, rh);

      ctx.restore();
    }

    function updateReadouts() {
      const s = getEditorState();
      const idx = findClipIndexAtTime(s.clips, s.currentTime);
      const clip = idx >= 0 ? s.clips[idx] : null;

      if (activeWordRef.current) {
        const word = findActiveSpokenWord(clip, s.currentTime, s.captionOffsetSec);
        activeWordRef.current.textContent = word ? `Word: "${word}"` : s.voiceoverName ? '🎧 Voice Locked' : 'Syllable Sync';
      }
      if (activeClipRangeRef.current) {
        activeClipRangeRef.current.textContent = clip
          ? `Clip ${idx + 1} / ${s.clips.length} · ${clip.id} (${formatTime(clip.start, false)}–${formatTime(clip.end, false)})`
          : '0 Clips Loaded';
      }
    }

    function drawAll() {
      paintWaveform();
      paintRibbon();
      updateReadouts();
    }

    drawAll();

    const unsub = useEditorStore.subscribe((s, prev) => {
      if (
        s.currentTime !== prev.currentTime ||
        s.clips !== prev.clips ||
        s.totalDuration !== prev.totalDuration ||
        s.voiceoverEnvelope !== prev.voiceoverEnvelope ||
        s.sfxCues !== prev.sfxCues ||
        s.sfxEnabled !== prev.sfxEnabled ||
        s.selectedSfxId !== prev.selectedSfxId ||
        s.overlays !== prev.overlays ||
        s.overlaysEnabled !== prev.overlaysEnabled ||
        s.selectedOverlayId !== prev.selectedOverlayId ||
        s.captionOffsetSec !== prev.captionOffsetSec ||
        s.waveSpanSec !== prev.waveSpanSec
      ) {
        drawAll();
      }
    });

    const onResize = () => drawAll();
    window.addEventListener('resize', onResize);
    return () => {
      unsub();
      window.removeEventListener('resize', onResize);
    };
  }, []);

  function onWaveformClick(e: React.MouseEvent<HTMLCanvasElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
    const relY = (e.clientY - rect.top) / Math.max(1, rect.height);
    const s = useEditorStore.getState();
    const halfSpan = Math.max(1, s.waveSpanSec || 5);
    const clickedT = Math.max(
      0,
      Math.min(s.totalDuration, s.currentTime - halfSpan + relX * (halfSpan * 2)),
    );

    // If user clicked near top GFX ribbon band, select matching overlay
    if (relY <= 0.26 && s.overlaysEnabled) {
      const hitOv = s.overlays.find((ov) => {
        if (ov.enabled === false) return false;
        const st = Math.max(0, (Number(ov.start) || 0) + (Number(ov.offsetSec) || 0));
        const en = st + Math.max(0.5, Number(ov.duration) || 3.5);
        return clickedT >= st && clickedT <= en;
      });
      if (hitOv) s.setSelectedOverlayId(hitOv.id);
    }

    // If user clicked near bottom SFX diamond band, select matching SFX cue
    if (relY >= 0.72 && s.sfxEnabled) {
      const hitSfx = s.sfxCues.find((cue) => {
        if (cue.enabled === false) return false;
        const effT = Math.max(0, (Number(cue.time) || 0) + (Number(cue.offsetSec) || 0));
        return Math.abs(effT - clickedT) <= 0.22;
      });
      if (hitSfx) s.setSelectedSfxId(hitSfx.id);
    }

    s.setCurrentTime(Number(clickedT.toFixed(2)));
  }

  function seekFromRibbonPointer(clientX: number, target: HTMLCanvasElement, jumpToClipStart: boolean) {
    const rect = target.getBoundingClientRect();
    const relX = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const s = useEditorStore.getState();
    const rawT = relX * Math.max(0, s.totalDuration);
    if (jumpToClipStart && s.clips.length > 0) {
      const idx = findClipIndexAtTime(s.clips, rawT);
      if (idx >= 0) {
        s.setCurrentTime(s.clips[idx].start + 0.02);
        return;
      }
    }
    s.setCurrentTime(Number(rawT.toFixed(2)));
  }

  function onRibbonMouseMove(e: React.MouseEvent<HTMLCanvasElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const s = getEditorState();
    if (ribbonDraggingRef.current) {
      s.setCurrentTime(Number((relX * Math.max(0, s.totalDuration)).toFixed(2)));
    }
    if (s.clips.length === 0) {
      setHoverInfo(null);
      return;
    }
    const hoverT = relX * Math.max(0, s.totalDuration);
    const idx = findClipIndexAtTime(s.clips, hoverT);
    const c = idx >= 0 ? s.clips[idx] : null;
    if (!c) {
      setHoverInfo(null);
      return;
    }
    const snippet = c.text.length > 44 ? `${c.text.slice(0, 44)}…` : c.text;
    setHoverInfo(`${c.id} (${formatTime(c.start, false)}–${formatTime(c.end, false)}): ${snippet}`);
  }

  return (
    <div className="timeline-deck" data-testid="bottom-timeline-view">
      {/* 1. Live Voice Energy Waveform (±N s Window) */}
      <div className="timeline-wave-box">
        <div className="timeline-subhead">
          <span>
            🎙️ <strong className="txt-emerald">Live Voice Waveform (±{waveSpanSec}s)</strong>{' '}
            <span className="meta">
              · Green = Voice · Slate = Pause · Rose/Purple = Cut · Cyan = SFX · Amber = GFX
            </span>
          </span>
          <div className="row" style={{ gap: '0.35rem', alignItems: 'center' }}>
            <div className="zoom-pills" role="group" aria-label="Waveform zoom">
              {WAVE_ZOOM_OPTIONS.map((z) => (
                <button
                  key={z}
                  type="button"
                  className={`zoom-pill${waveSpanSec === z ? ' is-on' : ''}`}
                  onClick={() => setWaveSpanSec(z)}
                >
                  ±{z}s
                </button>
              ))}
            </div>
            <span ref={activeWordRef} className="mono txt-amber">
              Syllable Sync
            </span>
          </div>
        </div>
        <canvas
          ref={waveCanvasRef}
          width={900}
          height={54}
          className="timeline-wave-canvas"
          data-testid="live-waveform-canvas"
          aria-label="Live voice energy waveform"
          onClick={onWaveformClick}
          onWheel={(e) => {
            if (Math.abs(e.deltaY) < 4) return;
            const curIdx = WAVE_ZOOM_OPTIONS.indexOf(
              (WAVE_ZOOM_OPTIONS.find((z) => z === waveSpanSec) ?? 5) as (typeof WAVE_ZOOM_OPTIONS)[number],
            );
            const nextIdx = Math.max(
              0,
              Math.min(WAVE_ZOOM_OPTIONS.length - 1, curIdx + (e.deltaY > 0 ? 1 : -1)),
            );
            setWaveSpanSec(WAVE_ZOOM_OPTIONS[nextIdx]);
          }}
        />
      </div>

      {/* 2. Full-Episode Mini-Timeline Ribbon */}
      <div className="timeline-ribbon-box">
        <div className="timeline-subhead">
          <span className="meta">
            {hoverInfo ? (
              <strong className="mono txt-sky">{hoverInfo}</strong>
            ) : (
              'Full Timeline Overview (Amber = Active · Green = Uploaded Media · Purple = 🎬 Video · Click clip to jump)'
            )}
          </span>
          <span ref={activeClipRangeRef} className="mono meta">
            0 Clips Loaded
          </span>
        </div>
        <canvas
          ref={ribbonCanvasRef}
          width={900}
          height={26}
          className="timeline-ribbon-canvas"
          data-testid="timeline-ribbon-canvas"
          aria-label="Full timeline clip overview ribbon"
          onMouseDown={(e) => {
            ribbonDraggingRef.current = true;
            seekFromRibbonPointer(e.clientX, e.currentTarget, true);
          }}
          onMouseMove={onRibbonMouseMove}
          onMouseUp={() => {
            ribbonDraggingRef.current = false;
          }}
          onMouseLeave={() => {
            ribbonDraggingRef.current = false;
            setHoverInfo(null);
          }}
        />
      </div>
    </div>
  );
}
