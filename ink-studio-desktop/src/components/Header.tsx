import { useEditorStore, selectActiveClipIndex } from '../state/store';
import { formatTime } from '../lib/format';
import { mediaCoverage } from '../engine/mediaPool';
import { getDesktopApi } from '../desktop/bridge';

function folderBasename(p: string): string {
  const parts = String(p).split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || p;
}

export function Header() {
  const aspectRatio = useEditorStore((s) => s.aspectRatio);
  const setAspectRatio = useEditorStore((s) => s.setAspectRatio);
  const undo = useEditorStore((s) => s.undo);
  const redo = useEditorStore((s) => s.redo);
  const undoCount = useEditorStore((s) => s.undoCount);
  const redoCount = useEditorStore((s) => s.redoCount);
  const episodeTitle = useEditorStore((s) => s.episodeTitle);
  const episodeId = useEditorStore((s) => s.episodeId);
  const totalDuration = useEditorStore((s) => s.totalDuration);
  const clips = useEditorStore((s) => s.clips);
  const voiceoverName = useEditorStore((s) => s.voiceoverName);
  const episodeFolderPath = useEditorStore((s) => s.episodeFolderPath);
  const toast = useEditorStore((s) => s.toast);

  const cov = mediaCoverage(clips);

  return (
    <header className="header">
      <div className="brand">
        <span className="brand-mark">INK</span>
        <div>
          <div className="brand-title">Explainer Studio</div>
          <div className="brand-sub">
            {episodeId || 'NO EPISODE'} · {episodeTitle || 'Untitled'}
          </div>
        </div>
      </div>

      <div className="header-controls">
        {episodeFolderPath ? (
          <button
            type="button"
            className="badge badge-folder"
            title={`Episode folder: ${episodeFolderPath} (click to open in Explorer)`}
            onClick={() => void getDesktopApi()?.revealInExplorer(episodeFolderPath)}
          >
            📁 {folderBasename(episodeFolderPath)}
          </button>
        ) : null}
        <span className="badge badge-arch" title="Bound media files / total scenes">
          🖼️ {cov.bound}/{cov.total} bound
        </span>
        {voiceoverName ? (
          <span className="badge badge-vid" title={`Voiceover loaded: ${voiceoverName}`}>
            🎧 Voice Ready
          </span>
        ) : null}

        <div className="segmented" role="group" aria-label="Aspect ratio">
          <button
            type="button"
            className={`seg-btn${aspectRatio === '16:9' ? ' is-on' : ''}`}
            onClick={() => setAspectRatio('16:9')}
          >
            16:9
          </button>
          <button
            type="button"
            className={`seg-btn${aspectRatio === '9:16' ? ' is-on' : ''}`}
            onClick={() => setAspectRatio('9:16')}
          >
            9:16
          </button>
        </div>

        <button type="button" className="btn" disabled={undoCount === 0} onClick={undo}>
          ↩ Undo {undoCount > 0 ? `(${undoCount})` : ''}
        </button>
        <button type="button" className="btn" disabled={redoCount === 0} onClick={redo}>
          ↪ Redo {redoCount > 0 ? `(${redoCount})` : ''}
        </button>
        <span className="mono meta">{formatTime(totalDuration, false)} total</span>
      </div>

      {toast ? <div className="toast">{toast}</div> : null}
    </header>
  );
}

export function TransportBar() {
  const currentTime = useEditorStore((s) => s.currentTime);
  const totalDuration = useEditorStore((s) => s.totalDuration);
  const clips = useEditorStore((s) => s.clips);
  const isPlaying = useEditorStore((s) => s.isPlaying);
  const playbackRate = useEditorStore((s) => s.playbackRate);
  const setCurrentTime = useEditorStore((s) => s.setCurrentTime);
  const togglePlay = useEditorStore((s) => s.togglePlay);
  const jumpPrevClip = useEditorStore((s) => s.jumpPrevClip);
  const jumpNextClip = useEditorStore((s) => s.jumpNextClip);
  const snapClipStartToPlayhead = useEditorStore((s) => s.snapClipStartToPlayhead);
  const tapCutAtPlayhead = useEditorStore((s) => s.tapCutAtPlayhead);
  const setPlaybackRate = useEditorStore((s) => s.setPlaybackRate);

  return (
    <div className="transport">
      <button
        type="button"
        className="btn btn-xs"
        onClick={jumpPrevClip}
        title="Previous clip ([)"
        aria-label="Previous clip"
      >
        ⏮
      </button>
      <button type="button" className="btn btn-primary" onClick={togglePlay} aria-label="Play/Pause">
        {isPlaying ? '⏸ Pause' : '▶ Play'}
      </button>
      <button
        type="button"
        className="btn btn-xs"
        onClick={jumpNextClip}
        title="Next clip (])"
        aria-label="Next clip"
      >
        ⏭
      </button>
      <input
        className="scrub"
        type="range"
        min={0}
        max={Math.max(0.1, totalDuration)}
        step={0.01}
        value={Math.min(currentTime, totalDuration)}
        onChange={(e) => setCurrentTime(Number(e.target.value))}
        aria-label="Timeline scrub"
      />
      <span className="mono meta">
        {formatTime(currentTime)} / {formatTime(totalDuration)}
      </span>
      <button
        type="button"
        className="btn btn-xs"
        onClick={() => {
          const idx = selectActiveClipIndex({ clips, currentTime });
          if (idx >= 0) snapClipStartToPlayhead(idx);
        }}
        title="Snap active clip start to playhead (S)"
      >
        📍 Snap (S)
      </button>
      <button
        type="button"
        className="btn btn-xs"
        onClick={tapCutAtPlayhead}
        title="Tap-cut active clip end here (W)"
      >
        ✂️ Cut (W)
      </button>
      <select
        className="select select-xs"
        value={playbackRate}
        onChange={(e) => setPlaybackRate(Number(e.target.value))}
        aria-label="Playback rate"
      >
        {[0.5, 1, 1.25, 1.5, 2].map((r) => (
          <option key={r} value={r}>
            {r}x
          </option>
        ))}
      </select>
    </div>
  );
}
