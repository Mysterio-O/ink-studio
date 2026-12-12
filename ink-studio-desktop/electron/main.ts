import { app, BrowserWindow, dialog, ipcMain, protocol, shell } from 'electron';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import type {
  DesktopSettings,
  DiscoveredMediaFile,
  ExportChunkPacket,
  ExportFinalizeResult,
  ExportStartOptions,
  ProxyProgressEvent,
  RecentProjectEntry,
  RenderJobSpec,
  RenderQueueJob,
} from './desktopTypes.ts';
import { buildMediaUrl, scanEpisodeFolder, SESSION_FILENAME } from './episodeScanner.ts';
import { detectFfmpeg } from './ffmpegBridge.ts';
import { ProxyGeneratorController } from './proxyManager.ts';
import { RenderQueueManager } from './renderQueue.ts';
import { loadHostRigAssets, runRhubarbLipSync } from './rhubarbRunner.ts';
import { StreamingFaststartMp4Muxer } from './streamingMuxer.ts';
import { detectToolchain } from './toolchainBridge.ts';
import { runWhisperWordAlignment, trimVoiceoverSilence } from './aiAudioRunner.ts';

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'ink-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      bypassCSP: false,
    },
  },
]);

const MIME_BY_EXT: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
};

const DEFAULT_SETTINGS: DesktopSettings = {
  workspaceRoot: '',
  customSfxDir: '',
  defaultExportDir: '',
  hardwareAcceleration: 'prefer-hardware',
  ffmpegPath: '',
  whisperCliPath: '',
  rhubarbPath: '',
  hostRigDir: '',
  recentProjects: [],
};

const allowedRoots = new Set<string>();
const allowedFiles = new Set<string>();
const activeExports = new Map<string, StreamingFaststartMp4Muxer>();
const proxyController = new ProxyGeneratorController();
let mainWindow: BrowserWindow | null = null;
let workerWindow: BrowserWindow | null = null;
let workerActiveJobId: string | null = null;

function destroyWorkerWindow(): void {
  if (workerWindow && !workerWindow.isDestroyed()) {
    workerWindow.destroy();
  }
  workerWindow = null;
  workerActiveJobId = null;
}

const renderQueue = new RenderQueueManager({
  executeJob: async (jobId, spec) => {
    destroyWorkerWindow();
    authorizeDirectory(spec.episodeFolderPath);
    for (const item of spec.mediaItems) {
      try {
        const u = new URL(item.url);
        const p = u.searchParams.get('path');
        if (p) authorizeFile(p);
      } catch {
        /* ignore */
      }
      if (item.proxyUrl) {
        try {
          const u = new URL(item.proxyUrl);
          const p = u.searchParams.get('path');
          if (p) authorizeFile(p);
        } catch {
          /* ignore */
        }
      }
    }

    workerActiveJobId = jobId;
    const win = new BrowserWindow({
      show: false,
      width: 640,
      height: 360,
      webPreferences: {
        preload: path.join(__dirname, 'preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
      },
    });
    workerWindow = win;

    const readyPromise = new Promise<void>((resolve, reject) => {
      const onReady = (ev: Electron.IpcMainEvent) => {
        if (ev.sender !== win.webContents) return;
        ipcMain.removeListener('desktop:workerReady', onReady);
        win.removeListener('closed', onClosedEarly);
        resolve();
      };
      const onClosedEarly = () => {
        ipcMain.removeListener('desktop:workerReady', onReady);
        reject(new Error('Background render worker exited before becoming ready'));
      };
      ipcMain.on('desktop:workerReady', onReady);
      win.once('closed', onClosedEarly);
    });

    win.once('closed', () => {
      const prematureId = workerActiveJobId;
      if (workerWindow === win) {
        workerWindow = null;
        workerActiveJobId = null;
      }
      if (prematureId) {
        renderQueue.failJob(prematureId, 'Background render worker closed unexpectedly');
      }
    });

    const devUrl = process.env.VITE_DEV_SERVER_URL;
    if (devUrl) {
      const url = new URL(devUrl);
      url.searchParams.set('renderWorker', '1');
      await win.loadURL(url.toString());
    } else {
      await win.loadFile(path.join(__dirname, '../dist/index.html'), {
        query: { renderWorker: '1' },
      });
    }

    await readyPromise;
    if (!win.isDestroyed()) {
      win.webContents.send('desktop:workerExecute', { jobId, spec });
    }
  },
  cancelActiveWorker: (jobId) => {
    if (workerWindow && !workerWindow.isDestroyed()) {
      workerWindow.webContents.send('desktop:workerCancel', jobId);
    }
  },
  onQueueChanged: (jobs: RenderQueueJob[]) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('desktop:queueUpdated', jobs);
    }
  },
});

