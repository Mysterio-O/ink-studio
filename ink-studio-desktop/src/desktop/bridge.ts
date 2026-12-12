import type {
  DesktopSettings,
  DiscoveredMediaFile,
  EpisodeScanResult,
  ExportChunkPacket,
  ExportFinalizeResult,
  ExportStartOptions,
  FfmpegInfo,
  HostRigAssetBundle,
  ProxyGenerationResult,
  ProxyProgressEvent,
  RecentProjectEntry,
  RenderJobSpec,
  RenderQueueJob,
  RhubarbMouthCue,
  SilenceTrimResult,
  ToolchainStatus,
  WhisperAlignResult,
} from '../../electron/desktopTypes';
import type { DesktopBridge } from '../../electron/preload';

declare global {
  interface Window {
    desktopApi?: DesktopBridge;
  }
}

export function getDesktopApi(): DesktopBridge | null {
  if (typeof window === 'undefined') return null;
  return window.desktopApi ?? null;
}

export function isDesktopEnv(): boolean {
  return getDesktopApi() !== null;
}

export type {
  DesktopSettings,
  DiscoveredMediaFile,
  EpisodeScanResult,
  ExportChunkPacket,
  ExportFinalizeResult,
  ExportStartOptions,
  FfmpegInfo,
  HostRigAssetBundle,
  ProxyGenerationResult,
  ProxyProgressEvent,
  RecentProjectEntry,
  RenderJobSpec,
  RenderQueueJob,
  RhubarbMouthCue,
  SilenceTrimResult,
  ToolchainStatus,
  WhisperAlignResult,
};
