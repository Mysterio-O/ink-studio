import { contextBridge, ipcRenderer } from 'electron';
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
} from './desktopTypes.ts';

export interface DesktopCapabilities {
  isDesktop: boolean;
  appVersion: string;
  platform: string;
  arch: string;
  userDataDir: string;
}

export interface DesktopBridge {
  getCapabilities(): Promise<DesktopCapabilities>;
  getSettings(): Promise<DesktopSettings>;
  saveSettings(patch: Partial<DesktopSettings>): Promise<DesktopSettings>;
  recordRecentProject(entry: RecentProjectEntry): Promise<DesktopSettings>;
  pickDirectory(defaultPath?: string): Promise<string | null>;
  pickEpisodeFolder(): Promise<EpisodeScanResult | null>;
  openEpisodeFolder(folderPath: string): Promise<EpisodeScanResult>;
  pickMediaFiles(): Promise<DiscoveredMediaFile[]>;
  saveSession(folderPath: string, jsonText: string): Promise<string>;
  saveProjectJson(defaultName: string, jsonText: string): Promise<string | null>;
  pickExportPath(suggestedFilename: string, preferredDir?: string): Promise<string | null>;
  getDiskFreeBytes(targetPath: string): Promise<{ freeBytes: number; totalBytes: number } | null>;
  exportStart(opts: ExportStartOptions): Promise<string>;
  exportWriteBatch(sessionId: string, packets: ExportChunkPacket[]): Promise<void>;
  exportFinalize(sessionId: string): Promise<ExportFinalizeResult>;
  exportAbort(sessionId: string): Promise<void>;
  revealInExplorer(targetPath: string): Promise<void>;

  // Milestone 2: FFmpeg probe, 720p editing proxies, and background render queue
  detectFfmpeg(): Promise<FfmpegInfo>;
  generateProxies(episodeFolderPath: string): Promise<ProxyGenerationResult>;
  cancelProxies(): Promise<void>;
  onProxyProgress(cb: (ev: ProxyProgressEvent) => void): () => void;

  queueList(): Promise<RenderQueueJob[]>;
  queueEnqueue(spec: RenderJobSpec): Promise<RenderQueueJob>;
  queueCancel(jobId: string): Promise<boolean>;
  queueClearFinished(): Promise<RenderQueueJob[]>;
  onQueueUpdated(cb: (jobs: RenderQueueJob[]) => void): () => void;

  // Headless render worker IPC
  workerReady(): void;
  workerReportProgress(jobId: string, progress: number, label: string): void;
  workerReportDone(
    jobId: string,
    result: { outputPath: string; totalBytes: number; frameCount: number; aborted?: boolean },
  ): void;
  workerReportError(jobId: string, errMsg: string): void;
  onWorkerExecute(cb: (payload: { jobId: string; spec: RenderJobSpec }) => void): () => void;
  onWorkerCancel(cb: (jobId: string) => void): () => void;

  // Milestone 3: Local AI & Host Rig tools
  detectToolchain(): Promise<ToolchainStatus>;
  trimSilence(opts: {
    episodeFolderPath: string;
    audioUrl: string;
    thresholdDb?: number;
    minSilenceSec?: number;
  }): Promise<SilenceTrimResult>;
  whisperAlign(opts: {
    episodeFolderPath: string;
    audioUrl: string;
    modelSize?: string;
  }): Promise<WhisperAlignResult>;
  runRhubarb(opts: {
    audioUrl: string;
    startSec?: number;
    endSec?: number;
    dialogText?: string;
  }): Promise<RhubarbMouthCue[]>;
  loadHostRigAssets(rigDir?: string): Promise<HostRigAssetBundle>;
  getMediaUrlForPath(targetPath: string): Promise<string>;
}

