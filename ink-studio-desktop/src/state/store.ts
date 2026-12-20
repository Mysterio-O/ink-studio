import { create } from 'zustand';
import type {
  AspectRatio,
  Clip,
  ClipMotion,
  ClipTransition,
  Overlay,
  OverlayAnimation,
  OverlayType,
  SfxCue,
  StudioProject,
} from '../types/project';
import {
  STUDIO_VERSION,
  defaultPositionForOverlayType,
  parseStudioProject,
} from '../types/project';
import { clamp, round2 } from '../lib/format';
import { findClipIndexAtTime } from '../lib/timeline';
import { bindMediaToClips, type MediaFileInfo } from '../engine/mediaPool';
import {
  listRegisteredMediaInfos,
  mediaKindForName,
  pauseAllRegisteredVideos,
  registerMediaFiles,
  type VideoFitMode,
} from '../engine/mediaElements';
import {
  extractCanonicalMediaId,
  rebuildAllCaptions,
  syncClipsByWordWeight,
  syncClipsFromSrt,
  type WaveformEnvelope,
} from '../engine/audio';
import {
  pauseLiveAudioPlayback,
  seekLiveAudioPlayback,
  setLiveBgmSource,
  setLiveBgmVolume,
  setLivePlaybackRate,
  setLiveVoiceoverSource,
  startLiveAudioPlayback,
  stopAllLiveSfx,
} from '../engine/liveAudio';
import {
  applyFadeIn,
  applyZoomPreset,
  moveKeyframe,
  nextKeyframeId,
  removeKeyframe,
  upsertKeyframe,
} from '../engine/keyframes';
import {
  createCustomTheme,
  loadCustomThemesFromStorage,
  mergeThemeLibraries,
  saveCustomThemesToStorage,
  type GfxTheme,
} from '../engine/gfxThemes';

export const TAB_IDS = ['clips', 'effects', 'keyframes', 'captions', 'audio', 'sfx', 'gfx'] as const;
export type TabId = (typeof TAB_IDS)[number];

export type ClipFilter = 'all' | 'vid' | 'img';

/** Project-owned fields only — what undo snapshots capture. */
export interface ProjectSlice {
  studioVersion: string;
  episodeId: string;
  episodeTitle: string;
  aspectRatio: AspectRatio;
  totalDuration: number;
  captionOffsetSec: number;
  trailingSilenceSec: number;
  zoomIntensity: number;
  transDuration: number;
  cameraFloat: boolean;
  vignette: boolean;
  showPlaceholderBadges: boolean;
  captionsEnabled: boolean;
  capWordsPerChunk: number;
  capWordGapPx: number;
  capFontSize: number;
  capYPos: number;
  capHighlightColor: string;
  capFontFamily: string;
  captionStyle: 'ink-karaoke' | 'hormozi-punch' | 'doc-box' | 'clean-outline';
  overlaysEnabled: boolean;
  clips: Clip[];
  sfxCues: SfxCue[];
  overlays: Overlay[];
  /** Custom GFX themes embedded in the project (portable). */
  customThemes: GfxTheme[];
}

export interface UiSlice {
  activeTab: TabId;
  clipSearch: string;
  clipFilter: ClipFilter;
  selectedSfxId: string | null;
  selectedOverlayId: string | null;
  toast: string | null;
  /** True only while untouched default preset is displayed (prevents clobbering user autosave). */
  isInitialSeed: boolean;
  /** Active desktop episode folder path (null in standalone/browser mode). */
  episodeFolderPath: string | null;
  /** Hardware acceleration preference for WebCodecs VideoEncoder. */
  hardwareAcceleration: 'prefer-hardware' | 'no-preference' | 'prefer-software';
  /** Half-span window (seconds) shown in the bottom voice waveform (±waveSpanSec). */
  waveSpanSec: number;
  /** Ephemeral canvas replay request for a GFX overlay's entry/exit animation. */
  gfxPreviewRequest: { overlayId: string; nonce: number } | null;
}

export interface PlaybackSlice {
  currentTime: number;
  isPlaying: boolean;
  playbackRate: number;
}

/** Decoded audio & media playback preferences — live media, not serialized into project JSON. */
export interface VoiceSlice {
  voiceoverBuffer: AudioBuffer | null;
  voiceoverBlob: Blob | null;
  voiceoverName: string | null;
  voiceoverUrl: string | null;
  voiceoverDurationSec: number;
  voiceoverBreathPauses: number;
  /** Downsampled RMS bars (0–1) for the mini waveform, shared by both load paths. */
  voiceoverBars: number[];
  /** Analysis envelope used by "snap cuts to voice" and word-level caption sync. */
  voiceoverEnvelope: WaveformEnvelope | null;

  bgmBuffer: AudioBuffer | null;
  bgmBlob: Blob | null;
  bgmName: string | null;
  bgmUrl: string | null;
  bgmVolume: number;
  episodeSfxUrls: Array<{ name: string; mediaUrl: string }>;
  bgmDuckingEnabled: boolean;
  bgmDuckDb: number;
  masteringEnabled: boolean;
  targetLufs: number;
  useProxiesForPreview: boolean;
  useOriginalsForExport: boolean;

  sfxEnabled: boolean;
  sfxMasterGain: number;

  videoFoleyVolume: number;
  videoFitMode: VideoFitMode;
}

export interface EditorActions {
  /** Silent startup seed — populates default clips without pushing undo or overwriting autosave. */
  seedInitialProject(project: StudioProject): void;
  loadProject(project: StudioProject): void;
  replaceClips(clips: Clip[]): void;
  setAspectRatio(ratio: AspectRatio): void;
  setEpisodeMeta(episodeId: string, episodeTitle: string): void;
  setTotalDuration(sec: number): void;
  calibrateDurationByWordWeight(sec: number): void;
  setCaptionOffset(sec: number): void;
  setTrailingSilence(sec: number): void;
  setZoomIntensity(v: number): void;
  setTransDuration(sec: number): void;
  setCameraFloat(on: boolean): void;
  setVignette(on: boolean): void;
  setShowPlaceholderBadges(on: boolean): void;
  setCaptionsEnabled(on: boolean): void;
  setCapWordsPerChunk(n: number): void;
  setCapWordGapPx(px: number): void;
  setOverlaysEnabled(on: boolean): void;

  setClipMotion(clipIndex: number, motion: ClipMotion): void;
  setClipTransition(clipIndex: number, transition: ClipTransition): void;
  setClipTransDur(clipIndex: number, dur: number | null): void;
  setClipText(clipIndex: number, text: string): void;
  setClipLabel(clipIndex: number, label: string): void;
  toggleClipHybrid(clipIndex: number): void;
  nudgeClipBoundary(clipIndex: number, deltaSec: number): void;
  snapClipStartToPlayhead(clipIndex: number): void;
  tapCutAtPlayhead(): void;
  setClipStart(clipIndex: number, start: number): void;
  upsertClipKeyframe(
    clipIndex: number,
    t: number,
    props: import('../engine/keyframes').KeyframeProps,
    easing?: import('../engine/keyframes').KeyframeEasing,
  ): void;
  removeClipKeyframe(clipIndex: number, keyId: string): void;
  moveClipKeyframe(clipIndex: number, keyId: string, newT: number): void;
  setClipUseKeyframes(clipIndex: number, on: boolean): void;
  clearClipKeyframes(clipIndex: number): void;
  applyZoomToClip(clipIndex: number, mode: 'in' | 'out'): void;
  applyFadeInToClip(clipIndex: number, fadeSec?: number): void;
  applyParsedScript(clips: Clip[]): void;
  importSrtText(srtText: string): void;
  setCaptionStyle(style: ProjectSlice['captionStyle']): void;
  setCapFontSize(px: number): void;
  setCapYPos(v: number): void;
  setCapHighlightColor(color: string): void;
  setCapFontFamily(family: string): void;
  bindMediaFiles(files: MediaFileInfo[], allowSequential?: boolean): void;
  bindSingleClipMedia(clipIndex: number, fileInfo: MediaFileInfo): void;

