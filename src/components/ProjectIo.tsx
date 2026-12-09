import { useRef, useState } from 'react';
import { useEditorStore } from '../state/store';
import { parseScriptPreset, parsedLinesToClips } from '../engine/script';
import { syncClipsByWordWeight } from '../engine/audio';
import {
  buildCapCutVisualSyncSrt,
  buildStyledCaptionsSrt,
  exportFilename,
  renderMixedAudioBufferOffline,
  runOfflineCfrMp4Render,
  triggerBlobDownload,
} from '../engine/export';
import { getSfxBuffersMap } from '../engine/sfxLibrary';
import { defaultRenderSettings } from '../engine/render';
import { withMediaEls } from '../engine/mediaElements';
import { mediaCoverage } from '../engine/mediaPool';
import { downloadProjectJsonFile, restoreFromText } from './WorkspacePersistence';

export function ProjectFileMenu({ onOpenScript }: { onOpenScript: () => void }) {
  const showToast = useEditorStore((s) => s.showToast);
  const bindMediaFiles = useEditorStore((s) => s.bindMediaFiles);
  const fileJsonRef = useRef<HTMLInputElement | null>(null);
  const fileMediaRef = useRef<HTMLInputElement | null>(null);
  const fileAudioRef = useRef<HTMLInputElement | null>(null);

  function onSaveJson() {
    downloadProjectJsonFile();
    showToast('💾 Saved v3.6.1 Studio Project .JSON');
  }

  async function onLoadJson(file: File) {
    try {
      const text = await file.text();
      restoreFromText(text);
      const st = useEditorStore.getState();
      st.hydrateThemesFromStorage();
      const cov = mediaCoverage(st.clips);
      const mediaNote = cov.bound > 0 ? ` · ${cov.bound}/${cov.total} media auto-bound` : '';
      showToast(`📂 Loaded ${file.name} (${st.clips.length} scenes${mediaNote})`);
    } catch (e) {
      showToast(`⚠️ ${(e as Error).message}`);
    }
  }

  function onMediaFiles(list: FileList | null) {
    if (!list || list.length === 0) return;
    const files = Array.from(list).map((f) => ({
      name: f.name,
      file: f,
      lastModified: f.lastModified,
    }));
    bindMediaFiles(files, true);
    const cov = mediaCoverage(useEditorStore.getState().clips);
    showToast(`🖼️ Bound ${files.length} media files (${cov.bound}/${cov.total} scenes synced)`);
  }

  async function onVoiceoverFile(file: File) {
    try {
      showToast(`🎧 Decoding ${file.name}…`);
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
    }
  }

  return (
    <div className="header-controls">
      <button type="button" className="btn btn-primary" onClick={onOpenScript}>
        📝 Script
      </button>
      <button type="button" className="btn" onClick={() => fileJsonRef.current?.click()}>
        📂 Load .JSON
      </button>
      <button type="button" className="btn" onClick={onSaveJson}>
        💾 Save .JSON
      </button>
      <button type="button" className="btn" onClick={() => fileMediaRef.current?.click()}>
        🖼️ Select Files
      </button>
      <button type="button" className="btn" onClick={() => fileAudioRef.current?.click()}>
        🎧 Load Audio
      </button>

      <input
        ref={fileJsonRef}
        type="file"
        accept="application/json,.json"
        hidden
        aria-label="Load project JSON"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void onLoadJson(f);
          e.target.value = '';
        }}
      />
      <input
        ref={fileMediaRef}
        type="file"
        accept="image/*,video/*"
        multiple
        hidden
        aria-label="Select media files"
        onChange={(e) => {
          onMediaFiles(e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={fileAudioRef}
        type="file"
        accept="audio/*,video/*"
        hidden
        aria-label="Load voiceover audio"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void onVoiceoverFile(f);
          e.target.value = '';
        }}
      />
    </div>
  );
}

