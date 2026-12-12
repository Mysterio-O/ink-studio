import { useEffect, useMemo, useRef, useState } from 'react';
import type { Clip, ClipMotion, ClipTransition } from '../types/project';
import {
  CLIP_MOTIONS,
  CLIP_TRANSITIONS,
  TRANSITION_DEFAULT_DURATIONS,
} from '../types/project';
import {
  selectActiveClipIndex,
  selectFilteredClips,
  useEditorStore,
} from '../state/store';
import { useVirtualList } from '../hooks/useVirtualList';
import { formatTime } from '../lib/format';
import { getDesktopApi, isDesktopEnv, type ProxyProgressEvent } from '../desktop/bridge';
import {
  applyProxyUrlsToRegistry,
  proxyReadyCount,
  setMediaProxyPreference,
} from '../engine/mediaElements';

const ROW_HEIGHT = 118;

export function ClipsPanel() {
  const clips = useEditorStore((s) => s.clips);
  const clipSearch = useEditorStore((s) => s.clipSearch);
  const clipFilter = useEditorStore((s) => s.clipFilter);
  const setClipSearch = useEditorStore((s) => s.setClipSearch);
  const setClipFilter = useEditorStore((s) => s.setClipFilter);
  const setClipMotion = useEditorStore((s) => s.setClipMotion);
  const setClipTransition = useEditorStore((s) => s.setClipTransition);
  const setClipTransDur = useEditorStore((s) => s.setClipTransDur);
  const globalTransDur = useEditorStore((s) => s.transDuration);
  const nudgeClipBoundary = useEditorStore((s) => s.nudgeClipBoundary);
  const snapClipStartToPlayhead = useEditorStore((s) => s.snapClipStartToPlayhead);
  const toggleClipHybrid = useEditorStore((s) => s.toggleClipHybrid);
  const bindSingleClipMedia = useEditorStore((s) => s.bindSingleClipMedia);
  const setCurrentTime = useEditorStore((s) => s.setCurrentTime);
  const currentTime = useEditorStore((s) => s.currentTime);

  const singleFileRef = useRef<HTMLInputElement | null>(null);
  const targetClipIdxRef = useRef<number>(-1);
  const episodeFolderPath = useEditorStore((s) => s.episodeFolderPath);
  const useProxiesForPreview = useEditorStore((s) => s.useProxiesForPreview);
  const useOriginalsForExport = useEditorStore((s) => s.useOriginalsForExport);
  const setUseProxiesForPreview = useEditorStore((s) => s.setUseProxiesForPreview);
  const setUseOriginalsForExport = useEditorStore((s) => s.setUseOriginalsForExport);
  const showToast = useEditorStore((s) => s.showToast);

  const [proxyBusy, setProxyBusy] = useState(false);
  const [proxyStatus, setProxyStatus] = useState<string | null>(null);
  const [proxyCount, setProxyCount] = useState(() => proxyReadyCount());

  useEffect(() => {
    const api = getDesktopApi();
    if (!api) return undefined;
    return api.onProxyProgress((ev: ProxyProgressEvent) => {
      if (ev.status === 'encoding' || ev.status === 'reused') {
        setProxyStatus(`${ev.status === 'encoding' ? 'Transcoding' : 'Cached'} ${ev.current}/${ev.total}: ${ev.fileName}`);
      } else if (ev.status === 'done') {
        setProxyStatus(`Ready (${ev.total} videos checked)`);
      } else if (ev.status === 'cancelled') {
        setProxyStatus('Proxy generation cancelled');
      }
    });
  }, []);

  async function onGenerateProxies() {
    const api = getDesktopApi();
    if (!api || !episodeFolderPath) return;
    setProxyBusy(true);
    setProxyStatus('Starting 720p proxy generation…');
    try {
      const res = await api.generateProxies(episodeFolderPath);
      applyProxyUrlsToRegistry(res.proxyMap);
      setMediaProxyPreference(useProxiesForPreview);
      setProxyCount(proxyReadyCount());
      const failNote = res.failed.length > 0 ? ` · ${res.failed.length} failed` : '';
      showToast(`⚡ Proxies ready: ${res.generated} generated, ${res.reused} cached${failNote}`);
    } catch (e) {
      showToast(`⚠️ ${(e as Error).message}`);
      setProxyStatus((e as Error).message);
    } finally {
      setProxyBusy(false);
    }
  }

  const filtered = useMemo(
    () => selectFilteredClips({ clips, clipSearch, clipFilter }),
    [clips, clipSearch, clipFilter],
  );

  const activeIndex = useMemo(
    () => selectActiveClipIndex({ clips, currentTime }),
    [clips, currentTime],
  );

  const virtual = useVirtualList(filtered.length, ROW_HEIGHT, 6);

  return (
    <div className="panel">
      {isDesktopEnv() && episodeFolderPath ? (
        <div className="proxy-bar">
          <div className="row" style={{ alignItems: 'center', flexWrap: 'wrap', gap: '0.45rem' }}>
            <button
              type="button"
              className="btn btn-xs"
              disabled={proxyBusy}
              onClick={() => void onGenerateProxies()}
              title="Transcode heavy video clips into 720p keyframe-dense MP4s for instant scrubbing"
            >
              {proxyBusy ? '⚡ Generating…' : '⚡ 720p Proxies'}
            </button>
            {proxyBusy ? (
              <button
                type="button"
                className="btn btn-danger btn-xs"
                onClick={() => void getDesktopApi()?.cancelProxies()}
              >
                Cancel
              </button>
            ) : null}
            <label className="toggle" style={{ fontSize: '0.72rem' }}>
              <input
                type="checkbox"
                checked={useProxiesForPreview}
                onChange={(e) => {
                  setUseProxiesForPreview(e.target.checked);
                  setMediaProxyPreference(e.target.checked);
                }}
              />
              <span>Preview proxies ({proxyCount})</span>
            </label>
            <label className="toggle" style={{ fontSize: '0.72rem' }}>
              <input
                type="checkbox"
                checked={useOriginalsForExport}
                onChange={(e) => setUseOriginalsForExport(e.target.checked)}
              />
              <span>Originals on export</span>
            </label>
          </div>
          {proxyStatus ? <div className="meta mono">{proxyStatus}</div> : null}
        </div>
      ) : null}
      <div className="panel-toolbar">
        <input
          className="input"
          placeholder="Search clips…"
          value={clipSearch}
          onChange={(e) => setClipSearch(e.target.value)}
          aria-label="Search clips"
        />
        <select
          className="select"
          value={clipFilter}
          onChange={(e) => setClipFilter(e.target.value as 'all' | 'vid' | 'img')}
          aria-label="Filter clip type"
        >
          <option value="all">All</option>
          <option value="vid">Video</option>
          <option value="img">Images</option>
        </select>
        <span className="meta">
          {filtered.length} / {clips.length}
        </span>
        <input
          ref={singleFileRef}
          type="file"
          accept="image/*,video/*"
          hidden
          aria-label="Upload single clip media"
          onChange={(e) => {
            const f = e.target.files?.[0];
            const idx = targetClipIdxRef.current;
            if (f && idx >= 0) {
              bindSingleClipMedia(idx, { name: f.name, file: f, lastModified: f.lastModified });
            }
            e.target.value = '';
          }}
        />
      </div>

      {filtered.length === 0 ? (
        <div className="empty-state">
          <div className="empty-title">
            {clips.length === 0 ? 'Workspace is empty' : 'No clips match filter'}
          </div>
          <p className="empty-body">
            Load a project JSON or paste a script preset to populate the timeline.
          </p>
        </div>
      ) : (
        <div
          className="virtual-scroll"
          ref={virtual.containerRef}
          onScroll={virtual.onScroll}
          data-testid="clips-scroll"
          style={{ height: '100%' }}
        >
          <div style={{ height: virtual.window.totalHeight, position: 'relative' }}>
            <div style={{ transform: `translateY(${virtual.window.offsetY}px)` }}>
              {filtered.slice(virtual.window.start, virtual.window.end).map((row) => (
                <ClipRow
                  key={`${row.clip.id}-${row.index}`}
                  clip={row.clip}
                  index={row.index}
                  isActive={row.index === activeIndex}
                  globalTransDur={globalTransDur}
                  onSeek={() => setCurrentTime(row.clip.start + 0.02)}
                  onMotion={(m) => setClipMotion(row.index, m)}
                  onTransition={(t) => setClipTransition(row.index, t)}
                  onTransDur={(d) => setClipTransDur(row.index, d)}
                  onNudge={(d) => nudgeClipBoundary(row.index, d)}
                  onSnap={() => snapClipStartToPlayhead(row.index)}
                  onToggleHybrid={() => toggleClipHybrid(row.index)}
                  onUploadSingle={() => {
                    targetClipIdxRef.current = row.index;
                    singleFileRef.current?.click();
                  }}
                />
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

interface ClipRowProps {
  clip: Clip;
  index: number;
  isActive: boolean;
  globalTransDur: number;
  onSeek: () => void;
  onMotion: (m: ClipMotion) => void;
  onTransition: (t: ClipTransition) => void;
  onTransDur: (d: number | null) => void;
  onNudge: (delta: number) => void;
  onSnap: () => void;
  onToggleHybrid: () => void;
  onUploadSingle: () => void;
}

function ClipRow({
  clip,
  index,
  isActive,
  globalTransDur,
  onSeek,
  onMotion,
  onTransition,
  onTransDur,
  onNudge,
  onSnap,
  onToggleHybrid,
  onUploadSingle,
}: ClipRowProps) {
  const effDur =
    clip.transDur != null && clip.transDur > 0
      ? clip.transDur
      : clip.transition === 'cut'
        ? 0
        : globalTransDur || TRANSITION_DEFAULT_DURATIONS[clip.transition] || 0.3;

  return (
    <div
      className={`clip-row${isActive ? ' is-active' : ''}`}
      style={{ height: ROW_HEIGHT }}
      data-testid="clip-row"
      data-clip-id={clip.id}
      data-clip-index={index}
      onClick={onSeek}
    >
      <div className="clip-row-top">
        <button
          type="button"
          className={`badge ${clip.isHybridVid ? 'badge-vid' : 'badge-img'}`}
          onClick={(e) => {
            e.stopPropagation();
            onToggleHybrid();
          }}
          title="Toggle IMG/VID"
        >
          {clip.isHybridVid ? '🎬' : '🖼️'} {clip.id}
        </button>
        <span className="badge badge-arch">{clip.archetype}</span>
        <span className="mono meta">
          {formatTime(clip.start)}–{formatTime(clip.end)} ({(clip.end - clip.start).toFixed(1)}s)
        </span>
        {clip.mediaName ? (
          <span
            className="badge badge-arch"
            title={clip.mediaName}
            style={{ maxWidth: 120, overflow: 'hidden', textOverflow: 'ellipsis' }}
          >
            ✓ {clip.mediaName}
          </span>
        ) : null}
        <button
          type="button"
          className="btn btn-xs"
          style={{ marginLeft: 'auto' }}
          title={`Swap image/video for ${clip.id}`}
          onClick={(e) => {
            e.stopPropagation();
            onUploadSingle();
          }}
        >
          📂
        </button>
      </div>

      <div className="clip-row-bottom">
        <select
          className="select select-xs"
          value={clip.motion}
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => onMotion(e.target.value as ClipMotion)}
          aria-label={`Motion for ${clip.id}`}
        >
          {CLIP_MOTIONS.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
        <select
          className="select select-xs"
          value={clip.transition}
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => {
            const t = e.target.value as ClipTransition;
            onTransition(t);
            if (t === 'cut') onTransDur(0);
            else if (clip.transDur == null || clip.transDur === 0) {
              onTransDur(TRANSITION_DEFAULT_DURATIONS[t] ?? 0.3);
            }
          }}
          aria-label={`Transition for ${clip.id}`}
        >
          {CLIP_TRANSITIONS.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <label className="trans-dur" onClick={(e) => e.stopPropagation()} title="Transition duration">
          <span className="meta">⏱</span>
          <input
            type="number"
            className="select select-xs trans-dur-input"
            min={0}
            max={3}
            step={0.02}
            value={Number(effDur.toFixed(2))}
            disabled={clip.transition === 'cut'}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (Number.isFinite(v)) onTransDur(v <= 0 ? 0 : v);
            }}
            aria-label={`Transition duration for ${clip.id}`}
          />
          <span className="meta">s</span>
        </label>
        <button
          type="button"
          className="btn btn-xs"
          title="Reset to global default duration"
          onClick={(e) => {
            e.stopPropagation();
            onTransDur(null);
          }}
        >
          ↺
        </button>
        <button
          type="button"
          className="btn btn-xs"
          onClick={(e) => {
            e.stopPropagation();
            onSnap();
          }}
        >
          📍 Here
        </button>
        <button
          type="button"
          className="btn btn-xs"
          onClick={(e) => {
            e.stopPropagation();
            onNudge(-0.2);
          }}
        >
          −0.2s
        </button>
        <button
          type="button"
          className="btn btn-xs"
          onClick={(e) => {
            e.stopPropagation();
            onNudge(0.2);
          }}
        >
          +0.2s
        </button>
        <span className="clip-text" title={clip.text}>
          {clip.text}
        </span>
      </div>
    </div>
  );
}