  addSfxCue(cue: SfxCue): void;
  replaceSfxCues(cues: SfxCue[], label?: string): void;
  updateSfxCue(id: string, patch: Partial<SfxCue>): void;
  removeSfxCue(id: string): void;
  nudgeSfxCue(id: string, deltaSec: number): void;
  snapSfxCueToPlayhead(id: string): void;
  reanchorSfxCues(): number;

  addOverlay(overlay: Overlay): void;
  updateOverlay(id: string, patch: Partial<Overlay>): void;
  removeOverlay(id: string): void;
  nudgeOverlay(id: string, deltaSec: number): void;
  snapOverlayToPlayhead(id: string): void;
  reanchorOverlays(): number;
  setOverlayGeometry(
    id: string,
    geom: { x: number; y: number; w: number; h: number },
    opts?: { transient?: boolean },
  ): void;
  setOverlayShape(id: string, shape: Overlay['shape']): void;
  setOverlayType(id: string, type: OverlayType): void;
  resetOverlayBox(id: string): void;
  setOverlayTheme(id: string, themeId: string): void;
  setOverlayColors(id: string, colors: Overlay['colors']): void;
  setOverlayAnim(id: string, anim: Partial<OverlayAnimation> | undefined): void;
  triggerOverlayAnimPreview(id: string): void;
  addCustomTheme(name: string, palette: Partial<import('../engine/gfxThemes').ThemePalette>): GfxTheme;
  removeCustomTheme(id: string): void;
  hydrateThemesFromStorage(): void;
  saveThemesToStorage(): void;
  restoreWorkspace(input: {
    project: StudioProject;
    session: {
      playhead: number;
      activeTab: string;
      selectedOverlayId: string | null;
      selectedSfxId: string | null;
      aspectRatio: '16:9' | '9:16';
      playbackRate: number;
    };
  }): void;
  collectMediaNames(): string[];
  applyVoiceSnapClips(
    clips: Array<Clip & { captionChunks?: import('../engine/audio').CaptionChunk[] }>,
    totalDuration: number,
    mode: string,
  ): void;
  setVoiceLoaded(name: string, durationSec: number, breathPauses: number): void;
  setVoiceoverBuffer(
    buffer: AudioBuffer | null,
    name: string | null,
    durationSec: number,
    breathPauses: number,
    envelope?: import('../engine/audio').WaveformEnvelope | null,
    bars?: number[],
    blob?: Blob | null,
    url?: string | null,
  ): void;
  setBgmBuffer(
    buffer: AudioBuffer | null,
    name: string | null,
    blob?: Blob | null,
    url?: string | null,
  ): void;
  setEpisodeSfxUrls(items: Array<{ name: string; mediaUrl: string }>): void;
  setBgmVolume(vol: number): void;
  setBgmDuckingEnabled(on: boolean): void;
  setBgmDuckDb(db: number): void;
  setMasteringEnabled(on: boolean): void;
  setTargetLufs(lufs: number): void;
  setUseProxiesForPreview(on: boolean): void;
  setUseOriginalsForExport(on: boolean): void;
  setSfxEnabled(on: boolean): void;
  setSfxMasterGain(gain: number): void;
  setVideoFoleyVolume(vol: number): void;
  setVideoFitMode(mode: VideoFitMode): void;

  /** User-initiated seek — clamps time and seeks live audio/SFX state. */
  setCurrentTime(t: number): void;
  /** Internal rAF engine tick — updates playhead without re-seeking live <audio>. */
  setPlayheadFromEngine(t: number): void;
  jumpPrevClip(): void;
  jumpNextClip(): void;
  play(): void;
  pause(): void;
  togglePlay(): void;
  setPlaybackRate(rate: number): void;

  setActiveTab(tab: TabId): void;
  setClipSearch(q: string): void;
  setClipFilter(f: ClipFilter): void;
  setSelectedSfxId(id: string | null): void;
  setSelectedOverlayId(id: string | null): void;
  showToast(msg: string | null): void;
  setEpisodeFolderPath(folderPath: string | null): void;
  setHardwareAcceleration(mode: 'prefer-hardware' | 'no-preference' | 'prefer-software'): void;
  setWaveSpanSec(spanSec: number): void;

  undo(): void;
  redo(): void;
  canUndo(): boolean;
  canRedo(): boolean;
}

export type EditorStore = ProjectSlice &
  UiSlice &
  PlaybackSlice &
  VoiceSlice &
  EditorActions & {
    undoCount: number;
    redoCount: number;
  };

const MAX_HISTORY = 50;

function emptyProject(): ProjectSlice {
  return {
    studioVersion: STUDIO_VERSION,
    episodeId: '',
    episodeTitle: '',
    aspectRatio: '16:9',
    totalDuration: 0,
    captionOffsetSec: 0,
    trailingSilenceSec: 0.25,
    zoomIntensity: 0.09,
    transDuration: 0.28,
    cameraFloat: true,
    vignette: true,
    showPlaceholderBadges: true,
    captionsEnabled: true,
    capWordsPerChunk: 6,
    capWordGapPx: 20,
    capFontSize: 44,
    capYPos: 0.88,
    capHighlightColor: '#FACC15',
    capFontFamily: 'Inter',
    captionStyle: 'ink-karaoke',
    overlaysEnabled: true,
    clips: [],
    sfxCues: [],
    overlays: [],
    customThemes: [],
  };
}

function snapshotProject(s: ProjectSlice): ProjectSlice {
  return {
    ...s,
    clips: s.clips.map((c) => ({
      ...c,
      ...(c.keyframes ? { keyframes: c.keyframes.map((k) => ({ ...k, props: { ...k.props } })) } : {}),
    })),
    sfxCues: s.sfxCues.map((x) => ({ ...x })),
    overlays: s.overlays.map((x) => ({
      ...x,
      ...(x.colors ? { colors: { ...x.colors } } : {}),
      ...(x.anim ? { anim: { ...x.anim } } : {}),
    })),
    customThemes: s.customThemes.map((t) => ({ ...t, palette: { ...t.palette } })),
  };
}

function buildCaptionsForClips(
  clips: Clip[],
  opts: {
    capWordsPerChunk: number;
    trailingSilenceSec: number;
    envelope: WaveformEnvelope | null;
  },
): Clip[] {
  return rebuildAllCaptions(clips, {
    wordsPerChunk: opts.capWordsPerChunk,
    trailingSilenceSec: opts.trailingSilenceSec,
    cumVoiced: opts.envelope?.cumVoiced,
    winSec: opts.envelope?.winSec,
  });
}

