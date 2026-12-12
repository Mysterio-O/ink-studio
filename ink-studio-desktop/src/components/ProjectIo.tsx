import { useRef, useState } from 'react';
import { useEditorStore } from '../state/store';
import { parseScriptPreset, parsedLinesToClips } from '../engine/script';
import { syncClipsByWordWeight } from '../engine/audio';
import {
  buildCapCutVisualSyncSrt,
  buildStyledCaptionsSrt,
  exportBitrate,
  exportFilename,
  runOfflineCfrMp4Render,
  triggerBlobDownload,
} from '../engine/export';
import { getSfxBuffersMap } from '../engine/sfxLibrary';
import { defaultRenderSettings } from '../engine/render';
import { listRegisteredMediaInfos, withMediaEls } from '../engine/mediaElements';
import { mediaCoverage } from '../engine/mediaPool';
import { getDesktopApi, isDesktopEnv, type RenderJobSpec } from '../desktop/bridge';
import { applyEpisodeScan } from '../desktop/episodeLoader';
import { downloadProjectJsonFile, restoreFromText } from './WorkspacePersistence';

export function ProjectFileMenu({
  onOpenScript,
  onOpenEpisodes,
  onOpenSettings,
  onOpenQueue,
  onOpenAiTools,
  activeQueueCount = 0,
  runningQueue = false,
}: {
  onOpenScript: () => void;
  onOpenEpisodes?: () => void;
  onOpenSettings?: () => void;
  onOpenQueue?: () => void;
  onOpenAiTools?: () => void;
  activeQueueCount?: number;
  runningQueue?: boolean;
}) {
  const showToast = useEditorStore((s) => s.showToast);
  const bindMediaFiles = useEditorStore((s) => s.bindMediaFiles);
  const fileJsonRef = useRef<HTMLInputElement | null>(null);
  const fileMediaRef = useRef<HTMLInputElement | null>(null);
  const fileAudioRef = useRef<HTMLInputElement | null>(null);
  const desktop = isDesktopEnv();

  async function onOpenEpisodeFolder() {
    const api = getDesktopApi();
    if (!api) return;
    try {
      const scan = await api.pickEpisodeFolder();
      if (scan) await applyEpisodeScan(scan);
    } catch (e) {
      showToast(`⚠️ ${(e as Error).message}`);
    }
  }

  async function onSaveJson() {
    await downloadProjectJsonFile();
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

  async function onPickDesktopMedia() {
    const api = getDesktopApi();
    if (!api) {
      fileMediaRef.current?.click();
      return;
    }
    const picked = await api.pickMediaFiles();
    if (picked.length === 0) return;
    bindMediaFiles(
      picked.map((f) => ({
        name: f.name,
        url: f.mediaUrl,
        relativePath: f.relativePath,
        absolutePath: f.absolutePath,
        lastModified: f.lastModified,
      })),
      true,
    );
    const cov = mediaCoverage(useEditorStore.getState().clips);
    showToast(`🖼️ Bound ${picked.length} media files (${cov.bound}/${cov.total} scenes synced)`);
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
      {desktop ? (
        <>
          <button type="button" className="btn btn-primary" onClick={() => void onOpenEpisodeFolder()}>
            📁 Open Episode
          </button>
          {onOpenEpisodes ? (
            <button type="button" className="btn" onClick={onOpenEpisodes}>
              🕘 Recent
            </button>
          ) : null}
        </>
      ) : null}
      <button type="button" className={desktop ? 'btn' : 'btn btn-primary'} onClick={onOpenScript}>
        📝 Script
      </button>
      <button type="button" className="btn" onClick={() => fileJsonRef.current?.click()}>
        📂 Load .JSON
      </button>
      <button type="button" className="btn" onClick={() => void onSaveJson()}>
        💾 Save .JSON
      </button>
      <button type="button" className="btn" onClick={() => void onPickDesktopMedia()}>
        🖼️ Select Files
      </button>
      <button type="button" className="btn" onClick={() => fileAudioRef.current?.click()}>
        🎧 Load Audio
      </button>
      {desktop && onOpenQueue ? (
        <button type="button" className="btn" onClick={onOpenQueue}>
          {runningQueue ? '⏳' : '📋'} Queue{activeQueueCount > 0 ? ` (${activeQueueCount})` : ''}
        </button>
      ) : null}
      {desktop && onOpenAiTools ? (
        <button type="button" className="btn" onClick={onOpenAiTools}>
          🤖 AI & Host
        </button>
      ) : null}
      {desktop && onOpenSettings ? (
        <button type="button" className="btn" onClick={onOpenSettings}>
          ⚙️ Settings
        </button>
      ) : null}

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
  const [lastOutputPath, setLastOutputPath] = useState<string | null>(null);
  const abortRef = useRef(false);

  const effectiveStopTime =
    scope === 'test30'
      ? Math.min(30, totalDuration)
      : scope === 'test60'
        ? Math.min(60, totalDuration)
        : totalDuration;

  const estBytes = ((exportBitrate(res, fps) + 192_000) / 8) * Math.max(1, effectiveStopTime);
  const estLabel =
    estBytes >= 1024 ** 3
      ? `~${(estBytes / 1024 ** 3).toFixed(2)} GB`
      : `~${Math.round(estBytes / 1024 ** 2)} MB`;

  const confirmDiskSpaceForExport = async (
    api: NonNullable<ReturnType<typeof getDesktopApi>>,
    targetPath: string,
  ): Promise<boolean> => {
    const disk = await api.getDiskFreeBytes(targetPath);
    const minRequired = estBytes + 64 * 1024 * 1024;
    if (!disk || disk.freeBytes >= minRequired) return true;
    const freeGb = (disk.freeBytes / 1024 ** 3).toFixed(2);
    const needGb = (minRequired / 1024 ** 3).toFixed(2);
    const rootMatch = targetPath.match(/^([A-Za-z]:\\|\/)/);
    const driveLabel = rootMatch ? `drive ${rootMatch[1]}` : 'destination folder';
    const msg =
      `Low free disk space on ${driveLabel}: only ${freeGb} GB free, while this export needs ~${needGb} GB.\n\n` +
      `Choose a different drive with more free space (e.g. C:\\ or D:\\) or free space first.\n\n` +
      `Continue anyway?`;
    showToast(`⚠️ Low disk space on ${driveLabel} (${freeGb} GB free, ~${needGb} GB needed)`);
    return typeof window.confirm === 'function' ? window.confirm(msg) : true;
  };

  async function onExport() {
    if (clips.length === 0) {
      showToast('Nothing to export — load a script, project JSON, or episode folder first');
      return;
    }
    const s = useEditorStore.getState();
    s.pause();

    const suggestedName = exportFilename(aspectRatio, res, fps);
    const desktopApi = getDesktopApi();
    let desktopOutputPath: string | null = null;

    if (desktopApi) {
      desktopOutputPath = await desktopApi.pickExportPath(
        suggestedName,
        s.episodeFolderPath ?? undefined,
      );
      if (!desktopOutputPath) return;

      if (!(await confirmDiskSpaceForExport(desktopApi, desktopOutputPath))) return;
    }

    abortRef.current = false;
    setLastOutputPath(null);
    setBusy(true);
    setProgress(0);
    setLabel('Mixing Voiceover + BGM + SFX audio (48kHz AAC)…');
    try {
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

      const result = await runOfflineCfrMp4Render({
        clips: withMediaEls(s.clips),
        settings,
        dims,
        fps,
        stopTime: effectiveStopTime,
        res,
        videoFitMode: s.videoFitMode,
        desktopOutputPath,
        hardwareAcceleration: s.hardwareAcceleration,
        useOriginalsForExport: s.useOriginalsForExport,
        audioMixInput: {
          stopTimeSec: effectiveStopTime,
          voiceover: s.voiceoverBuffer,
          bgm: s.bgmBuffer,
          bgmVolume: s.bgmVolume,
          autoDuckBgm: s.bgmDuckingEnabled,
          bgmDuckDb: s.bgmDuckDb,
          sfxBuffers: getSfxBuffersMap(),
          sfxCues: s.sfxCues,
          sfxEnabled: s.sfxEnabled,
          sfxMasterGain: s.sfxMasterGain,
          masterToLufs: s.masteringEnabled ? s.targetLufs : null,
        },
        shouldAbort: () => abortRef.current,
        onProgress: (pct, msg) => {
          setProgress(pct);
          setLabel(msg);
        },
      });

      if (result.outputPath) {
        setLastOutputPath(result.outputPath);
        const sizeStr =
          typeof result.totalBytes === 'number'
            ? ` · ${(result.totalBytes / 1024 ** 2).toFixed(1)} MB`
            : '';
        showToast(
          result.aborted
            ? `⏹ Stopped & saved ${result.frameCount} CFR frames${sizeStr}`
            : `🎉 Exported ${result.filename} (${result.frameCount} CFR frames${sizeStr})`,
        );
        setLabel(
          result.aborted
            ? `Saved ${result.frameCount} frames to disk`
            : `Saved to disk${sizeStr}`,
        );
        return;
      }

      if (!result.blob) {
        if (result.aborted) {
          showToast('⏹ Render cancelled');
          setLabel('Cancelled');
          return;
        }
        showToast('⚠️ H.264 WebCodecs unavailable in this browser');
        setLabel('WebCodecs unavailable');
        return;
      }
      triggerBlobDownload(result.blob, result.filename || suggestedName);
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

  async function onQueueBackgroundExport() {
    if (clips.length === 0) {
      showToast('Nothing to queue — load an episode folder, script, or JSON first');
      return;
    }
    const api = getDesktopApi();
    if (!api) return;

    const s = useEditorStore.getState();
    if (s.voiceoverBuffer && !s.voiceoverUrl) {
      showToast('⚠️ Load audio via Open Episode for background queue, or click Render MP4 directly');
      return;
    }

    const suggestedName = exportFilename(aspectRatio, res, fps);
    const outPath = await api.pickExportPath(suggestedName, s.episodeFolderPath ?? undefined);
    if (!outPath) return;
    if (!(await confirmDiskSpaceForExport(api, outPath))) return;

    const dims =
      res === '1080'
        ? aspectRatio === '9:16'
          ? { w: 1080, h: 1920 }
          : { w: 1920, h: 1080 }
        : aspectRatio === '9:16'
          ? { w: 720, h: 1280 }
          : { w: 1280, h: 720 };

    const mediaItems = listRegisteredMediaInfos()
      .filter((m) => Boolean(m.url))
      .map((m) => ({
        name: m.name,
        url: m.url!,
        proxyUrl: m.proxyUrl ?? null,
      }));

    const spec: RenderJobSpec = {
      title: s.episodeTitle || s.episodeId || suggestedName,
      episodeId: s.episodeId || 'EPISODE',
      episodeFolderPath: s.episodeFolderPath,
      outputPath: outPath,
      filename: suggestedName,
      res,
      fps,
      dims,
      stopTime: effectiveStopTime,
      videoFitMode: s.videoFitMode,
      hardwareAcceleration: s.hardwareAcceleration,
      useOriginalsForExport: s.useOriginalsForExport,
      clips: s.clips.map((c) => ({ ...c })),
      settings: {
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
      },
      mediaItems,
      voiceoverUrl: s.voiceoverUrl,
      bgmUrl: s.bgmUrl,
      bgmVolume: s.bgmVolume,
      autoDuckBgm: s.bgmDuckingEnabled,
      bgmDuckDb: s.bgmDuckDb,
      sfxEnabled: s.sfxEnabled,
      sfxMasterGain: s.sfxMasterGain,
      sfxCues: s.sfxCues,
      sfxUrls: s.episodeSfxUrls,
      masterToLufs: s.masteringEnabled ? s.targetLufs : null,
    };

    await api.queueEnqueue(spec);
    showToast(`📋 Queued background render: ${suggestedName}`);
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
        {isDesktopEnv() ? (
          <button
            type="button"
            className="btn btn-xs"
            onClick={() => void onQueueBackgroundExport()}
            disabled={clips.length === 0}
            title="Send this export to the background queue so you can edit other episodes"
          >
            📋 Queue Export
          </button>
        ) : null}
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
        {lastOutputPath && isDesktopEnv() ? (
          <button
            type="button"
            className="btn btn-xs"
            onClick={() => void getDesktopApi()?.revealInExplorer(lastOutputPath)}
          >
            📂 Show in Folder
          </button>
        ) : null}
        <p className="empty-body mono" style={{ marginLeft: 'auto' }}>
          {exportFilename(aspectRatio, res, fps)} · {clips.length} clips · {effectiveStopTime.toFixed(1)}s ({estLabel})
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
