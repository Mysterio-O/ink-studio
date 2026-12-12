import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type {
  DiscoveredMediaFile,
  FfmpegInfo,
  ProxyGenerationResult,
  ProxyProgressEvent,
} from './desktopTypes.ts';
import { buildMediaUrl } from './episodeScanner.ts';

export const PROXY_DIR_NAME = '.inkstudio-proxies';
const MANIFEST_NAME = 'manifest.json';
const VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v|mkv|avi)$/i;

export interface ProxyManifestEntry {
  sourceName: string;
  sourceSize: number;
  sourceMtimeMs: number;
  proxyFilename: string;
}

export interface ProxyManifest {
  version: 1;
  entries: Record<string, ProxyManifestEntry>;
}

export function proxyDirForEpisode(episodeFolderPath: string): string {
  return path.join(path.resolve(episodeFolderPath), PROXY_DIR_NAME);
}

export function buildProxyFilename(sourceName: string): string {
  const base = path.basename(sourceName, path.extname(sourceName)).replace(/[^a-zA-Z0-9._-]+/g, '_');
  return `${base}.proxy.mp4`;
}

export async function readProxyManifest(proxyDir: string): Promise<ProxyManifest> {
  try {
    const raw = await fs.promises.readFile(path.join(proxyDir, MANIFEST_NAME), 'utf8');
    const parsed = JSON.parse(raw) as ProxyManifest;
    if (parsed && typeof parsed === 'object' && parsed.entries) {
      return parsed;
    }
  } catch {
    /* fresh manifest */
  }
  return { version: 1, entries: {} };
}

export async function writeProxyManifest(proxyDir: string, manifest: ProxyManifest): Promise<void> {
  await fs.promises.mkdir(proxyDir, { recursive: true });
  const target = path.join(proxyDir, MANIFEST_NAME);
  const tmp = `${target}.tmp`;
  await fs.promises.writeFile(tmp, JSON.stringify(manifest, null, 2), 'utf8');
  await fs.promises.rename(tmp, target);
}

/**
 * Look up any already-generated valid proxies for discovered media files in an episode folder.
 */
export async function attachExistingProxies(
  episodeFolderPath: string,
  mediaFiles: DiscoveredMediaFile[],
): Promise<DiscoveredMediaFile[]> {
  const proxyDir = proxyDirForEpisode(episodeFolderPath);
  const manifest = await readProxyManifest(proxyDir);

  return mediaFiles.map((m) => {
    if (!VIDEO_EXT_RE.test(m.name)) return m;
    const entry = manifest.entries[m.name];
    if (!entry) return m;
    if (entry.sourceSize !== m.size || Math.abs(entry.sourceMtimeMs - m.lastModified) > 2000) {
      return m;
    }
    const proxyPath = path.join(proxyDir, entry.proxyFilename);
    if (!fs.existsSync(proxyPath)) return m;
    return {
      ...m,
      proxyPath,
      proxyUrl: buildMediaUrl(proxyPath),
    };
  });
}

export function buildProxyFfmpegArgs(
  inputPath: string,
  outputPath: string,
  encoder: string | null,
): string[] {
  const args = [
    '-y',
    '-i',
    inputPath,
    '-vf',
    "scale='min(1280,iw)':-2",
    '-an',
    '-g',
    '15',
    '-bf',
    '0',
    '-pix_fmt',
    'yuv420p',
  ];

  if (encoder === 'h264_nvenc') {
    args.push('-c:v', 'h264_nvenc', '-preset', 'p3', '-cq', '24');
  } else if (encoder === 'h264_qsv') {
    args.push('-c:v', 'h264_qsv', '-global_quality', '24');
  } else if (encoder === 'h264_amf') {
    args.push('-c:v', 'h264_amf', '-quality', 'speed');
  } else if (encoder === 'h264_mf') {
    args.push('-c:v', 'h264_mf');
  } else if (encoder === 'libopenh264') {
    args.push('-c:v', 'libopenh264', '-b:v', '4M');
  } else {
    args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23');
  }

  args.push('-movflags', '+faststart', outputPath);
  return args;
}

export class ProxyGeneratorController {
  private activeChild: ChildProcess | null = null;
  private cancelled = false;

  cancel(): void {
    this.cancelled = true;
    if (this.activeChild && !this.activeChild.killed) {
      this.activeChild.kill();
    }
  }