function autoRebindRegisteredMedia(clips: Clip[]): Clip[] {
  const registered = listRegisteredMediaInfos();
  if (registered.length === 0 || clips.length === 0) return clips;
  const bound = bindMediaToClips(clips, registered, {
    allowSequential: false,
    preserveExisting: true,
  });
  return bound.map((b) => {
    const { mediaKind: _mk, ...rest } = b;
    void _mk;
    return rest;
  });
}

function reanchorSfxList(sfxCues: SfxCue[], clips: Clip[]): { cues: SfxCue[]; updated: number } {
  if (sfxCues.length === 0 || clips.length === 0) return { cues: sfxCues, updated: 0 };
  const clipById = new Map<string, Clip>();
  for (const c of clips) clipById.set(c.id.toUpperCase(), c);
  let updated = 0;
  const cues = sfxCues.map((cue) => {
    if (!cue.clipId) return cue;
    const target = clipById.get(cue.clipId.toUpperCase());
    if (target && Number.isFinite(target.start)) {
      updated += 1;
      return { ...cue, time: round2(target.start) };
    }
    return cue;
  });
  return { cues, updated };
}

function reanchorOverlayList(overlays: Overlay[], clips: Clip[]): { overlays: Overlay[]; updated: number } {
  if (overlays.length === 0 || clips.length === 0) return { overlays, updated: 0 };
  const clipById = new Map<string, Clip>();
  for (const c of clips) clipById.set(c.id.toUpperCase(), c);
  let updated = 0;
  const next = overlays.map((ov) => {
    if (!ov.clipId) return ov;
    const target = clipById.get(ov.clipId.toUpperCase());
    if (target && Number.isFinite(target.start)) {
      updated += 1;
      return { ...ov, start: round2(target.start) };
    }
    return ov;
  });
  return { overlays: next, updated };
}

function buildLoadedProjectSlice(
  project: StudioProject,
  envelope: WaveformEnvelope | null,
  overrideRatio?: AspectRatio,
): ProjectSlice {
  const ratio = overrideRatio || project.aspectRatio;
  const isVert = ratio === '9:16';
  const capWordsPerChunk = isVert ? 3 : 6;
  const capYPos = isVert ? 0.72 : 0.88;
  const reboundClips = autoRebindRegisteredMedia(project.clips.map((c) => ({ ...c })));
  const captionedClips = buildCaptionsForClips(reboundClips, {
    capWordsPerChunk,
    trailingSilenceSec: project.trailingSilenceSec,
    envelope,
  });

  return snapshotProject({
    studioVersion: project.studioVersion || STUDIO_VERSION,
    episodeId: project.episodeId,
    episodeTitle: project.episodeTitle,
    aspectRatio: ratio,
    totalDuration: project.totalDuration,
    captionOffsetSec: project.captionOffsetSec,
    trailingSilenceSec: project.trailingSilenceSec,
    zoomIntensity: 0.09,
    transDuration: 0.28,
    cameraFloat: true,
    vignette: true,
    showPlaceholderBadges: true,
    captionsEnabled: true,
    capWordsPerChunk,
    capWordGapPx: 20,
    capFontSize: 44,
    capYPos,
    capHighlightColor: '#FACC15',
    capFontFamily: 'Inter',
    captionStyle: 'ink-karaoke',
    overlaysEnabled: true,
    clips: captionedClips,
    sfxCues: project.sfxCues.map((c) => ({ ...c })),
    overlays: project.overlays.map((c) => ({ ...c })),
    customThemes: (project.customThemes ?? []).map((t) => ({
      ...t,
      palette: { ...t.palette },
    })),
  });
}

const undoStack: ProjectSlice[] = [];
const redoStack: ProjectSlice[] = [];

/** Test helper — clears history without touching the store instance. */
export function __clearHistory(): void {
  undoStack.length = 0;
  redoStack.length = 0;
}

