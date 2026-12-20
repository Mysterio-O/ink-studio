import { useEffect, useRef, useState } from 'react';
import { useEditorStore, selectActiveClipIndex } from '../state/store';
import { formatTime } from '../lib/format';
import type {
  OverlayType,
  OverlayPosition,
  OverlayAccent,
  GfxCardShape,
  GfxCardAnim,
  GfxInnerAnim,
  GfxInnerExitMode,
  SfxCue,
  ClipTransition,
} from '../types/project';
import {
  OVERLAY_TYPES,
  OVERLAY_POSITIONS,
  OVERLAY_ACCENTS,
  CLIP_TRANSITIONS,
  TRANSITION_DEFAULT_DURATIONS,
  GFX_CARD_SHAPES,
  GFX_CARD_ANIMS,
  GFX_INNER_ANIMS,
  GFX_INNER_EXIT_MODES,
} from '../types/project';
import { listThemes } from '../engine/gfxThemes';
import { GFX_ACCENTS, resolveOverlayPalette } from '../engine/gfxDraw';
import {
  GFX_CARD_ANIM_ENTRY_LABELS,
  GFX_CARD_ANIM_EXIT_LABELS,
  GFX_INNER_ANIM_LABELS,
  GFX_INNER_EXIT_LABELS,
  resolveOverlayAnim,
} from '../engine/gfxAnim';
import {
  MASTER_SFX_FILES,
  autoLoadSfxFolder,
  decodeAndRegisterSfxFiles,
  listLoadedSfxNames,
  makeSfxCue,
  resolveSfxBuffer,
  sfxLoadedCount,
  subscribeSfxRegistry,
} from '../engine/sfxLibrary';
import { playDecodedSfxBuffer } from '../engine/liveAudio';
import { autoPlanSfxCues } from '../engine/sfxAutoPlan';
import type { VideoFitMode } from '../engine/mediaElements';