const api: DesktopBridge = {
  getCapabilities: () => ipcRenderer.invoke('desktop:getCapabilities'),
  getSettings: () => ipcRenderer.invoke('desktop:getSettings'),
  saveSettings: (patch) => ipcRenderer.invoke('desktop:saveSettings', patch),
  recordRecentProject: (entry) => ipcRenderer.invoke('desktop:recordRecentProject', entry),
  pickDirectory: (defaultPath) => ipcRenderer.invoke('desktop:pickDirectory', defaultPath),
  pickEpisodeFolder: () => ipcRenderer.invoke('desktop:pickEpisodeFolder'),
  openEpisodeFolder: (folderPath) => ipcRenderer.invoke('desktop:openEpisodeFolder', folderPath),
  pickMediaFiles: () => ipcRenderer.invoke('desktop:pickMediaFiles'),
  saveSession: (folderPath, jsonText) => ipcRenderer.invoke('desktop:saveSession', folderPath, jsonText),
  saveProjectJson: (defaultName, jsonText) =>
    ipcRenderer.invoke('desktop:saveProjectJson', defaultName, jsonText),
  pickExportPath: (suggestedFilename, preferredDir) =>
    ipcRenderer.invoke('desktop:pickExportPath', suggestedFilename, preferredDir),
  getDiskFreeBytes: (targetPath) => ipcRenderer.invoke('desktop:getDiskFreeBytes', targetPath),
  exportStart: (opts) => ipcRenderer.invoke('desktop:exportStart', opts),
  exportWriteBatch: (sessionId, packets) =>
    ipcRenderer.invoke('desktop:exportWriteBatch', sessionId, packets),
  exportFinalize: (sessionId) => ipcRenderer.invoke('desktop:exportFinalize', sessionId),
  exportAbort: (sessionId) => ipcRenderer.invoke('desktop:exportAbort', sessionId),
  revealInExplorer: (targetPath) => ipcRenderer.invoke('desktop:revealInExplorer', targetPath),

  detectFfmpeg: () => ipcRenderer.invoke('desktop:detectFfmpeg'),
  generateProxies: (episodeFolderPath) =>
    ipcRenderer.invoke('desktop:generateProxies', episodeFolderPath),
  cancelProxies: () => ipcRenderer.invoke('desktop:cancelProxies'),
  onProxyProgress: (cb) => {
    const listener = (_ev: Electron.IpcRendererEvent, payload: ProxyProgressEvent) => cb(payload);
    ipcRenderer.on('desktop:proxyProgress', listener);
    return () => ipcRenderer.removeListener('desktop:proxyProgress', listener);
  },

  queueList: () => ipcRenderer.invoke('desktop:queueList'),
  queueEnqueue: (spec) => ipcRenderer.invoke('desktop:queueEnqueue', spec),
  queueCancel: (jobId) => ipcRenderer.invoke('desktop:queueCancel', jobId),
  queueClearFinished: () => ipcRenderer.invoke('desktop:queueClearFinished'),
  onQueueUpdated: (cb) => {
    const listener = (_ev: Electron.IpcRendererEvent, jobs: RenderQueueJob[]) => cb(jobs);
    ipcRenderer.on('desktop:queueUpdated', listener);
    return () => ipcRenderer.removeListener('desktop:queueUpdated', listener);
  },

  workerReady: () => ipcRenderer.send('desktop:workerReady'),
  workerReportProgress: (jobId, progress, label) =>
    ipcRenderer.send('desktop:workerProgress', jobId, progress, label),
  workerReportDone: (jobId, result) => ipcRenderer.send('desktop:workerDone', jobId, result),
  workerReportError: (jobId, errMsg) => ipcRenderer.send('desktop:workerError', jobId, errMsg),
  onWorkerExecute: (cb) => {
    const listener = (
      _ev: Electron.IpcRendererEvent,
      payload: { jobId: string; spec: RenderJobSpec },
    ) => cb(payload);
    ipcRenderer.on('desktop:workerExecute', listener);
    return () => ipcRenderer.removeListener('desktop:workerExecute', listener);
  },
  onWorkerCancel: (cb) => {
    const listener = (_ev: Electron.IpcRendererEvent, jobId: string) => cb(jobId);
    ipcRenderer.on('desktop:workerCancel', listener);
    return () => ipcRenderer.removeListener('desktop:workerCancel', listener);
  },

  detectToolchain: () => ipcRenderer.invoke('desktop:detectToolchain'),
  trimSilence: (opts) => ipcRenderer.invoke('desktop:trimSilence', opts),
  whisperAlign: (opts) => ipcRenderer.invoke('desktop:whisperAlign', opts),
  runRhubarb: (opts) => ipcRenderer.invoke('desktop:runRhubarb', opts),
  loadHostRigAssets: (rigDir) => ipcRenderer.invoke('desktop:loadHostRigAssets', rigDir),
  getMediaUrlForPath: (targetPath) => ipcRenderer.invoke('desktop:getMediaUrlForPath', targetPath),
};

contextBridge.exposeInMainWorld('desktopApi', api);