function normPath(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function authorizeDirectory(dirPath: string | null | undefined): void {
  if (!dirPath || !dirPath.trim()) return;
  allowedRoots.add(normPath(dirPath));
}

function authorizeFile(filePath: string | null | undefined): void {
  if (!filePath || !filePath.trim()) return;
  allowedFiles.add(normPath(filePath));
}

function isPathAuthorized(targetPath: string): boolean {
  const normalized = normPath(targetPath);
  if (allowedFiles.has(normalized)) return true;
  for (const root of allowedRoots) {
    if (normalized === root) return true;
    const prefix = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
    if (normalized.startsWith(prefix)) return true;
  }
  return false;
}

function resolveAuthorizedMediaUrl(mediaUrl: string): string {
  const u = new URL(mediaUrl);
  if (u.protocol !== 'ink-media:') throw new Error('Invalid media protocol');
  const raw = u.searchParams.get('path');
  if (!raw) throw new Error('Missing media path');
  const abs = path.resolve(raw);
  if (!isPathAuthorized(abs)) throw new Error('Unauthorized media path');
  return abs;
}

function settingsFilePath(): string {
  return path.join(app.getPath('userData'), 'settings.json');
}

async function readSettings(): Promise<DesktopSettings> {
  try {
    const raw = await fs.promises.readFile(settingsFilePath(), 'utf8');
    const parsed = JSON.parse(raw) as Partial<DesktopSettings>;
    const merged: DesktopSettings = {
      ...DEFAULT_SETTINGS,
      ...parsed,
      recentProjects: Array.isArray(parsed.recentProjects) ? parsed.recentProjects.slice(0, 15) : [],
    };
    authorizeDirectory(merged.workspaceRoot);
    authorizeDirectory(merged.customSfxDir);
    authorizeDirectory(merged.hostRigDir);
    for (const rec of merged.recentProjects) {
      authorizeDirectory(rec.folderPath);
    }
    return merged;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

async function writeSettings(next: DesktopSettings): Promise<DesktopSettings> {
  authorizeDirectory(next.workspaceRoot);
  authorizeDirectory(next.customSfxDir);
  authorizeDirectory(next.hostRigDir);
  for (const rec of next.recentProjects) {
    authorizeDirectory(rec.folderPath);
  }
  await fs.promises.mkdir(path.dirname(settingsFilePath()), { recursive: true });
  await fs.promises.writeFile(settingsFilePath(), JSON.stringify(next, null, 2), 'utf8');
  return next;
}

async function upsertRecentProject(entry: RecentProjectEntry): Promise<DesktopSettings> {
  const current = await readSettings();
  const key = normPath(entry.folderPath);
  const filtered = current.recentProjects.filter((r) => normPath(r.folderPath) !== key);
  const updated: DesktopSettings = {
    ...current,
    recentProjects: [entry, ...filtered].slice(0, 12),
  };
  return writeSettings(updated);
}

function registerMediaProtocol(): void {
  protocol.handle('ink-media', async (request) => {
    try {
      const url = new URL(request.url);
      const rawPath = url.searchParams.get('path');
      if (!rawPath) {
        return new Response('Missing path', { status: 400 });
      }
      const absPath = path.resolve(rawPath);
      if (!isPathAuthorized(absPath)) {
        return new Response('Forbidden', { status: 403 });
      }

      const stat = await fs.promises.stat(absPath);
      if (!stat.isFile()) {
        return new Response('Not found', { status: 404 });
      }

      const ext = path.extname(absPath).toLowerCase();
      const contentType = MIME_BY_EXT[ext] ?? 'application/octet-stream';
      const total = stat.size;
      const rangeHeader = request.headers.get('range');

      if (rangeHeader && total > 0) {
        const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
        if (!match) {
          return new Response('Invalid Range', {
            status: 416,
            headers: { 'Content-Range': `bytes */${total}` },
          });
        }
        let start = match[1] ? Number.parseInt(match[1], 10) : 0;
        let end = match[2] ? Number.parseInt(match[2], 10) : total - 1;
        if (!match[1] && match[2]) {
          // suffix-byte-range: bytes=-N
          const suffix = Number.parseInt(match[2], 10);
          start = Math.max(0, total - suffix);
          end = total - 1;
        }
        if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= total) {
          return new Response('Range Not Satisfiable', {
            status: 416,
            headers: { 'Content-Range': `bytes */${total}` },
          });
        }
        end = Math.min(end, total - 1);
        const chunkLen = end - start + 1;
        const stream = fs.createReadStream(absPath, { start, end });
        request.signal.addEventListener('abort', () => stream.destroy(), { once: true });
        return new Response(Readable.toWeb(stream) as unknown as BodyInit, {
          status: 206,
          headers: {
            'Content-Type': contentType,
            'Content-Length': String(chunkLen),
            'Content-Range': `bytes ${start}-${end}/${total}`,
            'Accept-Ranges': 'bytes',
            'Cache-Control': 'no-store',
          },
        });
      }

      const stream = fs.createReadStream(absPath);
      request.signal.addEventListener('abort', () => stream.destroy(), { once: true });
      return new Response(Readable.toWeb(stream) as unknown as BodyInit, {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'Content-Length': String(total),
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'no-store',
        },
      });
    } catch {
      return new Response('File read error', { status: 404 });
    }
  });
}

function createWindow(): BrowserWindow {
  const iconCandidate = app.isPackaged
    ? path.join(process.resourcesPath, 'icon.png')
    : path.join(__dirname, '../build/icon.png');

  const win = new BrowserWindow({
    width: 1520,
    height: 940,
    minWidth: 1080,
    minHeight: 700,
    backgroundColor: '#0b0f17',
    autoHideMenuBar: true,
    icon: fs.existsSync(iconCandidate) ? iconCandidate : undefined,
    title: 'Ink Explainer Studio Desktop',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    void win.loadURL(devUrl);
  } else {
    void win.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  return win;
}

function registerIpcHandlers(): void {
  ipcMain.handle('desktop:getCapabilities', () => ({
    isDesktop: true,
    appVersion: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    userDataDir: app.getPath('userData'),
  }));

  ipcMain.handle('desktop:getSettings', async () => readSettings());

  ipcMain.handle('desktop:saveSettings', async (_ev, patch: Partial<DesktopSettings>) => {
    const current = await readSettings();
    return writeSettings({
      ...current,
      ...patch,
      recentProjects: Array.isArray(patch.recentProjects)
        ? patch.recentProjects.slice(0, 12)
        : current.recentProjects,
    });
  });

  ipcMain.handle('desktop:recordRecentProject', async (_ev, entry: RecentProjectEntry) => {
    authorizeDirectory(entry.folderPath);
    return upsertRecentProject(entry);
  });

  ipcMain.handle('desktop:pickDirectory', async (_ev, defaultPath?: string) => {
    const res = await dialog.showOpenDialog(mainWindow ?? undefined!, {
      properties: ['openDirectory'],
      defaultPath: defaultPath && fs.existsSync(defaultPath) ? defaultPath : undefined,
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    authorizeDirectory(res.filePaths[0]);
    return res.filePaths[0];
  });

  ipcMain.handle('desktop:pickEpisodeFolder', async () => {
    const settings = await readSettings();
    const defaultPath =
      settings.workspaceRoot && fs.existsSync(settings.workspaceRoot)
        ? settings.workspaceRoot
        : undefined;
    const res = await dialog.showOpenDialog(mainWindow ?? undefined!, {
      title: 'Open Episode Folder',
      properties: ['openDirectory'],
      defaultPath,
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    const folderPath = res.filePaths[0];
    authorizeDirectory(folderPath);
    if (settings.customSfxDir) authorizeDirectory(settings.customSfxDir);
    return scanEpisodeFolder(folderPath, settings.customSfxDir);
  });

  ipcMain.handle('desktop:openEpisodeFolder', async (_ev, folderPath: string) => {
    const resolved = path.resolve(folderPath);
    const stat = await fs.promises.stat(resolved);
    if (!stat.isDirectory()) throw new Error('Episode folder not found');
    const settings = await readSettings();
    authorizeDirectory(resolved);
    if (settings.customSfxDir) authorizeDirectory(settings.customSfxDir);
    return scanEpisodeFolder(resolved, settings.customSfxDir);
  });

  ipcMain.handle('desktop:pickMediaFiles', async () => {
    const res = await dialog.showOpenDialog(mainWindow ?? undefined!, {
      title: 'Select Visual Media Files',
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: 'Images & Video',
          extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'bmp', 'mp4', 'webm', 'mov', 'm4v', 'mkv', 'avi'],
        },
      ],
    });
    if (res.canceled || res.filePaths.length === 0) return [];
    const out: DiscoveredMediaFile[] = [];
    for (const p of res.filePaths) {
      authorizeFile(p);
      try {
        const st = await fs.promises.stat(p);
        out.push({
          name: path.basename(p),
          relativePath: path.basename(p),
          absolutePath: p,
          mediaUrl: buildMediaUrl(p),
          size: st.size,
          lastModified: Math.round(st.mtimeMs),
        });
      } catch {
        /* ignore unreadable */
      }
    }
    return out;
  });

  ipcMain.handle('desktop:saveSession', async (_ev, folderPath: string, jsonText: string) => {
    const resolved = path.resolve(folderPath);
    authorizeDirectory(resolved);
    const target = path.join(resolved, SESSION_FILENAME);
    const tmp = `${target}.tmp`;
    await fs.promises.writeFile(tmp, jsonText, 'utf8');
    await fs.promises.rename(tmp, target);
    return target;
  });

  ipcMain.handle('desktop:saveProjectJson', async (_ev, defaultName: string, jsonText: string) => {
    const res = await dialog.showSaveDialog(mainWindow ?? undefined!, {
      title: 'Save Studio Project .JSON',
      defaultPath: defaultName,
      filters: [{ name: 'Studio Project JSON', extensions: ['json'] }],
    });
    if (res.canceled || !res.filePath) return null;
    await fs.promises.writeFile(res.filePath, jsonText, 'utf8');
    return res.filePath;
  });

  ipcMain.handle(
    'desktop:pickExportPath',
    async (_ev, suggestedFilename: string, preferredDir?: string) => {
      const settings = await readSettings();
      const baseDir =
        (preferredDir && fs.existsSync(preferredDir) && preferredDir) ||
        (settings.defaultExportDir && fs.existsSync(settings.defaultExportDir) && settings.defaultExportDir) ||
        app.getPath('videos');
      const res = await dialog.showSaveDialog(mainWindow ?? undefined!, {
        title: 'Export CFR MP4',
        defaultPath: path.join(baseDir, suggestedFilename),
        filters: [{ name: 'MP4 Video', extensions: ['mp4'] }],
      });
      if (res.canceled || !res.filePath) return null;
      return res.filePath;
    },
  );

  ipcMain.handle('desktop:getDiskFreeBytes', async (_ev, targetPath: string) => {
    try {
      const probeDir = fs.existsSync(targetPath)
        ? (await fs.promises.stat(targetPath)).isDirectory()
          ? targetPath
          : path.dirname(targetPath)
        : path.dirname(targetPath);
      const st = await fs.promises.statfs(probeDir);
      return {
        freeBytes: Number(st.bavail) * Number(st.bsize),
        totalBytes: Number(st.blocks) * Number(st.bsize),
      };
    } catch {
      return null;
    }
  });

  ipcMain.handle('desktop:exportStart', async (_ev, opts: ExportStartOptions) => {
    const id = randomUUID();
    const muxer = new StreamingFaststartMp4Muxer(opts);
    await muxer.open();
    activeExports.set(id, muxer);
    return id;
  });

  ipcMain.handle(
    'desktop:exportWriteBatch',
    async (_ev, sessionId: string, packets: ExportChunkPacket[]) => {
      const muxer = activeExports.get(sessionId);
      if (!muxer) throw new Error(`Unknown export session: ${sessionId}`);
      await muxer.addPackets(packets);
    },
  );

  ipcMain.handle(
    'desktop:exportFinalize',
    async (_ev, sessionId: string): Promise<ExportFinalizeResult> => {
      const muxer = activeExports.get(sessionId);
      if (!muxer) throw new Error(`Unknown export session: ${sessionId}`);
      activeExports.delete(sessionId);
      return muxer.finalize();
    },
  );

  ipcMain.handle('desktop:exportAbort', async (_ev, sessionId: string) => {
    const muxer = activeExports.get(sessionId);
    if (!muxer) return;
    activeExports.delete(sessionId);
    await muxer.abort();
  });

  ipcMain.handle('desktop:revealInExplorer', (_ev, targetPath: string) => {
    if (targetPath) shell.showItemInFolder(path.resolve(targetPath));
  });

  ipcMain.handle('desktop:detectFfmpeg', async () => {
    const settings = await readSettings();
    return detectFfmpeg({
      configuredPath: settings.ffmpegPath,
      resourcesPath: process.resourcesPath,
    });
  });

  ipcMain.handle('desktop:generateProxies', async (_ev, episodeFolderPath: string) => {
    const settings = await readSettings();
    const ffmpeg = await detectFfmpeg({
      configuredPath: settings.ffmpegPath,
      resourcesPath: process.resourcesPath,
    });
    authorizeDirectory(episodeFolderPath);
    const scan = await scanEpisodeFolder(episodeFolderPath, settings.customSfxDir);
    const videoFiles = scan.mediaFiles.filter((m) =>
      /\.(mp4|webm|mov|m4v|mkv|avi)$/i.test(m.name),
    );
    return proxyController.generateForEpisode({
      episodeFolderPath,
      ffmpeg,
      videoFiles,
      onProgress: (ev: ProxyProgressEvent) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('desktop:proxyProgress', ev);
        }
      },
    });
  });

  ipcMain.handle('desktop:cancelProxies', () => {
    proxyController.cancel();
  });

  ipcMain.handle('desktop:queueList', () => renderQueue.list());
  ipcMain.handle('desktop:queueEnqueue', (_ev, spec: RenderJobSpec) => renderQueue.enqueue(spec));
  ipcMain.handle('desktop:queueCancel', (_ev, jobId: string) => renderQueue.cancel(jobId));
  ipcMain.handle('desktop:queueClearFinished', () => renderQueue.clearFinished());

  ipcMain.on('desktop:workerProgress', (_ev, jobId: string, progress: number, label: string) => {
    renderQueue.reportProgress(jobId, progress, label);
  });

  ipcMain.on(
    'desktop:workerDone',
    (
      _ev,
      jobId: string,
      result: { outputPath: string; totalBytes: number; frameCount: number; aborted?: boolean },
    ) => {
      workerActiveJobId = null;
      destroyWorkerWindow();
      renderQueue.completeJob(jobId, result);
    },
  );

  ipcMain.on('desktop:workerError', (_ev, jobId: string, errMsg: string) => {
    workerActiveJobId = null;
    destroyWorkerWindow();
    renderQueue.failJob(jobId, errMsg);
  });

  // Milestone 3: Local Toolchain, Silence Trim, Whisper Alignment, Rhubarb & Host Rig
  ipcMain.handle('desktop:detectToolchain', async () => {
    const settings = await readSettings();
    return detectToolchain(settings, process.resourcesPath);
  });

  ipcMain.handle(
    'desktop:trimSilence',
    async (
      _ev,
      opts: {
        episodeFolderPath: string;
        audioUrl: string;
        thresholdDb?: number;
        minSilenceSec?: number;
      },
    ) => {
      const settings = await readSettings();
      const tc = await detectToolchain(settings, process.resourcesPath);
      if (!tc.ffmpeg.available || !tc.ffmpeg.path) {
        throw new Error('FFmpeg is required to trim voiceover micro-silences.');
      }
      authorizeDirectory(opts.episodeFolderPath);
      const audioPath = resolveAuthorizedMediaUrl(opts.audioUrl);
      return trimVoiceoverSilence({
        ffmpegPath: tc.ffmpeg.path,
        inputAudioPath: audioPath,
        episodeFolderPath: opts.episodeFolderPath,
        thresholdDb: opts.thresholdDb,
        minSilenceSec: opts.minSilenceSec,
      });
    },
  );

  ipcMain.handle(
    'desktop:whisperAlign',
    async (
      _ev,
      opts: {
        episodeFolderPath: string;
        audioUrl: string;
        modelSize?: string;
      },
    ) => {
      const settings = await readSettings();
      const tc = await detectToolchain(settings, process.resourcesPath);
      authorizeDirectory(opts.episodeFolderPath);
      const audioPath = resolveAuthorizedMediaUrl(opts.audioUrl);
      return runWhisperWordAlignment({
        whisper: tc.whisper,
        ffmpegPath: tc.ffmpeg.path,
        audioPath,
        episodeFolderPath: opts.episodeFolderPath,
        modelSize: opts.modelSize,
      });
    },
  );

  ipcMain.handle(
    'desktop:runRhubarb',
    async (
      _ev,
      opts: {
        audioUrl: string;
        startSec?: number;
        endSec?: number;
        dialogText?: string;
      },
    ) => {
      const settings = await readSettings();
      const tc = await detectToolchain(settings, process.resourcesPath);
      if (!tc.rhubarb.available || !tc.rhubarb.path) {
        throw new Error(
          'Rhubarb Lip Sync executable was not found. Configure rhubarb.exe in Settings or add it to PATH.',
        );
      }
      const audioPath = resolveAuthorizedMediaUrl(opts.audioUrl);
      return runRhubarbLipSync({
        rhubarbPath: tc.rhubarb.path,
        ffmpegPath: tc.ffmpeg.path,
        audioPath,
        startSec: opts.startSec,
        endSec: opts.endSec,
        dialogText: opts.dialogText,
      });
    },
  );

  ipcMain.handle('desktop:loadHostRigAssets', async (_ev, rigDir?: string) => {
    const settings = await readSettings();
    const targetDir = (rigDir && rigDir.trim()) || settings.hostRigDir;
    if (!targetDir) {
      throw new Error('Host Rig folder is not configured in Settings.');
    }
    authorizeDirectory(targetDir);
    return loadHostRigAssets(targetDir);
  });

  ipcMain.handle('desktop:getMediaUrlForPath', (_ev, targetPath: string) => {
    const resolved = path.resolve(targetPath);
    if (!isPathAuthorized(resolved)) {
      throw new Error('Target path is outside authorized episode/media directories');
    }
    return buildMediaUrl(resolved);
  });
}

void app.whenReady().then(() => {
  registerMediaProtocol();
  registerIpcHandlers();
  mainWindow = createWindow();
  mainWindow.once('closed', () => {
    mainWindow = null;
    proxyController.cancel();
    destroyWorkerWindow();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      mainWindow = createWindow();
    }
  });
});

app.on('window-all-closed', async () => {
  proxyController.cancel();
  destroyWorkerWindow();
  for (const [id, muxer] of activeExports.entries()) {
    activeExports.delete(id);
    await muxer.abort().catch(() => {});
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