export function EffectsPanel() {
  const zoomIntensity = useEditorStore((s) => s.zoomIntensity);
  const transDuration = useEditorStore((s) => s.transDuration);
  const cameraFloat = useEditorStore((s) => s.cameraFloat);
  const vignette = useEditorStore((s) => s.vignette);
  const showPlaceholderBadges = useEditorStore((s) => s.showPlaceholderBadges);
  const setZoomIntensity = useEditorStore((s) => s.setZoomIntensity);
  const setTransDuration = useEditorStore((s) => s.setTransDuration);
  const setCameraFloat = useEditorStore((s) => s.setCameraFloat);
  const setVignette = useEditorStore((s) => s.setVignette);
  const setShowPlaceholderBadges = useEditorStore((s) => s.setShowPlaceholderBadges);
  const clips = useEditorStore((s) => s.clips);
  const currentTime = useEditorStore((s) => s.currentTime);
  const activeClipIndex = selectActiveClipIndex({ clips, currentTime });
  const setClipTransition = useEditorStore((s) => s.setClipTransition);
  const setClipTransDur = useEditorStore((s) => s.setClipTransDur);

  const activeClip = clips[activeClipIndex];

  return (
    <div className="panel pad">
      <h3 className="panel-title">Motion & Transitions</h3>
      <label className="field">
        <span>Default transition duration · {transDuration.toFixed(2)}s</span>
        <input
          type="range"
          min={0}
          max={1.5}
          step={0.01}
          value={transDuration}
          onChange={(e) => setTransDuration(Number(e.target.value))}
        />
      </label>
      <label className="field">
        <span>Zoom intensity · {(zoomIntensity * 100).toFixed(0)}%</span>
        <input
          type="range"
          min={0}
          max={0.3}
          step={0.01}
          value={zoomIntensity}
          onChange={(e) => setZoomIntensity(Number(e.target.value))}
        />
      </label>

      <div className="row" style={{ alignItems: 'center' }}>
        <label className="check-field">
          <input
            type="checkbox"
            checked={cameraFloat}
            onChange={(e) => setCameraFloat(e.target.checked)}
          />
          <span>Camera float</span>
        </label>
        <label className="check-field">
          <input
            type="checkbox"
            checked={vignette}
            onChange={(e) => setVignette(e.target.checked)}
          />
          <span>Vignette</span>
        </label>
        <label className="check-field">
          <input
            type="checkbox"
            checked={showPlaceholderBadges}
            onChange={(e) => setShowPlaceholderBadges(e.target.checked)}
          />
          <span>Storyboard badges</span>
        </label>
      </div>

      <h3 className="panel-title">Transition library</h3>
      <p className="empty-body">
        Click a style to apply to the clip under the playhead
        {activeClip ? ` (${activeClip.id})` : ''}. Per-clip duration is edited on the clip row.
      </p>
      <div className="trans-grid" data-testid="transition-library">
        {CLIP_TRANSITIONS.map((t) => (
          <button
            key={t}
            type="button"
            className={`trans-card${activeClip?.transition === t ? ' is-on' : ''}`}
            disabled={!activeClip}
            onClick={() => {
              if (!activeClip) return;
              setClipTransition(activeClipIndex, t as ClipTransition);
              setClipTransDur(activeClipIndex, t === 'cut' ? 0 : TRANSITION_DEFAULT_DURATIONS[t]);
            }}
            aria-label={`Apply transition ${t}`}
          >
            <span className="trans-card-name">{t}</span>
            <span className="meta">
              {t === 'cut' ? '0s' : `${(TRANSITION_DEFAULT_DURATIONS[t] ?? 0.3).toFixed(2)}s`}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function CaptionsPanel() {
  const captionsEnabled = useEditorStore((s) => s.captionsEnabled);
  const captionOffsetSec = useEditorStore((s) => s.captionOffsetSec);
  const trailingSilenceSec = useEditorStore((s) => s.trailingSilenceSec);
  const captionStyle = useEditorStore((s) => s.captionStyle);
  const capWordsPerChunk = useEditorStore((s) => s.capWordsPerChunk);
  const capWordGapPx = useEditorStore((s) => s.capWordGapPx);
  const capFontSize = useEditorStore((s) => s.capFontSize);
  const capYPos = useEditorStore((s) => s.capYPos);
  const capHighlightColor = useEditorStore((s) => s.capHighlightColor);
  const capFontFamily = useEditorStore((s) => s.capFontFamily);
  const setCaptionsEnabled = useEditorStore((s) => s.setCaptionsEnabled);
  const setCaptionOffset = useEditorStore((s) => s.setCaptionOffset);
  const setTrailingSilence = useEditorStore((s) => s.setTrailingSilence);
  const setCaptionStyle = useEditorStore((s) => s.setCaptionStyle);
  const setCapWordsPerChunk = useEditorStore((s) => s.setCapWordsPerChunk);
  const setCapWordGapPx = useEditorStore((s) => s.setCapWordGapPx);
  const setCapFontSize = useEditorStore((s) => s.setCapFontSize);
  const setCapYPos = useEditorStore((s) => s.setCapYPos);
  const setCapHighlightColor = useEditorStore((s) => s.setCapHighlightColor);
  const setCapFontFamily = useEditorStore((s) => s.setCapFontFamily);

  return (
    <div className="panel pad">
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <h3 className="panel-title" style={{ margin: 0 }}>
          Captions
        </h3>
        <label className="check-field">
          <input
            type="checkbox"
            checked={captionsEnabled}
            onChange={(e) => setCaptionsEnabled(e.target.checked)}
          />
          <span>Show captions</span>
        </label>
      </div>
      <label className="field">
        <span>Style</span>
        <select
          className="select"
          value={captionStyle}
          onChange={(e) => setCaptionStyle(e.target.value as typeof captionStyle)}
          aria-label="Caption style"
        >
          <option value="ink-karaoke">Ink Karaoke</option>
          <option value="hormozi-punch">Hormozi Punch (2-word)</option>
          <option value="doc-box">Documentary Box</option>
          <option value="clean-outline">Clean Outline</option>
        </select>
      </label>
      <div className="row">
        <label className="field" style={{ flex: 1 }}>
          <span>Font family</span>
          <select
            className="select"
            value={capFontFamily}
            onChange={(e) => setCapFontFamily(e.target.value)}
            aria-label="Caption font family"
          >
            <option value="Inter">Inter</option>
            <option value="Space Grotesk">Space Grotesk</option>
            <option value="Bebas Neue">Bebas Neue</option>
            <option value="Impact">Impact</option>
          </select>
        </label>
        <label className="field">
          <span>Highlight color</span>
          <input
            type="color"
            value={capHighlightColor}
            onChange={(e) => setCapHighlightColor(e.target.value)}
          />
        </label>
      </div>
      <label className="field">
        <span>Words per line · {capWordsPerChunk} words</span>
        <input
          type="range"
          min={1}
          max={10}
          step={1}
          value={capWordsPerChunk}
          onChange={(e) => setCapWordsPerChunk(Number(e.target.value))}
        />
      </label>
      <label className="field">
        <span>Font size (1080p ref) · {capFontSize}px</span>
        <input
          type="range"
          min={24}
          max={96}
          value={capFontSize}
          onChange={(e) => setCapFontSize(Number(e.target.value))}
        />
      </label>
      <label className="field">
        <span>Word spacing · {capWordGapPx}px</span>
        <input
          type="range"
          min={8}
          max={44}
          value={capWordGapPx}
          onChange={(e) => setCapWordGapPx(Number(e.target.value))}
        />
      </label>
      <label className="field">
        <span>Vertical position · {(capYPos * 100).toFixed(0)}%</span>
        <input
          type="range"
          min={0.35}
          max={0.96}
          step={0.01}
          value={capYPos}
          onChange={(e) => setCapYPos(Number(e.target.value))}
        />
      </label>
      <label className="field">
        <span>
          Caption offset · {captionOffsetSec >= 0 ? '+' : ''}
          {captionOffsetSec.toFixed(2)}s
        </span>
        <input
          type="range"
          min={-2}
          max={2}
          step={0.01}
          value={captionOffsetSec}
          onChange={(e) => setCaptionOffset(Number(e.target.value))}
        />
      </label>
      <label className="field">
        <span>Trailing silence · {trailingSilenceSec.toFixed(2)}s</span>
        <input
          type="range"
          min={0}
          max={2}
          step={0.01}
          value={trailingSilenceSec}
          onChange={(e) => setTrailingSilence(Number(e.target.value))}
        />
      </label>
    </div>
  );
}

export function AudioPanel() {
  const clips = useEditorStore((s) => s.clips);
  const totalDuration = useEditorStore((s) => s.totalDuration);
  const applyVoiceSnapClips = useEditorStore((s) => s.applyVoiceSnapClips);
  const calibrateDurationByWordWeight = useEditorStore((s) => s.calibrateDurationByWordWeight);
  const importSrtText = useEditorStore((s) => s.importSrtText);
  const showToast = useEditorStore((s) => s.showToast);

  const voiceName = useEditorStore((s) => s.voiceoverName);
  const voiceDur = useEditorStore((s) => s.voiceoverDurationSec);
  const voicePauses = useEditorStore((s) => s.voiceoverBreathPauses);
  const voiceBars = useEditorStore((s) => s.voiceoverBars);
  const voiceEnvelope = useEditorStore((s) => s.voiceoverEnvelope);

  const bgmName = useEditorStore((s) => s.bgmName);
  const bgmVolume = useEditorStore((s) => s.bgmVolume);
  const setBgmVolume = useEditorStore((s) => s.setBgmVolume);
  const bgmDuckingEnabled = useEditorStore((s) => s.bgmDuckingEnabled);
  const bgmDuckDb = useEditorStore((s) => s.bgmDuckDb);
  const masteringEnabled = useEditorStore((s) => s.masteringEnabled);
  const targetLufs = useEditorStore((s) => s.targetLufs);
  const setBgmDuckingEnabled = useEditorStore((s) => s.setBgmDuckingEnabled);
  const setBgmDuckDb = useEditorStore((s) => s.setBgmDuckDb);
  const setMasteringEnabled = useEditorStore((s) => s.setMasteringEnabled);
  const setTargetLufs = useEditorStore((s) => s.setTargetLufs);

  const videoFitMode = useEditorStore((s) => s.videoFitMode);
  const videoFoleyVolume = useEditorStore((s) => s.videoFoleyVolume);
  const setVideoFitMode = useEditorStore((s) => s.setVideoFitMode);
  const setVideoFoleyVolume = useEditorStore((s) => s.setVideoFoleyVolume);

  const [busy, setBusy] = useState(false);
  const [loudnessReport, setLoudnessReport] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const srtRef = useRef<HTMLInputElement | null>(null);
  const bgmRef = useRef<HTMLInputElement | null>(null);

  async function onAnalyzeLoudness() {
    const s = useEditorStore.getState();
    if (!s.voiceoverBuffer && !s.bgmBuffer) {
      showToast('Load voiceover or BGM audio first to analyze loudness');
      return;
    }
    setBusy(true);
    try {
      const { measureAudioBufferLoudness } = await import('../engine/audioMastering');
      const { renderMixedAudioBufferOffline } = await import('../engine/export');
      const sampleDur = Math.min(Math.max(5, s.totalDuration || 30), 60);
      const rawMix = await renderMixedAudioBufferOffline({
        stopTimeSec: sampleDur,
        voiceover: s.voiceoverBuffer,
        bgm: s.bgmBuffer,
        bgmVolume: s.bgmVolume,
        autoDuckBgm: s.bgmDuckingEnabled,
        bgmDuckDb: s.bgmDuckDb,
        sfxCues: s.sfxCues,
        sfxEnabled: s.sfxEnabled,
        sfxMasterGain: s.sfxMasterGain,
        masterToLufs: null,
      });
      if (!rawMix) return;
      const before = measureAudioBufferLoudness(rawMix);
      const masteredMix = await renderMixedAudioBufferOffline({
        stopTimeSec: sampleDur,
        voiceover: s.voiceoverBuffer,
        bgm: s.bgmBuffer,
        bgmVolume: s.bgmVolume,
        autoDuckBgm: s.bgmDuckingEnabled,
        bgmDuckDb: s.bgmDuckDb,
        sfxCues: s.sfxCues,
        sfxEnabled: s.sfxEnabled,
        sfxMasterGain: s.sfxMasterGain,
        masterToLufs: s.masteringEnabled ? s.targetLufs : null,
      });
      const after = masteredMix ? measureAudioBufferLoudness(masteredMix) : before;
      const fmt = (v: number) => (Number.isFinite(v) ? `${v.toFixed(1)}` : '-∞');
      setLoudnessReport(
        `Raw: ${fmt(before.integratedLufs)} LUFS (${fmt(before.samplePeakDbfs)} dBFS) → Export: ${fmt(after.integratedLufs)} LUFS (${fmt(after.samplePeakDbfs)} dBFS)`,
      );
    } catch (e) {
      showToast(`⚠️ Loudness check failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  async function onFile(file: File) {
    setBusy(true);
    try {
      const { loadVoiceoverFile, waveformBars } = await import('../engine/voiceover');
      const result = await loadVoiceoverFile(file);
      useEditorStore
        .getState()
        .setVoiceoverBuffer(
          result.buffer,
          file.name,
          result.durationSec,
          result.breathPauseCount,
          result.envelope,
          waveformBars(result.envelope, 48),
          result.blob,
        );
    } catch (e) {
      showToast(`⚠️ Voiceover decode failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  async function onBgmFile(file: File) {
    setBusy(true);
    try {
      const { loadBgmFile } = await import('../engine/voiceover');
      const result = await loadBgmFile(file);
      useEditorStore.getState().setBgmBuffer(result.buffer, file.name, result.blob);
    } catch (e) {
      showToast(`⚠️ BGM decode failed: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  async function onSrtFile(file: File) {
    try {
      const text = await file.text();
      importSrtText(text);
      showToast(`🎙️ Synced timeline & captions to ${file.name}`);
    } catch (e) {
      showToast(`⚠️ SRT import failed: ${(e as Error).message}`);
    }
  }

  async function onSnapCuts() {
    if (clips.length < 2) {
      showToast('Need at least 2 clips to snap cuts');
      return;
    }
    setBusy(true);
    try {
      const { applyVoiceSnap } = await import('../engine/voiceover');
      const result = applyVoiceSnap(clips, voiceEnvelope, voiceDur > 0 ? voiceDur : undefined);
      applyVoiceSnapClips(result.clips, result.totalDuration, result.mode);
      showToast(
        result.mode === 'voice-energy'
          ? '⚡ Cuts snapped to voice energy + breath pauses (captions, SFX & GFX synced)'
          : '⚖️ Cuts synced by syllable weight (load voiceover for energy snap)',
      );
    } catch (e) {
      showToast(`⚠️ ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel pad">
      <h3 className="panel-title">Voiceover & cut sync</h3>
      <p className="empty-body">
        Load a voiceover for sample-locked preview audio and speech-energy word/cut sync.
      </p>
      <div className="modal-actions" style={{ justifyContent: 'flex-start', flexWrap: 'wrap' }}>
        <button
          type="button"
          className="btn btn-primary btn-xs"
          onClick={() => fileRef.current?.click()}
          disabled={busy}
        >
          🎧 Load voiceover
        </button>
        <button
          type="button"
          className="btn btn-xs"
          onClick={onSnapCuts}
          disabled={busy || clips.length < 2}
        >
          ⚡ Snap cuts to voice
        </button>
        <button
          type="button"
          className="btn btn-xs"
          onClick={() => calibrateDurationByWordWeight(voiceDur > 0 ? voiceDur : totalDuration)}
          disabled={busy || clips.length === 0}
        >
          ⚖️ Word Sync
        </button>
        <button
          type="button"
          className="btn btn-xs"
          onClick={() => srtRef.current?.click()}
          disabled={busy || clips.length === 0}
        >
          🎙️ .SRT Sync
        </button>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="audio/*,video/*"
        hidden
        aria-label="Load voiceover audio panel"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void onFile(f);
          e.target.value = '';
        }}
      />
      <input
        ref={srtRef}
        type="file"
        accept=".srt,.vtt,text/plain"
        hidden
        aria-label="Import SRT transcript"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void onSrtFile(f);
          e.target.value = '';
        }}
      />
      {voiceName ? (
        <div className="voice-info">
          <div className="meta">
            <span className="mono">{voiceName}</span> · {voiceDur.toFixed(1)}s ·{' '}
            {voicePauses} breath pauses
          </div>
          <div className="mini-wave" data-testid="mini-wave" aria-hidden>
            {voiceBars.map((b, i) => (
              <span key={i} style={{ height: `${Math.max(8, b * 100)}%` }} />
            ))}
          </div>
        </div>
      ) : (
        <p className="empty-body">
          No voiceover loaded yet. Click <strong>🎧 Load voiceover</strong> above or{' '}
          <strong>🎧 Load Audio</strong> in the top toolbar.
        </p>
      )}

      <hr className="divider" />

      <h3 className="panel-title">Background music (BGM)</h3>
      <div className="row" style={{ alignItems: 'center' }}>
        <button type="button" className="btn btn-xs" onClick={() => bgmRef.current?.click()} disabled={busy}>
          🎵 {bgmName ? 'Change BGM' : 'Load BGM'}
        </button>
        {bgmName ? (
          <>
            <span className="meta mono">{bgmName}</span>
            <button
              type="button"
              className="btn btn-xs btn-danger"
              onClick={() => useEditorStore.getState().setBgmBuffer(null, null, null)}
            >
              Clear
            </button>
          </>
        ) : (
          <span className="meta">Optional looping bed (mixed live & in MP4 export)</span>
        )}
      </div>
      <input
        ref={bgmRef}
        type="file"
        accept="audio/*"
        hidden
        aria-label="Load background music"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void onBgmFile(f);
          e.target.value = '';
        }}
      />
      <label className="field">
        <span>BGM volume · {Math.round(bgmVolume * 100)}%</span>
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={bgmVolume}
          onChange={(e) => setBgmVolume(Number(e.target.value))}
          aria-label="BGM volume"
        />
      </label>

      <label className="toggle">
        <input
          type="checkbox"
          checked={bgmDuckingEnabled}
          onChange={(e) => setBgmDuckingEnabled(e.target.checked)}
        />
        <span>Auto-duck BGM under voiceover</span>
      </label>

      {bgmDuckingEnabled ? (
        <label className="field">
          <span>Duck attenuation · -{bgmDuckDb} dB</span>
          <input
            type="range"
            min={2}
            max={18}
            step={1}
            value={bgmDuckDb}
            onChange={(e) => setBgmDuckDb(Number(e.target.value))}
            aria-label="BGM duck depth"
          />
        </label>
      ) : null}

      <hr className="divider" />

      <h3 className="panel-title">Broadcast loudness mastering</h3>
      <label className="toggle">
        <input
          type="checkbox"
          checked={masteringEnabled}
          onChange={(e) => setMasteringEnabled(e.target.checked)}
        />
        <span>Normalize export mix to {targetLufs} LUFS (-1.5 dBFS ceiling)</span>
      </label>
      {masteringEnabled ? (
        <label className="field">
          <span>Target loudness · {targetLufs} LUFS (YouTube: -14)</span>
          <input
            type="range"
            min={-20}
            max={-10}
            step={0.5}
            value={targetLufs}
            onChange={(e) => setTargetLufs(Number(e.target.value))}
            aria-label="Target LUFS"
          />
        </label>
      ) : null}
      <div className="row" style={{ alignItems: 'center' }}>
        <button
          type="button"
          className="btn btn-xs"
          disabled={busy}
          onClick={() => void onAnalyzeLoudness()}
        >
          📊 Analyze Loudness
        </button>
        {loudnessReport ? <span className="meta mono">{loudnessReport}</span> : null}
      </div>

      <hr className="divider" />

      <h3 className="panel-title">Hybrid video clip fit & foley</h3>
      <label className="field">
        <span>Video timing fit mode</span>
        <select
          className="select"
          value={videoFitMode}
          onChange={(e) => setVideoFitMode(e.target.value as VideoFitMode)}
          aria-label="Video fit mode"
        >
          <option value="autofit">Auto-Fit speed (0.45×–2.0× to fill scene)</option>
          <option value="loop">Seamless loop</option>
          <option value="hold">1× speed & hold last frame</option>
        </select>
      </label>
      <label className="field">
        <span>
          Video clip foley volume ·{' '}
          {videoFoleyVolume <= 0.01 ? '0% (Muted)' : `${Math.round(videoFoleyVolume * 100)}%`}
        </span>
        <input
          type="range"
          min={0}
          max={1}
          step={0.01}
          value={videoFoleyVolume}
          onChange={(e) => setVideoFoleyVolume(Number(e.target.value))}
          aria-label="Video foley volume"
        />
      </label>
    </div>
  );
}

export function SfxPanel() {
  const sfxCues = useEditorStore((s) => s.sfxCues);
  const clips = useEditorStore((s) => s.clips);
  const selectedSfxId = useEditorStore((s) => s.selectedSfxId);
  const setSelectedSfxId = useEditorStore((s) => s.setSelectedSfxId);
  const nudgeSfxCue = useEditorStore((s) => s.nudgeSfxCue);
  const snapSfxCueToPlayhead = useEditorStore((s) => s.snapSfxCueToPlayhead);
  const reanchorSfxCues = useEditorStore((s) => s.reanchorSfxCues);
  const removeSfxCue = useEditorStore((s) => s.removeSfxCue);
  const updateSfxCue = useEditorStore((s) => s.updateSfxCue);
  const addSfxCue = useEditorStore((s) => s.addSfxCue);
  const currentTime = useEditorStore((s) => s.currentTime);
  const setCurrentTime = useEditorStore((s) => s.setCurrentTime);
  const sfxEnabled = useEditorStore((s) => s.sfxEnabled);
  const sfxMasterGain = useEditorStore((s) => s.sfxMasterGain);
  const setSfxEnabled = useEditorStore((s) => s.setSfxEnabled);
  const setSfxMasterGain = useEditorStore((s) => s.setSfxMasterGain);
  const replaceSfxCues = useEditorStore((s) => s.replaceSfxCues);
  const overlays = useEditorStore((s) => s.overlays);
  const showToast = useEditorStore((s) => s.showToast);

  const [libraryOpen, setLibraryOpen] = useState(false);
  const [loadedCount, setLoadedCount] = useState(() => sfxLoadedCount());
  const [, setRegistryTick] = useState(0);
  const sfxUploadRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setLoadedCount(sfxLoadedCount());
    return subscribeSfxRegistry(() => {
      setLoadedCount(sfxLoadedCount());
      setRegistryTick((x) => x + 1);
    });
  }, []);

  const allSoundFiles = Array.from(new Set([...MASTER_SFX_FILES, ...listLoadedSfxNames()]));

  function addCue(file: string) {
    const n = sfxCues.length + 1;
    const activeIdx = selectActiveClipIndex({ clips, currentTime });
    const activeClipId = activeIdx >= 0 ? clips[activeIdx]?.id ?? '' : '';
    const cue = makeSfxCue(`SFX-${String(n).padStart(3, '0')}`, file, currentTime, {
      clipId: activeClipId,
      reason: 'Added at playhead',
    });
    addSfxCue(cue as SfxCue);
    setSelectedSfxId(cue.id);
    playDecodedSfxBuffer(file, cue.volumeDb, sfxMasterGain);
    showToast(`🔊 ${file} @ ${formatTime(currentTime)}`);
  }

  async function onUploadSfxFiles(list: FileList | null) {
    if (!list || list.length === 0) return;
    try {
      const res = await decodeAndRegisterSfxFiles(Array.from(list));
      showToast(`🔊 Loaded ${res.loaded} SFX file(s) into memory`);
    } catch (e) {
      showToast(`⚠️ SFX decode failed: ${(e as Error).message}`);
    }
  }

  async function onReloadDefaultFolder() {
    const res = await autoLoadSfxFolder('./sfx/');
    const ok = res.filter((r) => r.ok).length;
    showToast(
      ok > 0
        ? `🔊 Loaded ${ok}/${MASTER_SFX_FILES.length} built-in SFX from ./sfx/`
        : '⚠️ Could not load ./sfx/ — upload .wav/.mp3 files manually',
    );
  }

  function onAutoPlanSfx() {
    if (clips.length === 0) return;
    const plan = autoPlanSfxCues(clips, overlays, sfxCues, {
      minSpacingSec: 2.2,
      includeKeywords: true,
      replaceExisting: false,
    });
    if (plan.addedCount === 0) {
      showToast('✨ SFX timeline already looks well balanced (0 new cues needed)');
      return;
    }
    replaceSfxCues(plan.cues, `Auto-plan +${plan.addedCount} SFX`);
    showToast(`✨ Added ${plan.addedCount} smart SFX cues (Undo supported)`);
  }

  function onAudition(cue: SfxCue) {
    const ok = playDecodedSfxBuffer(cue.file, cue.volumeDb, sfxMasterGain);
    if (!ok) {
      showToast(`⚠️ ${cue.file} not decoded yet — click "↻ Auto ./sfx/" or "+ Load .WAV"`);
    }
  }

  return (
    <div className="panel">
      <div className="panel-toolbar" style={{ flexWrap: 'wrap' }}>
        <h3 className="panel-title" style={{ margin: 0 }}>
          SFX cues ({sfxCues.length})
        </h3>
        <span className="badge badge-arch" data-testid="sfx-loaded-badge">
          {loadedCount}/{Math.max(MASTER_SFX_FILES.length, loadedCount)} wav ready
        </span>
        <button
          type="button"
          className="btn btn-xs"
          onClick={() => setLibraryOpen((v) => !v)}
          aria-label="Open SFX library"
        >
          📚 Library
        </button>
        <button
          type="button"
          className="btn btn-xs"
          onClick={() => sfxUploadRef.current?.click()}
          title="Upload custom .wav / .mp3 sound effects"
        >
          + Load .WAV
        </button>
        <button
          type="button"
          className="btn btn-xs"
          onClick={() => void onReloadDefaultFolder()}
          title="Reload built-in ./sfx/ folder"
        >
          ↻ ./sfx/
        </button>
        {sfxCues.length > 0 ? (
          <button
            type="button"
            className="btn btn-xs"
            onClick={() => reanchorSfxCues()}
            title="Re-align SFX cue times to their anchored clipId start times"
          >
            🔗 Sync
          </button>
        ) : null}
        <button
          type="button"
          className="btn btn-xs"
          onClick={onAutoPlanSfx}
          disabled={clips.length === 0}
          title="Automatically add editorial SFX cues for GFX overlays, transitions, and spoken keywords"
        >
          ✨ Auto-Plan
        </button>
        <button
          type="button"
          className="btn btn-primary btn-xs"
          onClick={() => addCue('ui_pop_1.wav')}
        >
          + Add at playhead
        </button>
        <input
          ref={sfxUploadRef}
          type="file"
          accept="audio/*,.wav,.mp3,.ogg"
          multiple
          hidden
          aria-label="Upload custom SFX files"
          onChange={(e) => {
            void onUploadSfxFiles(e.target.files);
            e.target.value = '';
          }}
        />
      </div>

      <div className="panel-toolbar" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <label className="check-field">
          <input
            type="checkbox"
            checked={sfxEnabled}
            onChange={(e) => setSfxEnabled(e.target.checked)}
          />
          <span>SFX enabled</span>
        </label>
        <label className="check-field" style={{ flex: 1, maxWidth: 220 }}>
          <span className="meta">Master {Math.round(sfxMasterGain * 100)}%</span>
          <input
            type="range"
            min={0}
            max={2.5}
            step={0.05}
            value={sfxMasterGain}
            onChange={(e) => setSfxMasterGain(Number(e.target.value))}
            aria-label="SFX master gain"
          />
        </label>
      </div>

      {libraryOpen ? (
        <div className="sfx-library" data-testid="sfx-library">
          {MASTER_SFX_FILES.map((f) => (
            <button key={f} type="button" className="btn btn-xs" onClick={() => addCue(f)}>
              + {f}
            </button>
          ))}
        </div>
      ) : null}

      <div className="list">
        {sfxCues.map((cue) => {
          const effT = Math.max(0, (Number(cue.time) || 0) + (Number(cue.offsetSec) || 0));
          const hasBuf = Boolean(resolveSfxBuffer(cue.file));
          return (
            <div
              key={cue.id}
              className={`list-row${selectedSfxId === cue.id ? ' is-active' : ''}`}
              data-testid="sfx-row"
              onClick={() => setSelectedSfxId(cue.id)}
              style={cue.enabled === false ? { opacity: 0.55 } : undefined}
            >
              <div className="list-row-top">
                <strong className="mono">{cue.id}</strong>
                {cue.clipId ? <span className="badge badge-img">{cue.clipId}</span> : null}
                <select
                  className="select select-xs mono"
                  value={cue.file}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => updateSfxCue(cue.id, { file: e.target.value })}
                  aria-label={`SFX file for ${cue.id}`}
                >
                  {allSoundFiles.map((fn) => (
                    <option key={fn} value={fn}>
                      {resolveSfxBuffer(fn) ? '✓ ' : '⚠ '}
                      {fn}
                    </option>
                  ))}
                  {!allSoundFiles.includes(cue.file) ? (
                    <option value={cue.file}>⚠ {cue.file}</option>
                  ) : null}
                </select>
                <button
                  type="button"
                  className="btn btn-xs mono"
                  onClick={(e) => {
                    e.stopPropagation();
                    setCurrentTime(effT);
                  }}
                  title="Jump playhead to SFX cue"
                >
                  {formatTime(effT)}
                </button>
                <button
                  type="button"
                  className="btn btn-xs btn-primary"
                  onClick={(e) => {
                    e.stopPropagation();
                    onAudition(cue);
                  }}
                  aria-label={`Audition ${cue.id}`}
                >
                  {hasBuf ? '▶ Test' : '⚠ Missing'}
                </button>
              </div>
              <div className="list-row-actions" style={{ marginTop: '0.35rem' }}>
                <button
                  type="button"
                  className="btn btn-xs"
                  onClick={(e) => {
                    e.stopPropagation();
                    nudgeSfxCue(cue.id, -0.5);
                  }}
                >
                  -0.5s
                </button>
                <button
                  type="button"
                  className="btn btn-xs"
                  onClick={(e) => {
                    e.stopPropagation();
                    nudgeSfxCue(cue.id, -0.1);
                  }}
                >
                  -0.1s
                </button>
                <button
                  type="button"
                  className="btn btn-xs"
                  onClick={(e) => {
                    e.stopPropagation();
                    nudgeSfxCue(cue.id, 0.1);
                  }}
                >
                  +0.1s
                </button>
                <button
                  type="button"
                  className="btn btn-xs"
                  onClick={(e) => {
                    e.stopPropagation();
                    nudgeSfxCue(cue.id, 0.5);
                  }}
                >
                  +0.5s
                </button>
                <button
                  type="button"
                  className="btn btn-xs"
                  onClick={(e) => {
                    e.stopPropagation();
                    snapSfxCueToPlayhead(cue.id);
                  }}
                  title="Move cue to current playhead"
                >
                  📍 Here
                </button>
                <label
                  className="check-field"
                  onClick={(e) => e.stopPropagation()}
                  style={{ marginLeft: 'auto' }}
                >
                  <span className="mono meta">{cue.volumeDb}dB</span>
                  <input
                    type="range"
                    min={-36}
                    max={0}
                    step={1}
                    value={cue.volumeDb}
                    onChange={(e) => updateSfxCue(cue.id, { volumeDb: Number(e.target.value) })}
                    style={{ width: 68 }}
                    aria-label={`Volume for ${cue.id}`}
                  />
                </label>
                <button
                  type="button"
                  className="btn btn-xs"
                  onClick={(e) => {
                    e.stopPropagation();
                    updateSfxCue(cue.id, { enabled: !cue.enabled });
                  }}
                >
                  {cue.enabled ? 'ON' : 'MUTE'}
                </button>
                <button
                  type="button"
                  className="btn btn-xs btn-danger"
                  onClick={(e) => {
                    e.stopPropagation();
                    removeSfxCue(cue.id);
                  }}
                >
                  ✕
                </button>
              </div>
            </div>
          );
        })}
        {sfxCues.length === 0 ? (
          <div className="empty-state">
            <div className="empty-title">No SFX cues</div>
            <p className="empty-body">
              Open the library (📚) to insert from the 18 built-in cues, or add one at the playhead.
            </p>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function OverlaysPanel() {
  const overlays = useEditorStore((s) => s.overlays);
  const overlaysEnabled = useEditorStore((s) => s.overlaysEnabled);
  const setOverlaysEnabled = useEditorStore((s) => s.setOverlaysEnabled);
  const selectedOverlayId = useEditorStore((s) => s.selectedOverlayId);
  const setSelectedOverlayId = useEditorStore((s) => s.setSelectedOverlayId);
  const addOverlay = useEditorStore((s) => s.addOverlay);
  const updateOverlay = useEditorStore((s) => s.updateOverlay);
  const removeOverlay = useEditorStore((s) => s.removeOverlay);
  const nudgeOverlay = useEditorStore((s) => s.nudgeOverlay);
  const snapOverlayToPlayhead = useEditorStore((s) => s.snapOverlayToPlayhead);
  const reanchorOverlays = useEditorStore((s) => s.reanchorOverlays);
  const setOverlayType = useEditorStore((s) => s.setOverlayType);
  const setOverlayShape = useEditorStore((s) => s.setOverlayShape);
  const resetOverlayBox = useEditorStore((s) => s.resetOverlayBox);
  const setOverlayTheme = useEditorStore((s) => s.setOverlayTheme);
  const setOverlayColors = useEditorStore((s) => s.setOverlayColors);
  const setOverlayAnim = useEditorStore((s) => s.setOverlayAnim);
  const triggerOverlayAnimPreview = useEditorStore((s) => s.triggerOverlayAnimPreview);
  const customThemes = useEditorStore((s) => s.customThemes);
  const addCustomTheme = useEditorStore((s) => s.addCustomTheme);
  const removeCustomTheme = useEditorStore((s) => s.removeCustomTheme);
  const saveThemesToStorage = useEditorStore((s) => s.saveThemesToStorage);
  const currentTime = useEditorStore((s) => s.currentTime);
  const setCurrentTime = useEditorStore((s) => s.setCurrentTime);

  const selected = overlays.find((o) => o.id === selectedOverlayId) ?? null;
  const resolvedPalette = selected ? resolveOverlayPalette(selected, customThemes) : null;
  const resolvedAnim = selected ? resolveOverlayAnim(selected) : null;
  const hasCustomColors = Boolean(selected?.colors && Object.keys(selected.colors).length > 0);
  const hasCustomAnim = Boolean(selected?.anim && Object.keys(selected.anim).length > 0);
  const hasCustomBox = Boolean(
    selected && (selected.x != null || selected.y != null || selected.w != null || selected.h != null),
  );
  const [themeName, setThemeName] = useState('My theme');
  const [themeAccent, setThemeAccent] = useState('#E8B949');
  const [themeBg, setThemeBg] = useState('rgba(20, 23, 26, 0.90)');

  return (
    <div className={`panel gfx-panel${selected ? ' has-selection' : ''}`}>
      <div className="panel-toolbar" style={{ flexWrap: 'wrap' }}>
        <h3 className="panel-title" style={{ margin: 0 }}>
          Motion graphics ({overlays.length})
        </h3>
        <label className="check-field">
          <input
            type="checkbox"
            checked={overlaysEnabled}
            onChange={(e) => setOverlaysEnabled(e.target.checked)}
          />
          <span>Show</span>
        </label>
        {overlays.length > 0 ? (
          <button
            type="button"
            className="btn btn-xs"
            onClick={() => reanchorOverlays()}
            title="Sync GFX overlays to their anchored clipId start times"
          >
            🔗 Sync
          </button>
        ) : null}
        <button
          type="button"
          className="btn btn-primary btn-xs"
          onClick={() => {
            const n = overlays.length + 1;
            const id = `GFX-${String(n).padStart(3, '0')}`;
            addOverlay({
              id,
              type: 'stat',
              title: 'STAT',
              subtitle: 'Subtitle',
              badge: '',
              position: 'top-left',
              accent: 'gold',
              theme: 'dark',
              shape: 'rounded-rect',
              clipId: '',
              start: Number(currentTime.toFixed(2)),
              duration: 3.5,
              offsetSec: 0,
              enabled: true,
            });
            setSelectedOverlayId(id);
          }}
        >
          + Add at playhead
        </button>
      </div>
      <div className="list">
        {overlays.map((ov) => {
          const effStart = Math.max(0, (Number(ov.start) || 0) + (Number(ov.offsetSec) || 0));
          return (
            <div
              key={ov.id}
              className={`list-row${selectedOverlayId === ov.id ? ' is-active' : ''}`}
              data-testid="overlay-row"
              onClick={() => setSelectedOverlayId(ov.id)}
              style={ov.enabled === false ? { opacity: 0.55 } : undefined}
            >
              <div className="list-row-top">
                <strong className="mono">{ov.id}</strong>
                <select
                  className="select select-xs"
                  value={ov.type}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => setOverlayType(ov.id, e.target.value as OverlayType)}
                  aria-label={`Type for ${ov.id}`}
                >
                  {OVERLAY_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
                <select
                  className="select select-xs"
                  value={ov.shape ?? 'rounded-rect'}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => setOverlayShape(ov.id, e.target.value as GfxCardShape)}
                  aria-label={`Shape for ${ov.id}`}
                >
                  {GFX_CARD_SHAPES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
                <span className="meta">{ov.title}</span>
                <button
                  type="button"
                  className="btn btn-xs mono"
                  onClick={(e) => {
                    e.stopPropagation();
                    setCurrentTime(effStart + 0.1);
                  }}
                  title="Jump playhead to overlay"
                >
                  {formatTime(effStart)}
                </button>
              </div>
              <div className="list-row-actions" style={{ marginTop: '0.35rem' }}>
                <button
                  type="button"
                  className="btn btn-xs"
                  onClick={(e) => {
                    e.stopPropagation();
                    nudgeOverlay(ov.id, -0.5);
                  }}
                >
                  -0.5s
                </button>
                <button
                  type="button"
                  className="btn btn-xs"
                  onClick={(e) => {
                    e.stopPropagation();
                    nudgeOverlay(ov.id, 0.5);
                  }}
                >
                  +0.5s
                </button>
                <button
                  type="button"
                  className="btn btn-xs"
                  onClick={(e) => {
                    e.stopPropagation();
                    snapOverlayToPlayhead(ov.id);
                  }}
                  title="Move overlay start to playhead"
                >
                  📍 Here
                </button>
                <button
                  type="button"
                  className="btn btn-xs"
                  onClick={(e) => {
                    e.stopPropagation();
                    updateOverlay(ov.id, { enabled: !ov.enabled });
                  }}
                >
                  {ov.enabled ? 'ON' : 'OFF'}
                </button>
                <button
                  type="button"
                  className="btn btn-xs btn-danger"
                  onClick={(e) => {
                    e.stopPropagation();
                    removeOverlay(ov.id);
                  }}
                >
                  ✕
                </button>
              </div>
            </div>
          );
        })}
        {overlays.length === 0 ? (
          <div className="empty-state">
            <div className="empty-title">No overlays</div>
            <p className="empty-body">Drag cards on canvas after adding them here.</p>
          </div>
        ) : null}
      </div>

      {selected && resolvedPalette && resolvedAnim ? (
        <div className="panel pad" style={{ borderTop: '1px solid var(--line)' }}>
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <h3 className="panel-title" style={{ margin: 0 }}>
              Selected · {selected.id}
            </h3>
            {hasCustomBox ? (
              <button
                type="button"
                className="btn btn-xs"
                onClick={() => resetOverlayBox(selected.id)}
                title="Reset custom drag/resize box back to the card type default"
              >
                ↺ Reset Box
              </button>
            ) : null}
          </div>

          <div className="row">
            <label className="field" style={{ flex: 1 }}>
              <span>Card type</span>
              <select
                className="select"
                value={selected.type}
                onChange={(e) => setOverlayType(selected.id, e.target.value as OverlayType)}
                aria-label="Overlay card type"
              >
                {OVERLAY_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
            <label className="field" style={{ flex: 1 }}>
              <span>Card shape</span>
              <select
                className="select"
                value={selected.shape ?? 'rounded-rect'}
                onChange={(e) => setOverlayShape(selected.id, e.target.value as GfxCardShape)}
                aria-label="Overlay card shape"
              >
                {GFX_CARD_SHAPES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="row">
            <label className="field" style={{ flex: 1 }}>
              <span>Title / Stat</span>
              <input
                className="input"
                value={selected.title}
                onChange={(e) => updateOverlay(selected.id, { title: e.target.value })}
                aria-label="Overlay title"
              />
            </label>
            <label className="field" style={{ flex: 1 }}>
              <span>Subtitle</span>
              <input
                className="input"
                value={selected.subtitle}
                onChange={(e) => updateOverlay(selected.id, { subtitle: e.target.value })}
                aria-label="Overlay subtitle"
              />
            </label>
          </div>
          <div className="row">
            <label className="field" style={{ flex: 1 }}>
              <span>Badge (compare/progress)</span>
              <input
                className="input"
                value={selected.badge}
                onChange={(e) => updateOverlay(selected.id, { badge: e.target.value })}
                aria-label="Overlay badge"
              />
            </label>
            <label className="field">
              <span>Duration (s)</span>
              <input
                type="number"
                className="select"
                min={0.6}
                max={20}
                step={0.2}
                style={{ width: 78 }}
                value={selected.duration}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v) && v >= 0.5) updateOverlay(selected.id, { duration: v });
                }}
                aria-label="Overlay duration"
              />
            </label>
            <label className="field">
              <span>Anchor</span>
              <select
                className="select"
                value={selected.position}
                onChange={(e) =>
                  updateOverlay(selected.id, {
                    position: e.target.value as OverlayPosition,
                    x: undefined,
                    y: undefined,
                    w: undefined,
                    h: undefined,
                  })
                }
                aria-label="Overlay position"
              >
                {OVERLAY_POSITIONS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Preset accent</span>
              <select
                className="select"
                value={selected.accent}
                onChange={(e) => {
                  const nextAccent = e.target.value as OverlayAccent;
                  const hex = GFX_ACCENTS[nextAccent];
                  updateOverlay(selected.id, {
                    accent: nextAccent,
                    colors: hex ? { ...selected.colors, accent: hex } : selected.colors,
                  });
                }}
                aria-label="Overlay preset accent"
              >
                {OVERLAY_ACCENTS.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="field">
            <span>Theme</span>
            <select
              className="select"
              value={selected.themeId ?? (selected.theme === 'parchment' ? 'parchment' : 'ink-dark')}
              onChange={(e) => setOverlayTheme(selected.id, e.target.value)}
              aria-label="Overlay theme"
            >
              {listThemes(customThemes).map((t) => (
                <option key={t.id} value={t.id}>
                  {t.builtIn ? t.name : `★ ${t.name}`}
                </option>
              ))}
            </select>
          </label>
          <div className="row" style={{ alignItems: 'flex-end' }}>
            <label className="field">
              <span>Accent</span>
              <input
                type="color"
                aria-label="Overlay accent color"
                value={toHexColor(resolvedPalette.accent, '#e8b949')}
                onChange={(e) => setOverlayColors(selected.id, { accent: e.target.value })}
              />
            </label>
            <label className="field">
              <span>Text</span>
              <input
                type="color"
                aria-label="Overlay text color"
                value={toHexColor(resolvedPalette.text, '#f5f3ee')}
                onChange={(e) => setOverlayColors(selected.id, { text: e.target.value })}
              />
            </label>
            <label className="field">
              <span>Background</span>
              <input
                type="color"
                aria-label="Overlay background color"
                value={toHexColor(resolvedPalette.bg, '#14171a')}
                onChange={(e) => setOverlayColors(selected.id, { bg: e.target.value })}
              />
            </label>
            {hasCustomColors ? (
              <button
                type="button"
                className="btn btn-xs"
                onClick={() => setOverlayColors(selected.id, undefined)}
                title="Reset custom colors back to active theme palette"
              >
                ↺ Reset to theme
              </button>
            ) : null}
          </div>

          <hr className="divider" />

          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <h4 className="panel-title" style={{ margin: 0 }}>
              Entry & Exit Animations
            </h4>
            <div className="row" style={{ gap: '0.35rem' }}>
              <button
                type="button"
                className="btn btn-primary btn-xs"
                onClick={() => triggerOverlayAnimPreview(selected.id)}
                aria-label="Preview overlay animation"
              >
                ▶ Preview Anim
              </button>
              {hasCustomAnim ? (
                <button
                  type="button"
                  className="btn btn-xs"
                  onClick={() => {
                    setOverlayAnim(selected.id, undefined);
                    triggerOverlayAnimPreview(selected.id);
                  }}
                >
                  ↺ Default anim
                </button>
              ) : null}
            </div>
          </div>

          <div className="row">
            <label className="field" style={{ flex: 1 }}>
              <span>Card entry</span>
              <select
                className="select"
                value={resolvedAnim.entry}
                onChange={(e) => {
                  setOverlayAnim(selected.id, { entry: e.target.value as GfxCardAnim });
                  triggerOverlayAnimPreview(selected.id);
                }}
                aria-label="Overlay entry animation"
              >
                {GFX_CARD_ANIMS.map((a) => (
                  <option key={a} value={a}>
                    {GFX_CARD_ANIM_ENTRY_LABELS[a]}
                  </option>
                ))}
              </select>
            </label>
            <label className="field" style={{ flex: 1 }}>
              <span>Card exit</span>
              <select
                className="select"
                value={resolvedAnim.exit}
                onChange={(e) => {
                  setOverlayAnim(selected.id, { exit: e.target.value as GfxCardAnim });
                  triggerOverlayAnimPreview(selected.id);
                }}
                aria-label="Overlay exit animation"
              >
                {GFX_CARD_ANIMS.map((a) => (
                  <option key={a} value={a}>
                    {GFX_CARD_ANIM_EXIT_LABELS[a]}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="row">
            <label className="field" style={{ flex: 1 }}>
              <span>Inner elements (Title & Subtitle/Badge)</span>
              <select
                className="select"
                value={resolvedAnim.inner}
                onChange={(e) => {
                  setOverlayAnim(selected.id, { inner: e.target.value as GfxInnerAnim });
                  triggerOverlayAnimPreview(selected.id);
                }}
                aria-label="Overlay inner animation"
              >
                {GFX_INNER_ANIMS.map((a) => (
                  <option key={a} value={a}>
                    {GFX_INNER_ANIM_LABELS[a]}
                  </option>
                ))}
              </select>
            </label>
            <label className="field" style={{ flex: 1 }}>
              <span>Inner exit behavior</span>
              <select
                className="select"
                value={resolvedAnim.innerExit}
                disabled={resolvedAnim.inner === 'none'}
                onChange={(e) => {
                  setOverlayAnim(selected.id, { innerExit: e.target.value as GfxInnerExitMode });
                  triggerOverlayAnimPreview(selected.id);
                }}
                aria-label="Overlay inner exit mode"
              >
                {GFX_INNER_EXIT_MODES.map((m) => (
                  <option key={m} value={m}>
                    {GFX_INNER_EXIT_LABELS[m]}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="row">
            <label className="field" style={{ flex: 1, minWidth: 110 }}>
              <span>Entry · {resolvedAnim.inDur.toFixed(2)}s</span>
              <input
                type="range"
                min={0.1}
                max={1.5}
                step={0.02}
                disabled={resolvedAnim.entry === 'none'}
                value={resolvedAnim.inDur}
                onChange={(e) => setOverlayAnim(selected.id, { inDur: Number(e.target.value) })}
                aria-label="Overlay entry duration"
              />
            </label>
            <label className="field" style={{ flex: 1, minWidth: 110 }}>
              <span>Exit · {resolvedAnim.outDur.toFixed(2)}s</span>
              <input
                type="range"
                min={0.1}
                max={1.5}
                step={0.02}
                disabled={resolvedAnim.exit === 'none'}
                value={resolvedAnim.outDur}
                onChange={(e) => setOverlayAnim(selected.id, { outDur: Number(e.target.value) })}
                aria-label="Overlay exit duration"
              />
            </label>
            <label className="field" style={{ flex: 1, minWidth: 110 }}>
              <span>Stagger · {resolvedAnim.stagger.toFixed(2)}s</span>
              <input
                type="range"
                min={0}
                max={0.5}
                step={0.02}
                disabled={resolvedAnim.inner === 'none'}
                value={resolvedAnim.stagger}
                onChange={(e) => setOverlayAnim(selected.id, { stagger: Number(e.target.value) })}
                aria-label="Overlay inner stagger"
              />
            </label>
          </div>

          <p className="empty-body">
            Tip: drag the card on the canvas to move · handles to resize · Shift snaps · Alt aspect-locks.
          </p>
        </div>
      ) : null}

      <div className="panel pad" style={{ borderTop: '1px solid var(--line)' }}>
        <h3 className="panel-title">Custom themes</h3>
        <div className="row">
          <label className="field">
            <span>Name</span>
            <input className="input" value={themeName} onChange={(e) => setThemeName(e.target.value)} />
          </label>
          <label className="field">
            <span>Accent</span>
            <input type="color" value={themeAccent} onChange={(e) => setThemeAccent(e.target.value)} />
          </label>
          <label className="field">
            <span>Background</span>
            <input type="color" value={toHexColor(themeBg)} onChange={(e) => setThemeBg(e.target.value)} />
          </label>
        </div>
        <div className="modal-actions" style={{ justifyContent: 'flex-start' }}>
          <button
            type="button"
            className="btn btn-primary btn-xs"
            onClick={() => {
              addCustomTheme(themeName, { accent: themeAccent, bg: themeBg });
              saveThemesToStorage();
            }}
          >
            + Save theme
          </button>
          <button type="button" className="btn btn-xs" onClick={() => saveThemesToStorage()}>
            💾 Save library
          </button>
        </div>
        {customThemes.length > 0 ? (
          <div className="row" style={{ marginTop: '0.5rem' }}>
            {customThemes.map((t) => (
              <span key={t.id} className="badge badge-arch">
                {t.name}
                <button
                  type="button"
                  className="btn btn-xs btn-danger"
                  onClick={() => removeCustomTheme(t.id)}
                  aria-label={`Delete theme ${t.name}`}
                >
                  ✕
                </button>
              </span>
            ))}
          </div>
        ) : (
          <p className="empty-body">Saved themes live in this project and in localStorage.</p>
        )}
      </div>
    </div>
  );
}

function toHexColor(input: string, fallback = '#14171a'): string {
  const trimmed = String(input || '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const [, r, g, b] = trimmed.toLowerCase();
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  const m = trimmed.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
  if (m) {
    const hex = (n: string) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0');
    return `#${hex(m[1])}${hex(m[2])}${hex(m[3])}`;
  }
  return fallback;
}