export const useEditorStore = create<EditorStore>((set, get) => {
  /** Push undo snapshot before a mutating project edit. */
  function commit(label: string, mutate: (p: ProjectSlice) => ProjectSlice): void {
    const state = get();
    undoStack.push(snapshotProject(state));
    if (undoStack.length > MAX_HISTORY) undoStack.shift();
    redoStack.length = 0;
    const project = mutate(snapshotProject(state));
    set({
      ...project,
      isInitialSeed: false,
      undoCount: undoStack.length,
      redoCount: 0,
      toast: label,
    });
  }

  function applyProject(next: ProjectSlice): void {
    set({
      ...next,
      undoCount: undoStack.length,
      redoCount: redoStack.length,
    });
  }

  return {
    ...emptyProject(),
    // UI
    activeTab: 'clips',
    clipSearch: '',
    clipFilter: 'all',
    selectedSfxId: null,
    selectedOverlayId: null,
    toast: null,
    isInitialSeed: false,
    episodeFolderPath: null,
    hardwareAcceleration: 'prefer-hardware',
    waveSpanSec: 5,
    gfxPreviewRequest: null,
    // Playback
    currentTime: 0,
    isPlaying: false,
    playbackRate: 1,
    // Voiceover / BGM / SFX / Foley (decoded media, not undoable project state)
    voiceoverBuffer: null,
    voiceoverBlob: null,
    voiceoverName: null,
    voiceoverUrl: null,
    voiceoverDurationSec: 0,
    voiceoverBreathPauses: 0,
    voiceoverBars: [],
    voiceoverEnvelope: null,
    bgmBuffer: null,
    bgmBlob: null,
    bgmName: null,
    bgmUrl: null,
    bgmVolume: 0.12,
    episodeSfxUrls: [],
    bgmDuckingEnabled: true,
    bgmDuckDb: 9,
    masteringEnabled: true,
    targetLufs: -14,
    useProxiesForPreview: true,
    useOriginalsForExport: true,
    sfxEnabled: true,
    sfxMasterGain: 1.4,
    videoFoleyVolume: 0,
    videoFitMode: 'autofit',
    undoCount: 0,
    redoCount: 0,

    seedInitialProject(project: StudioProject) {
      const next = buildLoadedProjectSlice(project, get().voiceoverEnvelope);
      set({
        ...next,
        currentTime: 0,
        isPlaying: false,
        isInitialSeed: true,
      });
    },

    loadProject(project: StudioProject) {
      pauseLiveAudioPlayback();
      pauseAllRegisteredVideos();
      const env = get().voiceoverEnvelope;
      commit(`Loaded ${project.episodeTitle || project.episodeId || 'project'}`, () =>
        buildLoadedProjectSlice(project, env),
      );
      set({
        currentTime: 0,
        isPlaying: false,
        clipSearch: '',
        clipFilter: 'all',
        isInitialSeed: false,
      });
    },

    replaceClips(clips: Clip[]) {
      const env = get().voiceoverEnvelope;
      commit('Replace clips', (p) => ({
        ...p,
        clips: buildCaptionsForClips(
          clips.map((c) => ({ ...c })),
          {
            capWordsPerChunk: p.capWordsPerChunk,
            trailingSilenceSec: p.trailingSilenceSec,
            envelope: env,
          },
        ),
      }));
    },

    setAspectRatio(ratio: AspectRatio) {
      const env = get().voiceoverEnvelope;
      commit(`Format ${ratio}`, (p) => {
        const isVert = ratio === '9:16';
        let capYPos = p.capYPos;
        let capWordsPerChunk = p.capWordsPerChunk;
        if (isVert && capYPos > 0.78) capYPos = 0.72;
        else if (!isVert && capYPos === 0.72) capYPos = 0.88;
        if (isVert && capWordsPerChunk >= 5) capWordsPerChunk = 3;
        else if (!isVert && capWordsPerChunk === 3) capWordsPerChunk = 6;
        const clips =
          capWordsPerChunk !== p.capWordsPerChunk
            ? buildCaptionsForClips(p.clips, {
                capWordsPerChunk,
                trailingSilenceSec: p.trailingSilenceSec,
                envelope: env,
              })
            : p.clips;
        return { ...p, aspectRatio: ratio, capYPos, capWordsPerChunk, clips };
      });
    },

    setEpisodeMeta(episodeId: string, episodeTitle: string) {
      commit('Rename episode', (p) => ({ ...p, episodeId, episodeTitle }));
    },

    setTotalDuration(sec: number) {
      commit('Set duration', (p) => ({ ...p, totalDuration: Math.max(0, sec) }));
    },

    calibrateDurationByWordWeight(sec: number) {
      const total = Math.max(5, round2(sec));
      const env = get().voiceoverEnvelope;
      commit(`Calibrate duration (${total}s)`, (p) => {
        if (p.clips.length === 0) return { ...p, totalDuration: total };
        const timed = syncClipsByWordWeight(p.clips, total, {
          wordsPerChunk: p.capWordsPerChunk,
          trailingSilenceSec: p.trailingSilenceSec,
          cumVoiced: env?.cumVoiced,
          winSec: env?.winSec,
        });
        const { cues } = reanchorSfxList(p.sfxCues, timed);
        const { overlays } = reanchorOverlayList(p.overlays, timed);
        return { ...p, clips: timed, totalDuration: total, sfxCues: cues, overlays };
      });
    },

    setCaptionOffset(sec: number) {
      commit('Caption offset', (p) => ({ ...p, captionOffsetSec: sec }));
    },

    setTrailingSilence(sec: number) {
      const env = get().voiceoverEnvelope;
      const nextTrim = Math.max(0, sec);
      commit('Trailing silence', (p) => ({
        ...p,
        trailingSilenceSec: nextTrim,
        clips: buildCaptionsForClips(p.clips, {
          capWordsPerChunk: p.capWordsPerChunk,
          trailingSilenceSec: nextTrim,
          envelope: env,
        }),
      }));
    },

    setZoomIntensity(v: number) {
      commit('Zoom intensity', (p) => ({ ...p, zoomIntensity: clamp(v, 0, 0.3) }));
    },

    setTransDuration(sec: number) {
      commit('Transition duration', (p) => ({ ...p, transDuration: clamp(sec, 0, 2) }));
    },

    setCameraFloat(on: boolean) {
      commit(on ? 'Camera float ON' : 'Camera float OFF', (p) => ({ ...p, cameraFloat: on }));
    },

    setVignette(on: boolean) {
      commit(on ? 'Vignette ON' : 'Vignette OFF', (p) => ({ ...p, vignette: on }));
    },

    setShowPlaceholderBadges(on: boolean) {
      commit(on ? 'Storyboard badges ON' : 'Storyboard badges OFF', (p) => ({
        ...p,
        showPlaceholderBadges: on,
      }));
    },

    setCaptionsEnabled(on: boolean) {
      commit(on ? 'Captions ON' : 'Captions OFF', (p) => ({ ...p, captionsEnabled: on }));
    },

    setCapWordsPerChunk(n: number) {
      const words = Math.round(clamp(n, 1, 12));
      const env = get().voiceoverEnvelope;
      commit(`Captions ${words} words/line`, (p) => ({
        ...p,
        capWordsPerChunk: words,
        clips: buildCaptionsForClips(p.clips, {
          capWordsPerChunk: words,
          trailingSilenceSec: p.trailingSilenceSec,
          envelope: env,
        }),
      }));
    },

    setCapWordGapPx(px: number) {
      commit('Caption word gap', (p) => ({ ...p, capWordGapPx: Math.round(clamp(px, 6, 48)) }));
    },

    setOverlaysEnabled(on: boolean) {
      commit(on ? 'Motion GFX ON' : 'Motion GFX OFF', (p) => ({ ...p, overlaysEnabled: on }));
    },

    setClipMotion(clipIndex: number, motion: ClipMotion) {
      commit(`Motion ${motion}`, (p) => {
        const clips = p.clips.map((c, i) => (i === clipIndex ? { ...c, motion } : c));
        return { ...p, clips };
      });
    },

    setClipTransition(clipIndex: number, transition: ClipTransition) {
      commit(`Transition ${transition}`, (p) => {
        const clips = p.clips.map((c, i) => (i === clipIndex ? { ...c, transition } : c));
        return { ...p, clips };
      });
    },

    setClipTransDur(clipIndex: number, dur: number | null) {
      commit(dur == null ? 'Reset transition duration' : `Transition ${dur}s`, (p) => {
        const clips = p.clips.map((c, i) =>
          i === clipIndex ? { ...c, transDur: dur == null ? null : round2(clamp(dur, 0, 3)) } : c,
        );
        return { ...p, clips };
      });
    },

    upsertClipKeyframe(clipIndex, t, props, easing) {
      commit('Edit keyframe', (p) => {
        const clips = p.clips.map((c, i) => {
          if (i !== clipIndex) return c;
          const keyframes = upsertKeyframe(c.keyframes, t, props, easing ?? 'ease-in-out', nextKeyframeId);
          return { ...c, keyframes, useKeyframes: true };
        });
        return { ...p, clips };
      });
    },

    removeClipKeyframe(clipIndex, keyId) {
      commit('Delete keyframe', (p) => {
        const clips = p.clips.map((c, i) => {
          if (i !== clipIndex) return c;
          const keyframes = removeKeyframe(c.keyframes, keyId);
          return {
            ...c,
            keyframes,
            useKeyframes: keyframes.length >= 2 ? c.useKeyframes : false,
          };
        });
        return { ...p, clips };
      });
    },

    moveClipKeyframe(clipIndex, keyId, newT) {
      commit('Move keyframe', (p) => {
        const clips = p.clips.map((c, i) => {
          if (i !== clipIndex) return c;
          const keyframes = moveKeyframe(c.keyframes, keyId, newT, Math.max(0.1, c.end - c.start));
          return { ...c, keyframes };
        });
        return { ...p, clips };
      });
    },

    setClipUseKeyframes(clipIndex, on) {
      commit(on ? 'Enable keyframes' : 'Disable keyframes', (p) => {
        const clips = p.clips.map((c, i) => (i === clipIndex ? { ...c, useKeyframes: on } : c));
        return { ...p, clips };
      });
    },

    clearClipKeyframes(clipIndex) {
      commit('Clear keyframes', (p) => {
        const clips = p.clips.map((c, i) =>
          i === clipIndex ? { ...c, keyframes: [], useKeyframes: false } : c,
        );
        return { ...p, clips };
      });
    },

    applyZoomToClip(clipIndex, mode) {
      commit(mode === 'in' ? 'Zoom in keyframes' : 'Zoom out keyframes', (p) => {
        const clips = p.clips.map((c, i) => {
          if (i !== clipIndex) return c;
          const { keys, useKeyframes } = applyZoomPreset(c.keyframes, Math.max(0.1, c.end - c.start), mode, {
            idFactory: nextKeyframeId,
          });
          return { ...c, keyframes: keys, useKeyframes };
        });
        return { ...p, clips };
      });
    },

    applyFadeInToClip(clipIndex, fadeSec = 0.4) {
      commit('Fade in keyframes', (p) => {
        const clips = p.clips.map((c, i) => {
          if (i !== clipIndex) return c;
          const { keys, useKeyframes } = applyFadeIn(c.keyframes, Math.max(0.1, c.end - c.start), fadeSec, {
            idFactory: nextKeyframeId,
          });
          return { ...c, keyframes: keys, useKeyframes };
        });
        return { ...p, clips };
      });
    },

    setClipText(clipIndex: number, text: string) {
      const env = get().voiceoverEnvelope;
      commit('Edit text', (p) => {
        const clips = p.clips.map((c, i) => {
          if (i !== clipIndex) return c;
          return buildCaptionsForClips([{ ...c, text }], {
            capWordsPerChunk: p.capWordsPerChunk,
            trailingSilenceSec: p.trailingSilenceSec,
            envelope: env,
          })[0];
        });
        return { ...p, clips };
      });
    },

    setClipLabel(clipIndex: number, label: string) {
      commit('Edit label', (p) => {
        const clips = p.clips.map((c, i) => (i === clipIndex ? { ...c, label } : c));
        return { ...p, clips };
      });
    },

    toggleClipHybrid(clipIndex: number) {
      commit('Toggle IMG/VID', (p) => {
        const clips = p.clips.map((c, i) => {
          if (i !== clipIndex) return c;
          const isHybridVid = !c.isHybridVid;
          const id = `${isHybridVid ? 'VID' : 'IMG'}-${String(c.index).padStart(3, '0')}`;
          return { ...c, isHybridVid, id };
        });
        return { ...p, clips };
      });
    },

    nudgeClipBoundary(clipIndex: number, deltaSec: number) {
      const env = get().voiceoverEnvelope;
      commit(`Nudge clip ${clipIndex + 1}`, (p) => {
        if (clipIndex < 0 || clipIndex >= p.clips.length - 1) return p;
        const clips = p.clips.map((c) => ({ ...c }));
        const cur = clips[clipIndex];
        const next = clips[clipIndex + 1];
        const newEnd = round2(
          Math.max(cur.start + 0.5, Math.min(next.end - 0.5, cur.end + deltaSec)),
        );
        cur.end = newEnd;
        next.start = newEnd;
        const rebuilt = buildCaptionsForClips([cur, next], {
          capWordsPerChunk: p.capWordsPerChunk,
          trailingSilenceSec: p.trailingSilenceSec,
          envelope: env,
        });
        clips[clipIndex] = rebuilt[0];
        clips[clipIndex + 1] = rebuilt[1];
        return { ...p, clips };
      });
    },

    snapClipStartToPlayhead(clipIndex: number) {
      const t = get().currentTime;
      const env = get().voiceoverEnvelope;
      commit(`Snap clip ${clipIndex + 1} to playhead`, (p) => {
        if (clipIndex < 0 || clipIndex >= p.clips.length) return p;
        const clips = p.clips.map((c) => ({ ...c }));
        const cur = clips[clipIndex];
        const prev = clipIndex > 0 ? clips[clipIndex - 1] : null;
        const next = clipIndex < clips.length - 1 ? clips[clipIndex + 1] : null;
        let start = round2(t);
        if (prev) start = Math.max(prev.start + 0.25, start);
        if (next) start = Math.min(next.start - 0.25, start);
        const duration = Math.max(0.25, cur.end - cur.start);
        cur.start = start;
        cur.end = round2(start + duration);
        if (prev) prev.end = start;
        const rebuilt = buildCaptionsForClips(clips, {
          capWordsPerChunk: p.capWordsPerChunk,
          trailingSilenceSec: p.trailingSilenceSec,
          envelope: env,
        });
        return { ...p, clips: rebuilt };
      });
    },

    tapCutAtPlayhead() {
      const state = get();
      const idx = findClipIndexAtTime(state.clips, state.currentTime);
      if (idx < 0 || idx >= state.clips.length - 1) {
        set({ toast: 'Already on the final clip' });
        return;
      }
      const cutTime = round2(state.currentTime);
      const curClip = state.clips[idx];
      if (cutTime <= curClip.start + 0.3) return;
      const env = state.voiceoverEnvelope;

      commit(`Tap cut ${curClip.id}`, (p) => {
        const before = p.clips.slice(0, idx).map((c) => ({ ...c }));
        const updatedCur = { ...p.clips[idx], end: cutTime };
        const remRaw = p.clips.slice(idx + 1).map((c) => ({ ...c }));
        const remDur = Math.max(1, p.totalDuration - cutTime);
        const timedRem = syncClipsByWordWeight(remRaw, remDur, {
          wordsPerChunk: p.capWordsPerChunk,
          trailingSilenceSec: p.trailingSilenceSec,
        }).map((c, rIdx, arr) => ({
          ...c,
          start: round2(cutTime + c.start),
          end: rIdx === arr.length - 1 ? p.totalDuration : round2(cutTime + c.end),
        }));
        const merged = buildCaptionsForClips([...before, updatedCur, ...timedRem], {
          capWordsPerChunk: p.capWordsPerChunk,
          trailingSilenceSec: p.trailingSilenceSec,
          envelope: env,
        });
        return { ...p, clips: merged };
      });
    },

    setClipStart(clipIndex: number, start: number) {
      const env = get().voiceoverEnvelope;
      commit('Set clip start', (p) => {
        const clips = p.clips.map((c, i) => {
          if (i !== clipIndex) return c;
          const duration = Math.max(0.25, c.end - c.start);
          const s = round2(start);
          return buildCaptionsForClips([{ ...c, start: s, end: round2(s + duration) }], {
            capWordsPerChunk: p.capWordsPerChunk,
            trailingSilenceSec: p.trailingSilenceSec,
            envelope: env,
          })[0];
        });
        return { ...p, clips };
      });
    },

    applyParsedScript(clips: Clip[]) {
      const env = get().voiceoverEnvelope;
      const voDur = get().voiceoverDurationSec;
      commit(`Apply script (${clips.length} scenes)`, (p) => {
        const targetDur = voDur > 0 ? voDur : Math.max(5, p.totalDuration || clips.length * 5);
        const rebound = autoRebindRegisteredMedia(clips);
        const timed = syncClipsByWordWeight(rebound, targetDur, {
          wordsPerChunk: p.capWordsPerChunk,
          trailingSilenceSec: p.trailingSilenceSec,
          cumVoiced: env?.cumVoiced,
          winSec: env?.winSec,
        });
        return {
          ...p,
          clips: timed.map((c, i) => ({ ...c, index: i + 1 })),
          totalDuration: timed[timed.length - 1]?.end ?? targetDur,
        };
      });
    },

    importSrtText(srtText: string) {
      const env = get().voiceoverEnvelope;
      commit('Sync from .SRT', (p) => {
        if (p.clips.length === 0) return p;
        const synced = syncClipsFromSrt(p.clips, srtText, Math.max(5, p.totalDuration), {
          wordsPerChunk: p.capWordsPerChunk,
          trailingSilenceSec: p.trailingSilenceSec,
          cumVoiced: env?.cumVoiced,
          winSec: env?.winSec,
        });
        const newTotal = Math.max(p.totalDuration, synced[synced.length - 1]?.end ?? p.totalDuration);
        const { cues } = reanchorSfxList(p.sfxCues, synced);
        const { overlays } = reanchorOverlayList(p.overlays, synced);
        return {
          ...p,
          clips: synced,
          totalDuration: newTotal,
          sfxCues: cues,
          overlays,
        };
      });
    },

    setCaptionStyle(style: ProjectSlice['captionStyle']) {
      commit(`Caption style ${style}`, (p) => ({ ...p, captionStyle: style }));
    },

    setCapFontSize(px: number) {
      commit('Caption size', (p) => ({ ...p, capFontSize: clamp(px, 16, 120) }));
    },

    setCapYPos(v: number) {
      commit('Caption position', (p) => ({ ...p, capYPos: clamp(v, 0.3, 0.98) }));
    },

    setCapHighlightColor(color: string) {
      commit('Caption highlight', (p) => ({ ...p, capHighlightColor: color }));
    },

    setCapFontFamily(family: string) {
      commit('Caption font', (p) => ({ ...p, capFontFamily: family }));
    },

    bindMediaFiles(files: MediaFileInfo[], allowSequential = true) {
      registerMediaFiles(files);
      const env = get().voiceoverEnvelope;
      commit(`Bind media (${files.length} files)`, (p) => {
        // If workspace had 0 clips, build initial clips from uploaded media (matches v3.6.1)
        if (p.clips.length === 0) {
          const initial: Clip[] = files.map((f, idx) => {
            const n = idx + 1;
            const kind = mediaKindForName(f.name);
            const isVid = kind === 'video';
            const cid =
              extractCanonicalMediaId(f.name) ||
              `${isVid ? 'VID' : 'IMG'}-${String(n).padStart(3, '0')}`;
            return {
              index: n,
              id: cid,
              isHybridVid: isVid || cid.startsWith('VID') || cid.startsWith('CODE'),
              archetype: isVid ? 'VID-ACTION' : 'SCENE',
              text: `Scene ${n} (${cid})`,
              motion: 'zoom-in',
              transition: 'dissolve',
              label: cid,
              start: 0,
              end: 5,
              mediaName: f.name,
            };
          });
          const targetDur = Math.max(5, p.totalDuration || initial.length * 5);
          const timed = syncClipsByWordWeight(initial, targetDur, {
            wordsPerChunk: p.capWordsPerChunk,
            trailingSilenceSec: p.trailingSilenceSec,
            cumVoiced: env?.cumVoiced,
            winSec: env?.winSec,
          });
          return {
            ...p,
            clips: timed,
            totalDuration: timed[timed.length - 1]?.end ?? targetDur,
          };
        }

        const bound = bindMediaToClips(p.clips, files, {
          allowSequential,
          preserveExisting: true,
        });
        return {
          ...p,
          clips: bound.map((c) => {
            const { mediaKind: _mk, ...clipFields } = c;
            void _mk;
            return {
              ...clipFields,
              mediaName: c.mediaName ?? null,
            };
          }),
        };
      });
    },

    bindSingleClipMedia(clipIndex: number, fileInfo: MediaFileInfo) {
      registerMediaFiles([fileInfo]);
      commit(`Bind ${fileInfo.name}`, (p) => {
        const clips = p.clips.map((c, i) => {
          if (i !== clipIndex) return c;
          const kind = mediaKindForName(fileInfo.name);
          return {
            ...c,
            mediaName: fileInfo.name,
            isHybridVid: kind === 'video' ? true : kind === 'image' ? false : c.isHybridVid,
          };
        });
        return { ...p, clips };
      });
    },

    addSfxCue(cue: SfxCue) {
      commit(`Add SFX ${cue.file}`, (p) => ({ ...p, sfxCues: [...p.sfxCues, { ...cue }] }));
    },

    replaceSfxCues(cues: SfxCue[], label = 'Auto-plan SFX') {
      commit(label, (p) => ({
        ...p,
        sfxCues: [...cues].sort((a, b) => a.time - b.time),
      }));
    },

    updateSfxCue(id: string, patch: Partial<SfxCue>) {
      commit('Update SFX', (p) => ({
        ...p,
        sfxCues: p.sfxCues.map((s) => (s.id === id ? { ...s, ...patch } : s)),
      }));
    },

    removeSfxCue(id: string) {
      commit('Delete SFX', (p) => ({ ...p, sfxCues: p.sfxCues.filter((s) => s.id !== id) }));
    },

    nudgeSfxCue(id: string, deltaSec: number) {
      commit('Nudge SFX', (p) => ({
        ...p,
        sfxCues: p.sfxCues.map((s) =>
          s.id === id ? { ...s, time: round2(Math.max(0, s.time + deltaSec)) } : s,
        ),
      }));
    },

    snapSfxCueToPlayhead(id: string) {
      const t = round2(get().currentTime);
      commit('Snap SFX to playhead', (p) => ({
        ...p,
        sfxCues: p.sfxCues.map((s) => (s.id === id ? { ...s, time: t, offsetSec: 0 } : s)),
      }));
    },

    reanchorSfxCues() {
      let count = 0;
      commit('Sync SFX to clips', (p) => {
        const res = reanchorSfxList(p.sfxCues, p.clips);
        count = res.updated;
        return { ...p, sfxCues: res.cues };
      });
      set({ toast: `🔗 Synced ${count} SFX cue(s) to clip start times` });
      return count;
    },

    addOverlay(overlay: Overlay) {
      commit(`Add overlay ${overlay.type}`, (p) => ({
        ...p,
        overlays: [...p.overlays, { ...overlay }],
      }));
    },

    updateOverlay(id: string, patch: Partial<Overlay>) {
      commit('Update overlay', (p) => ({
        ...p,
        overlays: p.overlays.map((o) => (o.id === id ? { ...o, ...patch } : o)),
      }));
    },

    removeOverlay(id: string) {
      commit('Delete overlay', (p) => ({ ...p, overlays: p.overlays.filter((o) => o.id !== id) }));
    },

    nudgeOverlay(id: string, deltaSec: number) {
      commit('Nudge overlay', (p) => ({
        ...p,
        overlays: p.overlays.map((o) =>
          o.id === id ? { ...o, start: round2(Math.max(0, o.start + deltaSec)) } : o,
        ),
      }));
    },

    snapOverlayToPlayhead(id: string) {
      const t = round2(get().currentTime);
      commit('Snap overlay to playhead', (p) => ({
        ...p,
        overlays: p.overlays.map((o) => (o.id === id ? { ...o, start: t, offsetSec: 0 } : o)),
      }));
    },

    reanchorOverlays() {
      let count = 0;
      commit('Sync overlays to clips', (p) => {
        const res = reanchorOverlayList(p.overlays, p.clips);
        count = res.updated;
        return { ...p, overlays: res.overlays };
      });
      set({ toast: `🔗 Synced ${count} GFX overlay(s) to clip start times` });
      return count;
    },

    setOverlayGeometry(id: string, geom: { x: number; y: number; w: number; h: number }, opts?: { transient?: boolean }) {
      const apply = (o: Overlay): Overlay => ({
        ...o,
        x: clamp(geom.x, -0.1, 1.1),
        y: clamp(geom.y, -0.1, 1.1),
        w: clamp(geom.w, 0.05, 1.2),
        h: clamp(geom.h, 0.03, 1.2),
      });
      if (opts?.transient) {
        set({
          overlays: get().overlays.map((o) => (o.id === id ? apply(o) : o)),
        });
        return;
      }
      commit('Move overlay', (p) => ({
        ...p,
        overlays: p.overlays.map((o) => (o.id === id ? apply(o) : o)),
      }));
    },

    setOverlayShape(id: string, shape: Overlay['shape']) {
      commit(`Shape ${shape}`, (p) => ({
        ...p,
        overlays: p.overlays.map((o) => (o.id === id ? { ...o, shape } : o)),
      }));
    },

    setOverlayType(id: string, type: OverlayType) {
      commit(`Card type ${type}`, (p) => ({
        ...p,
        overlays: p.overlays.map((o) => {
          if (o.id !== id) return o;
          const hasCustomBox = o.x != null || o.y != null || o.w != null || o.h != null;
          return {
            ...o,
            type,
            ...(hasCustomBox ? {} : { position: defaultPositionForOverlayType(type) }),
          };
        }),
      }));
    },

    resetOverlayBox(id: string) {
      commit('Reset card layout', (p) => ({
        ...p,
        overlays: p.overlays.map((o) => {
          if (o.id !== id) return o;
          const next: Overlay = {
            ...o,
            position: defaultPositionForOverlayType(o.type),
          };
          delete next.x;
          delete next.y;
          delete next.w;
          delete next.h;
          return next;
        }),
      }));
    },

    setOverlayTheme(id: string, themeId: string) {
      commit(`Theme ${themeId}`, (p) => ({
        ...p,
        overlays: p.overlays.map((o) => {
          if (o.id !== id) return o;
          const next: Overlay = {
            ...o,
            themeId,
            theme: themeId === 'parchment' ? 'parchment' : 'dark',
          };
          delete next.colors;
          return next;
        }),
      }));
    },

    setOverlayColors(id: string, colors: Overlay['colors']) {
      commit(colors ? 'Overlay colors' : 'Reset overlay colors', (p) => ({
        ...p,
        overlays: p.overlays.map((o) => {
          if (o.id !== id) return o;
          if (!colors) {
            const next: Overlay = { ...o };
            delete next.colors;
            return next;
          }
          return { ...o, colors: { ...o.colors, ...colors } };
        }),
      }));
    },

    setOverlayAnim(id: string, anim: Partial<OverlayAnimation> | undefined) {
      commit(anim ? 'Overlay animation' : 'Reset overlay animation', (p) => ({
        ...p,
        overlays: p.overlays.map((o) => {
          if (o.id !== id) return o;
          if (!anim) {
            const next: Overlay = { ...o };
            delete next.anim;
            return next;
          }
          return { ...o, anim: { ...o.anim, ...anim } };
        }),
      }));
    },

    triggerOverlayAnimPreview(id: string) {
      set({
        gfxPreviewRequest: {
          overlayId: id,
          nonce: (get().gfxPreviewRequest?.nonce ?? 0) + 1,
        },
      });
    },

    addCustomTheme(name, palette) {
      const theme = createCustomTheme(name, palette);
      commit(`Theme ${theme.name}`, (p) => ({
        ...p,
        customThemes: [...p.customThemes, theme],
      }));
      saveCustomThemesToStorage([...get().customThemes]);
      return theme;
    },

    removeCustomTheme(id) {
      commit('Delete theme', (p) => ({
        ...p,
        customThemes: p.customThemes.filter((t) => t.id !== id),
      }));
      saveCustomThemesToStorage(get().customThemes);
    },

    hydrateThemesFromStorage() {
      const stored = loadCustomThemesFromStorage();
      if (stored.length === 0) return;
      set({
        customThemes: mergeThemeLibraries(get().customThemes, stored),
      });
    },

    saveThemesToStorage() {
      saveCustomThemesToStorage(get().customThemes);
    },

    restoreWorkspace(input) {
      pauseLiveAudioPlayback();
      pauseAllRegisteredVideos();
      const { project, session } = input;
      const env = get().voiceoverEnvelope;
      commit('Resume session', () =>
        buildLoadedProjectSlice(project, env, session.aspectRatio || project.aspectRatio),
      );
      set({
        currentTime: clamp(session.playhead || 0, 0, Math.max(0, project.totalDuration)),
        isPlaying: false,
        isInitialSeed: false,
        playbackRate: clamp(session.playbackRate || 1, 0.25, 2),
        selectedOverlayId: session.selectedOverlayId ?? null,
        selectedSfxId: session.selectedSfxId ?? null,
        activeTab: (TAB_IDS as readonly string[]).includes(session.activeTab)
          ? (session.activeTab as TabId)
          : 'clips',
      });
    },

    collectMediaNames() {
      return get()
        .clips.map((c) => c.mediaName)
        .filter((n): n is string => Boolean(n));
    },

    applyVoiceSnapClips(clips, totalDuration, mode) {
      const env = get().voiceoverEnvelope;
      commit(`Voice snap (${mode})`, (p) => {
        const nextClips: Clip[] = clips.map((c, i) => ({
          ...c,
          index: i + 1,
          captionChunks:
            c.captionChunks && c.captionChunks.length > 0
              ? c.captionChunks
              : buildCaptionsForClips([c], {
                  capWordsPerChunk: p.capWordsPerChunk,
                  trailingSilenceSec: p.trailingSilenceSec,
                  envelope: env,
                })[0].captionChunks,
        }));
        const { cues } = reanchorSfxList(p.sfxCues, nextClips);
        const { overlays } = reanchorOverlayList(p.overlays, nextClips);
        return {
          ...p,
          clips: nextClips,
          totalDuration,
          sfxCues: cues,
          overlays,
        };
      });
    },

    setVoiceLoaded(name, durationSec, breathPauses) {
      set({
        voiceoverName: name,
        voiceoverDurationSec: durationSec,
        voiceoverBreathPauses: breathPauses,
        toast: `🎧 ${name} · ${durationSec.toFixed(1)}s · ${breathPauses} breath pauses`,
      });
    },

    setVoiceoverBuffer(buffer, name, durationSec, breathPauses, envelope, bars, blob, url) {
      const state = get();
      setLiveVoiceoverSource(blob ?? null, buffer);

      const nextEnvelope = envelope ?? null;
      let nextTotal = state.totalDuration;
      let nextClips = state.clips;

      if (buffer && durationSec > 0) {
        const roundedDur = round2(durationSec);
        if (state.totalDuration <= 0 || state.clips.length === 0 || state.isInitialSeed) {
          nextTotal = roundedDur;
        } else if (roundedDur > state.totalDuration) {
          // Ensure playback & export never cut off the end of a slightly longer voiceover
          nextTotal = roundedDur;
        }
        if (state.clips.length > 0) {
          nextClips = buildCaptionsForClips(state.clips, {
            capWordsPerChunk: state.capWordsPerChunk,
            trailingSilenceSec: state.trailingSilenceSec,
            envelope: nextEnvelope,
          });
        }
      }

      set({
        voiceoverBuffer: buffer,
        voiceoverBlob: blob ?? null,
        voiceoverName: name,
        voiceoverUrl: url ?? null,
        voiceoverDurationSec: durationSec,
        voiceoverBreathPauses: breathPauses,
        voiceoverEnvelope: nextEnvelope,
        voiceoverBars: bars ?? [],
        totalDuration: nextTotal,
        clips: nextClips,
        toast: buffer
          ? `🎧 ${name} · ${durationSec.toFixed(1)}s · ${breathPauses} breath pauses`
          : 'Voiceover cleared',
      });
    },

    setBgmBuffer(buffer, name, blob, url) {
      setLiveBgmSource(blob ?? null, get().bgmVolume);
      set({
        bgmBuffer: buffer,
        bgmBlob: blob ?? null,
        bgmName: name,
        bgmUrl: url ?? null,
        toast: buffer ? `🎵 Loaded BGM: ${name}` : 'BGM cleared',
      });
    },

    setEpisodeSfxUrls(items) {
      set({ episodeSfxUrls: items });
    },

    setBgmVolume(vol: number) {
      const clamped = clamp(vol, 0, 1);
      setLiveBgmVolume(clamped);
      set({ bgmVolume: clamped });
    },

    setBgmDuckingEnabled(on: boolean) {
      set({ bgmDuckingEnabled: on });
    },

    setBgmDuckDb(db: number) {
      set({ bgmDuckDb: clamp(db, 0, 18) });
    },

    setMasteringEnabled(on: boolean) {
      set({ masteringEnabled: on });
    },

    setTargetLufs(lufs: number) {
      set({ targetLufs: clamp(lufs, -24, -6) });
    },

    setUseProxiesForPreview(on: boolean) {
      set({ useProxiesForPreview: on });
    },

    setUseOriginalsForExport(on: boolean) {
      set({ useOriginalsForExport: on });
    },

    setSfxEnabled(on: boolean) {
      if (!on) stopAllLiveSfx();
      set({ sfxEnabled: on });
    },

    setSfxMasterGain(gain: number) {
      set({ sfxMasterGain: clamp(gain, 0, 2.5) });
    },

    setVideoFoleyVolume(vol: number) {
      set({ videoFoleyVolume: clamp(vol, 0, 1) });
    },

    setVideoFitMode(mode: VideoFitMode) {
      set({ videoFitMode: mode });
    },

    setCurrentTime(t: number) {
      const s = get();
      const clamped = clamp(t, 0, Math.max(0, s.totalDuration));
      set({ currentTime: clamped });
      seekLiveAudioPlayback(clamped, s.sfxCues, s.isPlaying, s.playbackRate);
    },

    setPlayheadFromEngine(t: number) {
      const total = get().totalDuration;
      set({ currentTime: clamp(t, 0, Math.max(0, total)) });
    },

    jumpPrevClip() {
      const s = get();
      if (s.clips.length === 0) return;
      const curIdx = findClipIndexAtTime(s.clips, s.currentTime);
      const prevIdx = Math.max(0, curIdx - 1);
      const target = clamp(s.clips[prevIdx].start + 0.01, 0, Math.max(0, s.totalDuration));
      set({ currentTime: target });
      seekLiveAudioPlayback(target, s.sfxCues, s.isPlaying, s.playbackRate);
    },

    jumpNextClip() {
      const s = get();
      if (s.clips.length === 0) return;
      const curIdx = findClipIndexAtTime(s.clips, s.currentTime);
      const nextIdx = Math.min(s.clips.length - 1, curIdx + 1);
      const target = clamp(s.clips[nextIdx].start + 0.01, 0, Math.max(0, s.totalDuration));
      set({ currentTime: target });
      seekLiveAudioPlayback(target, s.sfxCues, s.isPlaying, s.playbackRate);
    },

    play() {
      const s = get();
      let startT = s.currentTime;
      if (s.totalDuration > 0 && startT >= s.totalDuration - 0.02) {
        startT = 0;
      }
      set({ currentTime: startT, isPlaying: true });
      startLiveAudioPlayback({
        currentTime: startT,
        playbackRate: s.playbackRate,
        sfxCues: s.sfxCues,
        bgmVolume: s.bgmVolume,
      });
    },

    pause() {
      pauseLiveAudioPlayback();
      pauseAllRegisteredVideos();
      set({ isPlaying: false });
    },

    togglePlay() {
      if (get().isPlaying) get().pause();
      else get().play();
    },

    setPlaybackRate(rate: number) {
      const clamped = clamp(rate, 0.25, 2);
      const s = get();
      set({ playbackRate: clamped });
      setLivePlaybackRate(clamped, s.currentTime, s.isPlaying);
    },

    setActiveTab(tab: TabId) {
      set({ activeTab: tab });
    },

    setClipSearch(q: string) {
      set({ clipSearch: q });
    },

    setClipFilter(f: ClipFilter) {
      set({ clipFilter: f });
    },

    setSelectedSfxId(id: string | null) {
      set({ selectedSfxId: id });
    },

    setSelectedOverlayId(id: string | null) {
      set({ selectedOverlayId: id });
    },

    showToast(msg: string | null) {
      set({ toast: msg });
    },

    setEpisodeFolderPath(folderPath: string | null) {
      set({ episodeFolderPath: folderPath });
    },

    setHardwareAcceleration(mode: 'prefer-hardware' | 'no-preference' | 'prefer-software') {
      set({ hardwareAcceleration: mode });
    },

    setWaveSpanSec(spanSec: number) {
      set({ waveSpanSec: clamp(spanSec, 1, 30) });
    },

    undo() {
      if (undoStack.length === 0) return;
      const prev = undoStack.pop()!;
      redoStack.push(snapshotProject(get()));
      applyProject(prev);
      set({ toast: 'Undo', undoCount: undoStack.length, redoCount: redoStack.length });
    },

    redo() {
      if (redoStack.length === 0) return;
      const next = redoStack.pop()!;
      undoStack.push(snapshotProject(get()));
      applyProject(next);
      set({ toast: 'Redo', undoCount: undoStack.length, redoCount: redoStack.length });
    },

    canUndo() {
      return undoStack.length > 0;
    },

    canRedo() {
      return redoStack.length > 0;
    },
  };
});

/** Non-React accessor for the preview engine (must not subscribe / re-render). */
export function getEditorState(): EditorStore {
  return useEditorStore.getState();
}

export function selectActiveClipIndex(state: { clips: Clip[]; currentTime: number }): number {
  return findClipIndexAtTime(state.clips, state.currentTime);
}

export function selectFilteredClips(state: {
  clips: Clip[];
  clipSearch: string;
  clipFilter: ClipFilter;
}): Array<{ clip: Clip; index: number }> {
  const query = state.clipSearch.toLowerCase().trim();
  return state.clips
    .map((clip, index) => ({ clip, index }))
    .filter(({ clip }) => {
      if (state.clipFilter === 'vid' && !clip.isHybridVid) return false;
      if (state.clipFilter === 'img' && clip.isHybridVid) return false;
      if (!query) return true;
      return (
        clip.id.toLowerCase().includes(query) ||
        clip.text.toLowerCase().includes(query) ||
        clip.archetype.toLowerCase().includes(query) ||
        clip.label.toLowerCase().includes(query)
      );
    });
}

export function loadProjectFromUnknown(data: unknown): void {
  useEditorStore.getState().loadProject(parseStudioProject(data));
}
