import type { Clip, SfxCue } from '../src/types/project.ts';
import type { GfxTheme } from '../src/engine/gfxThemes.ts';
import type { VideoFitMode } from '../src/engine/mediaElements.ts';
import type { RenderSettings } from '../src/engine/render.ts';

export interface RecentProjectEntry {
  folderPath: string;
  episodeId: string;
  episodeTitle: string;
  clipCount: number;
  durationSec: number;
  lastOpenedAt: string;
}

export interface DesktopSettings {
  workspaceRoot: string;
  customSfxDir: string;
  defaultExportDir: string;
  hardwareAcceleration: 'prefer-hardware' | 'no-preference' | 'prefer-software';
  ffmpegPath: string;
  whisperCliPath: string;
  rhubarbPath: string;
  hostRigDir: string;
  recentProjects: RecentProjectEntry[];
}

export interface DiscoveredMediaFile {
  name: string;
  relativePath: string;
  absolutePath: string;
  mediaUrl: string;
  proxyPath?: string | null;
  proxyUrl?: string | null;
  size: number;
  lastModified: number;
}

export interface DiscoveredSfxFile {
  name: string;
  absolutePath: string;
  mediaUrl: string;
}

export interface EpisodeScanResult {
  folderPath: string;
  sessionJsonText: string | null;
  projectJsonPath: string | null;
  projectJsonText: string | null;
  voiceoverPath: string | null;
  voiceoverName: string | null;
  voiceoverUrl: string | null;
  bgmPath: string | null;
  bgmName: string | null;
  bgmUrl: string | null;
  mediaFiles: DiscoveredMediaFile[];
  sfxFiles: DiscoveredSfxFile[];
}

export interface ExportStartOptions {
  outputPath: string;
  width: number;
  height: number;
  fps: number;
  audio?: {
    sampleRate: number;
    numberOfChannels: number;
    bitrate: number;
  } | null;
}

export interface ExportChunkPacket {
  kind: 'video' | 'audio';
  bytes: Uint8Array;
  isKey?: boolean;
  description?: Uint8Array | null;
}

export interface ExportFinalizeResult {
  outputPath: string;
  totalBytes: number;
  frameCount: number;
}

export interface FfmpegInfo {
  available: boolean;
  path: string | null;
  source: 'settings' | 'bundled' | 'path' | 'missing';
  version: string | null;
  preferredH264Encoder: string | null;
}

export interface ProxyGenerationResult {
  episodeFolderPath: string;
  generated: number;
  reused: number;
  failed: Array<{ name: string; error: string }>;
  proxyMap: Record<string, { proxyPath: string; proxyUrl: string }>;
}

export interface ProxyProgressEvent {
  episodeFolderPath: string;
  current: number;
  total: number;
  fileName: string;
  status: 'encoding' | 'reused' | 'done' | 'cancelled' | 'error';
}

export interface RenderJobMediaItem {
  name: string;
  url: string;
  proxyUrl?: string | null;
}

export interface RenderJobSpec {
  title: string;
  episodeId: string;
  episodeFolderPath: string | null;
  outputPath: string;
  filename: string;
  res: '720' | '1080';
  fps: number;
  dims: { w: number; h: number };
  stopTime: number;
  videoFitMode: VideoFitMode;
  hardwareAcceleration: 'no-preference' | 'prefer-hardware' | 'prefer-software';
  useOriginalsForExport: boolean;
  clips: Clip[];
  settings: RenderSettings & { customThemes?: GfxTheme[] };
  mediaItems: RenderJobMediaItem[];
  voiceoverUrl: string | null;
  bgmUrl: string | null;
  bgmVolume: number;
  autoDuckBgm: boolean;
  bgmDuckDb: number;
  sfxEnabled: boolean;
  sfxMasterGain: number;
  sfxCues: SfxCue[];
  sfxUrls: Array<{ name: string; mediaUrl: string }>;
  masterToLufs: number | null;
}

export type RenderJobStatus =
  | 'queued'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled';

export interface RenderQueueJob {
  id: string;
  title: string;
  episodeId: string;
  outputPath: string;
  filename: string;
  res: '720' | '1080';
  fps: number;
  stopTime: number;
  status: RenderJobStatus;
  progress: number;
  label: string;
  error: string | null;
  totalBytes?: number;
  frameCount?: number;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface ToolchainStatus {
  ffmpeg: FfmpegInfo;
  whisper: {
    available: boolean;
    mode: 'cli' | 'faster-whisper' | 'missing';
    path: string | null;
    detail: string | null;
  };
  rhubarb: {
    available: boolean;
    path: string | null;
    version: string | null;
  };
  hostRig: {
    available: boolean;
    dir: string | null;
    character: string | null;
    outfits: string[];
    poses: string[];
    backgrounds: string[];
  };
}

export interface SilenceTrimResult {
  outputPath: string;
  outputName: string;
  outputUrl: string;
  inputDurationSec: number;
  outputDurationSec: number;
  trimmedSec: number;
}

export interface WhisperWordTiming {
  word: string;
  start: number;
  end: number;
}

export interface WhisperAlignResult {
  srtText: string;
  srtPath: string;
  wordsPath: string;
  words: WhisperWordTiming[];
}

export type RhubarbMouthShape = 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | 'G' | 'H' | 'X';

export interface RhubarbMouthCue {
  start: number;
  end: number;
  value: RhubarbMouthShape;
}

export interface HostRigConfig {
  character?: string;
  canvasSize?: [number, number];
  outputResolution?: [number, number];
  fps?: number;
  defaultOutfit?: string;
  defaultPose?: string;
  defaultBackground?: string;
  splashLoopFpsDivisor?: number;
  poseAnchor?: [number, number];
  splashOffset?: [number, number];
  outfitOffset?: [number, number];
  headOffset?: [number, number];
  eyesOffset?: [number, number];
  browsOffset?: [number, number];
  mouthOffset?: [number, number];
  breathingAmplitudePx?: number;
  breathingSpeedRadPerSec?: number;
  blinkIntervalFrames?: number;
  blinkClosedFrames?: number;
  blinkHalfFrames?: number;
  uiTransforms?: Record<string, { scale: number; offsetX: number; offsetY: number }>;
}

export interface HostRigAssetBundle {
  rigDir: string;
  config: HostRigConfig;
  backgrounds: Record<string, string>;
  splashLoopUrls: string[];
  outfits: Record<string, string>;
  headUrl: string | null;
  eyes: Record<'open' | 'half' | 'closed', string | null>;
  brows: Record<string, string>;
  mouths: Record<string, string>;
}