  async generateForEpisode(input: {
    episodeFolderPath: string;
    ffmpeg: FfmpegInfo;
    videoFiles: Array<{ name: string; absolutePath: string; size: number; lastModified: number }>;
    onProgress?: (ev: ProxyProgressEvent) => void;
  }): Promise<ProxyGenerationResult> {
    this.cancelled = false;
    const { episodeFolderPath, ffmpeg, videoFiles } = input;
    if (!ffmpeg.available || !ffmpeg.path) {
      throw new Error(
        'FFmpeg was not found. Configure FFmpeg path in Settings or install ffmpeg on PATH to generate 720p scrub proxies.',
      );
    }

    const proxyDir = proxyDirForEpisode(episodeFolderPath);
    await fs.promises.mkdir(proxyDir, { recursive: true });
    const manifest = await readProxyManifest(proxyDir);

    const proxyMap: Record<string, { proxyPath: string; proxyUrl: string }> = {};
    const failed: Array<{ name: string; error: string }> = [];
    let generated = 0;
    let reused = 0;

    for (let i = 0; i < videoFiles.length; i++) {
      if (this.cancelled) {
        input.onProgress?.({
          episodeFolderPath,
          current: i,
          total: videoFiles.length,
          fileName: videoFiles[i].name,
          status: 'cancelled',
        });
        break;
      }

      const vf = videoFiles[i];
      const existing = manifest.entries[vf.name];
      const existingPath = existing ? path.join(proxyDir, existing.proxyFilename) : null;
      if (
        existing &&
        existingPath &&
        existing.sourceSize === vf.size &&
        Math.abs(existing.sourceMtimeMs - vf.lastModified) <= 2000 &&
        fs.existsSync(existingPath)
      ) {
        reused += 1;
        proxyMap[vf.name] = { proxyPath: existingPath, proxyUrl: buildMediaUrl(existingPath) };
        input.onProgress?.({
          episodeFolderPath,
          current: i + 1,
          total: videoFiles.length,
          fileName: vf.name,
          status: 'reused',
        });
        continue;
      }

      const proxyFilename = buildProxyFilename(vf.name);
      const outPath = path.join(proxyDir, proxyFilename);
      const tmpOut = `${outPath}.tmp.mp4`;

      input.onProgress?.({
        episodeFolderPath,
        current: i + 1,
        total: videoFiles.length,
        fileName: vf.name,
        status: 'encoding',
      });

      try {
        try {
          await this.transcodeSingle(
            ffmpeg.path,
            buildProxyFfmpegArgs(vf.absolutePath, tmpOut, ffmpeg.preferredH264Encoder),
          );
        } catch (primaryErr) {
          // If hardware encoder rejects an unusual stream, fall back to software H.264 cleanly
          if (
            ffmpeg.preferredH264Encoder &&
            ffmpeg.preferredH264Encoder !== 'libx264' &&
            !this.cancelled
          ) {
            await fs.promises.rm(tmpOut, { force: true }).catch(() => {});
            await this.transcodeSingle(
              ffmpeg.path,
              buildProxyFfmpegArgs(vf.absolutePath, tmpOut, 'libx264'),
            );
          } else {
            throw primaryErr;
          }
        }
        await fs.promises.rm(outPath, { force: true }).catch(() => {});
        await fs.promises.rename(tmpOut, outPath);
        manifest.entries[vf.name] = {
          sourceName: vf.name,
          sourceSize: vf.size,
          sourceMtimeMs: vf.lastModified,
          proxyFilename,
        };
        await writeProxyManifest(proxyDir, manifest);
        proxyMap[vf.name] = { proxyPath: outPath, proxyUrl: buildMediaUrl(outPath) };
        generated += 1;
      } catch (err) {
        await fs.promises.rm(tmpOut, { force: true }).catch(() => {});
        if (this.cancelled) break;
        failed.push({ name: vf.name, error: (err as Error).message });
      }
    }

    if (!this.cancelled) {
      input.onProgress?.({
        episodeFolderPath,
        current: videoFiles.length,
        total: videoFiles.length,
        fileName: '',
        status: 'done',
      });
    }

    return {
      episodeFolderPath,
      generated,
      reused,
      failed,
      proxyMap,
    };
  }

  private transcodeSingle(ffmpegPath: string, args: string[]): Promise<void> {
    return new Promise((resolve, reject) => {
      const child = spawn(ffmpegPath, args, { windowsHide: true });
      this.activeChild = child;
      let stderr = '';
      child.stderr?.on('data', (d) => {
        stderr = (stderr + String(d)).slice(-2000);
      });
      child.once('error', (err) => {
        this.activeChild = null;
        reject(err);
      });
      child.once('exit', (code) => {
        this.activeChild = null;
        if (code === 0) resolve();
        else reject(new Error(stderr.trim() || `FFmpeg exited with code ${code}`));
      });
    });
  }
}
