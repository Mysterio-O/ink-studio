import { useMemo } from 'react';
import { useEditorStore, selectActiveClipIndex } from '../state/store';
import {
  KEYFRAME_EASINGS,
  KEYFRAME_PROP_BOUNDS,
  findKeyAtTime,
  keyframesActive,
  nextKeyframeId,
  sampleKeyframes,
  type KeyframeEasing,
  type KeyframeProps,
} from '../engine/keyframes';
import { formatTime } from '../lib/format';

const PROP_LABELS: Record<keyof KeyframeProps, string> = {
  opacity: 'Opacity',
  scale: 'Scale / Zoom',
  x: 'Position X',
  y: 'Position Y',
  rotation: 'Rotation',
  blur: 'Blur',
  brightness: 'Brightness',
};

const PROP_KEYS = Object.keys(PROP_LABELS) as (keyof KeyframeProps)[];

export function KeyframePanel() {
  const clips = useEditorStore((s) => s.clips);
  const currentTime = useEditorStore((s) => s.currentTime);
  const activeClipIndex = selectActiveClipIndex({ clips, currentTime });
  const upsertClipKeyframe = useEditorStore((s) => s.upsertClipKeyframe);
  const removeClipKeyframe = useEditorStore((s) => s.removeClipKeyframe);
  const moveClipKeyframe = useEditorStore((s) => s.moveClipKeyframe);
  const setClipUseKeyframes = useEditorStore((s) => s.setClipUseKeyframes);
  const clearClipKeyframes = useEditorStore((s) => s.clearClipKeyframes);
  const applyZoomToClip = useEditorStore((s) => s.applyZoomToClip);
  const applyFadeInToClip = useEditorStore((s) => s.applyFadeInToClip);

  const clip = clips[activeClipIndex];
  const clipDur = clip ? Math.max(0.1, clip.end - clip.start) : 1;
  const localT = clip ? Math.max(0, Math.min(clipDur, currentTime - clip.start)) : 0;
  const keys = clip?.keyframes ?? [];
  const active = clip ? keyframesActive(clip) : false;
  const resolved = useMemo(() => sampleKeyframes(keys, localT, clipDur), [keys, localT, clipDur]);

  if (!clip) {
    return (
      <div className="panel pad">
        <h3 className="panel-title">Keyframes</h3>
        <p className="empty-body">Select a clip to edit keyframes.</p>
      </div>
    );
  }

  function setPropAtPlayhead(prop: keyof KeyframeProps, value: number) {
    upsertClipKeyframe(activeClipIndex, Number(localT.toFixed(3)), { [prop]: value }, 'ease-in-out');
  }

  function togglePropKey(prop: keyof KeyframeProps) {
    const existing = findKeyAtTime(keys, localT);
    if (existing && existing.props[prop] !== undefined) {
      // remove this prop from the key (delete key if empty)
      const nextProps = { ...existing.props };
      delete nextProps[prop];
      if (Object.keys(nextProps).length === 0) {
        removeClipKeyframe(activeClipIndex, existing.id);
      } else {
        upsertClipKeyframe(activeClipIndex, existing.t, nextProps, existing.easing);
      }
    } else {
      setPropAtPlayhead(prop, resolved[prop]);
    }
  }

  return (
    <div className="panel pad">
      <h3 className="panel-title">
        Keyframes · <span className="mono">{clip.id}</span>
      </h3>
      <p className="empty-body">
        Playhead at <span className="mono">{formatTime(localT)}</span> inside clip
        ({formatTime(clipDur)}). Keyframes <strong>override</strong> preset motion when enabled.
      </p>

      <div className="kf-toolbar">
        <button type="button" className="btn btn-primary btn-xs" onClick={() => applyZoomToClip(activeClipIndex, 'in')}>
          🔍 Zoom In 1→1.15
        </button>
        <button type="button" className="btn btn-primary btn-xs" onClick={() => applyZoomToClip(activeClipIndex, 'out')}>
          🔎 Zoom Out 1.15→1
        </button>
        <button type="button" className="btn btn-xs" onClick={() => applyFadeInToClip(activeClipIndex, 0.4)}>
          🌅 Fade In
        </button>
        <button
          type="button"
          className={`btn btn-xs${active ? ' btn-primary' : ''}`}
          onClick={() => setClipUseKeyframes(activeClipIndex, !active)}
          disabled={keys.length < 2 && !active}
        >
          {active ? '✓ Overrides ON' : 'Override presets'}
        </button>
        <button type="button" className="btn btn-xs btn-danger" onClick={() => clearClipKeyframes(activeClipIndex)}>
          Clear
        </button>
      </div>

      <div className="kf-props">
        {PROP_KEYS.map((prop) => {
          const bounds = KEYFRAME_PROP_BOUNDS[prop];
          const value = resolved[prop];
          const keyHere = findKeyAtTime(keys, localT);
          const hasKey = Boolean(keyHere && keyHere.props[prop] !== undefined);
          return (
            <div key={prop} className="kf-row">
              <button
                type="button"
                className={`kf-diamond${hasKey ? ' is-on' : ''}`}
                title={hasKey ? 'Remove key at playhead' : 'Add key at playhead'}
                onClick={() => togglePropKey(prop)}
                aria-label={`Toggle keyframe for ${PROP_LABELS[prop]}`}
              >
                ◆
              </button>
              <span className="kf-label">{PROP_LABELS[prop]}</span>
              <input
                type="range"
                min={bounds.min}
                max={bounds.max}
                step={bounds.step}
                value={value}
                onChange={(e) => setPropAtPlayhead(prop, Number(e.target.value))}
                aria-label={PROP_LABELS[prop]}
              />
              <input
                type="number"
                className="select select-xs kf-num"
                min={bounds.min}
                max={bounds.max}
                step={bounds.step}
                value={Number(value.toFixed(2))}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v)) setPropAtPlayhead(prop, v);
                }}
              />
            </div>
          );
        })}
      </div>

      {keys.length > 0 ? (
        <div className="kf-timeline-wrap">
          <div className="kf-timeline-label">Timeline ({keys.length} keys)</div>
          <div className="kf-timeline" data-testid="kf-timeline">
            <div className="kf-track">
              {keys.map((k) => (
                <button
                  key={k.id}
                  type="button"
                  className="kf-key"
                  style={{ left: `${Math.min(100, Math.max(0, (k.t / clipDur) * 100))}%` }}
                  title={`${formatTime(k.t)} · ${k.easing}`}
                  onClick={() => moveClipKeyframe(activeClipIndex, k.id, k.t)}
                  aria-label={`Keyframe at ${k.t.toFixed(2)}s`}
                >
                  ◆
                </button>
              ))}
            </div>
          </div>
          <div className="kf-key-list">
            {keys.map((k) => (
              <div key={k.id} className="kf-key-row">
                <span className="mono meta">{formatTime(k.t)}</span>
                <select
                  className="select select-xs"
                  value={k.easing}
                  onChange={(e) =>
                    upsertClipKeyframe(activeClipIndex, k.t, k.props, e.target.value as KeyframeEasing)
                  }
                  aria-label={`Easing for key ${k.id}`}
                >
                  {KEYFRAME_EASINGS.map((e) => (
                    <option key={e} value={e}>
                      {e}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  className="select select-xs"
                  step={0.05}
                  min={0}
                  max={clipDur}
                  value={Number(k.t.toFixed(2))}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v)) moveClipKeyframe(activeClipIndex, k.id, v);
                  }}
                  aria-label={`Time for key ${k.id}`}
                />
                <button
                  type="button"
                  className="btn btn-xs btn-danger"
                  onClick={() => removeClipKeyframe(activeClipIndex, k.id)}
                >
                  ✕
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="empty-state">
          <div className="empty-title">No keyframes yet</div>
          <p className="empty-body">
            Use Zoom In / Zoom Out / Fade In, or click ◆ next to a property to key it at the playhead.
          </p>
        </div>
      )}
    </div>
  );
}

/** Ensure keyframe ids are unique when bulk-importing (used by tests / paste). */
export { nextKeyframeId };