export function ExportPanel() {
  const aspectRatio = useEditorStore((s) => s.aspectRatio);
  const clips = useEditorStore((s) => s.clips);
  const totalDuration = useEditorStore((s) => s.totalDuration);
  const showToast = useEditorStore((s) => s.showToast);
  const [fps, setFps] = useState(30);
  const [res, setRes] = useState<'720' | '1080'>('1080');
  const [scope, setScope] = useState<'full' | 'test30' | 'test60'>('full');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [label, setLabel] = useState('');
  const abortRef = useRef(false);

  const effectiveStopTime =
    scope === 'test30'
      ? Math.min(30, totalDuration)
      : scope === 'test60'
        ? Math.min(60, totalDuration)
        : totalDuration;

  async function onExport() {
    if (clips.length === 0) {
      showToast('Nothing to export — load a script or project JSON first');
      return;
    }
    useEditorStore.getState().pause();
    abortRef.current = false;
    setBusy(true);
    setProgress(0);
    setLabel('Preparing audio & frames…');
    try {
      const s = useEditorStore.getState();
      const settings = {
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
        customThemes: s.customThemes,
      };
      const dims =
        res === '1080'
          ? aspectRatio === '9:16'
            ? { w: 1080, h: 1920 }
            : { w: 1920, h: 1080 }
          : aspectRatio === '9:16'
            ? { w: 720, h: 1280 }
            : { w: 1280, h: 720 };

      setLabel('Mixing Voiceover + BGM + SFX audio (48kHz AAC)…');
      const mixedAudio = await renderMixedAudioBufferOffline({
        stopTimeSec: effectiveStopTime,
        voiceover: s.voiceoverBuffer,
        bgm: s.bgmBuffer,
        bgmVolume: s.bgmVolume,
        sfxBuffers: getSfxBuffersMap(),
        sfxCues: s.sfxCues,
        sfxEnabled: s.sfxEnabled,
        sfxMasterGain: s.sfxMasterGain,
      });

      const result = await runOfflineCfrMp4Render({
        clips: withMediaEls(s.clips),
        settings,
        dims,
        fps,
        stopTime: effectiveStopTime,
        res,
        videoFitMode: s.videoFitMode,
        mixedAudio,
        shouldAbort: () => abortRef.current,
        onProgress: (pct, msg) => {
          setProgress(pct);
          setLabel(msg);
        },
      });

      if (!result.blob) {
        if (result.aborted) {
          showToast('⏹ Render cancelled');
          setLabel('Cancelled');
          return;
        }
        showToast('⚠️ H.264 WebCodecs unavailable in this browser (use Chrome/Edge on localhost)');
        setLabel('WebCodecs unavailable');
        return;
      }
      triggerBlobDownload(result.blob, result.filename || exportFilename(aspectRatio, res, fps));
      showToast(
        result.aborted
          ? `⏹ Stopped & saved ${result.frameCount} CFR frames (${result.filename})`
          : `🎉 ${result.filename} ready (${result.frameCount} CFR frames)`,
      );
      setLabel(result.aborted ? `Saved ${result.frameCount} frames` : 'Done');
    } catch (e) {
      showToast(`⚠️ Export failed: ${(e as Error).message}`);
      setLabel('Failed');
    } finally {
      setBusy(false);
    }
  }

  function onDownloadSubtitlesSrt() {
    const s = useEditorStore.getState();
    if (s.clips.length === 0) return;
    const srt = buildStyledCaptionsSrt(s.clips, s.captionOffsetSec);
    triggerBlobDownload(new Blob([srt], { type: 'text/plain;charset=utf-8' }), 'ink_explainer_styled_subtitles.srt');
    showToast('📥 Downloaded ink_explainer_styled_subtitles.srt');
  }

  function onDownloadVisualSrt() {
    const s = useEditorStore.getState();
    if (s.clips.length === 0) return;
    const srt = buildCapCutVisualSyncSrt(s.clips);
    triggerBlobDownload(new Blob([srt], { type: 'text/plain;charset=utf-8' }), 'ink_explainer_capcut_visual_sync_guide.srt');
    showToast('📥 Downloaded ink_explainer_capcut_visual_sync_guide.srt');
  }

  return (
    <div className="panel export-bar">
      <div className="export-bar-row">
        <strong className="panel-title" style={{ margin: 0 }}>
          Export CFR MP4
        </strong>
        <select
          className="select select-xs"
          value={res}
          onChange={(e) => setRes(e.target.value as '720' | '1080')}
          aria-label="Export resolution"
        >
          <option value="1080">1080p Full HD (12–16 Mbps)</option>
          <option value="720">720p Fast HD (6–8.5 Mbps)</option>
        </select>
        <select
          className="select select-xs"
          value={fps}
          onChange={(e) => setFps(Number(e.target.value))}
          aria-label="Export frame rate"
        >
          <option value={30}>30 fps CFR</option>
          <option value={60}>60 fps CFR</option>
        </select>
        <select
          className="select select-xs"
          value={scope}
          onChange={(e) => setScope(e.target.value as 'full' | 'test30' | 'test60')}
          aria-label="Render range"
        >
          <option value="full">Full ({totalDuration.toFixed(1)}s)</option>
          <option value="test30">First 30s</option>
          <option value="test60">First 60s</option>
        </select>
        <button type="button" className="btn btn-primary btn-xs" onClick={onExport} disabled={busy}>
          {busy ? 'Encoding…' : '🎬 Render MP4'}
        </button>
        {busy ? (
          <button
            type="button"
            className="btn btn-danger btn-xs"
            onClick={() => {
              abortRef.current = true;
              setLabel('Stopping & finalizing rendered frames…');
            }}
          >
            ⏹ Stop & Save
          </button>
        ) : null}
        <button type="button" className="btn btn-xs" onClick={onDownloadSubtitlesSrt} disabled={clips.length === 0}>
          📥 Captions .SRT
        </button>
        <button type="button" className="btn btn-xs" onClick={onDownloadVisualSrt} disabled={clips.length === 0}>
          📥 Visual .SRT
        </button>
        <p className="empty-body mono" style={{ marginLeft: 'auto' }}>
          {exportFilename(aspectRatio, res, fps)} · {clips.length} clips · {effectiveStopTime.toFixed(1)}s
        </p>
      </div>
      {busy || progress > 0 ? (
        <div className="progress" style={{ marginTop: '0.4rem' }}>
          <div className="progress-bar" style={{ width: `${progress}%` }} />
          <span className="meta">
            {progress}% · {label}
          </span>
        </div>
      ) : null}
    </div>
  );
}

/** Apply a pasted plain script (no headers) using syllable weighting. */
export function applyPlainNarration(text: string, episodeTitle: string): void {
  const sentences = text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const parsed = parseScriptPreset(
    sentences
      .map(
        (s, i) =>
          `[${i % 5 === 4 ? 'VID' : 'IMG'}-${String(i + 1).padStart(3, '0')} | SCENE | zoom-in | dissolve | SCENE ${i + 1}] ${s}`,
      )
      .join('\n'),
  );
  const store = useEditorStore.getState();
  const timed = syncClipsByWordWeight(parsedLinesToClips(parsed), Math.max(5, sentences.length * 4));
  store.applyParsedScript(timed);
  store.setEpisodeMeta('', episodeTitle);
}
