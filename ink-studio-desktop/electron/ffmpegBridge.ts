import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { FfmpegInfo } from './desktopTypes.ts';

const execFileAsync = promisify(execFile);

const ENCODER_PREFERENCE = [
  'h264_nvenc',
  'h264_qsv',
  'h264_amf',
  'h264_mf',
  'libopenh264',
  'libx264',
] as const;

const encoderProbeCache = new Map<string, string | null>();

export function listListedH264Encoders(encodersStdout: string): string[] {
  const found: string[] = [];
  for (const enc of ENCODER_PREFERENCE) {
    if (encodersStdout.includes(enc)) found.push(enc);
  }
  return found;
}

export function selectBestH264Encoder(encodersStdout: string): string | null {
  return listListedH264Encoders(encodersStdout)[0] ?? null;
}

async function canRunEncoder(binPath: string, encoder: string): Promise<boolean> {
  try {
    await execFileAsync(
      binPath,
      [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=black:s=256x256:d=0.05',
        '-c:v',
        encoder,
        '-pix_fmt',
        'yuv420p',
        '-f',
        'null',
        '-',
      ],
      { timeout: 5000, windowsHide: true },
    );
    return true;
  } catch {
    return false;
  }
}

async function probeExecutable(
  binPath: string,
  source: FfmpegInfo['source'],
): Promise<FfmpegInfo | null> {
  try {
    const { stdout } = await execFileAsync(binPath, ['-version'], {
      timeout: 5000,
      windowsHide: true,
    });
    const firstLine = stdout.split(/\r?\n/)[0]?.trim() || 'ffmpeg';
    let preferredH264Encoder: string | null = null;
    if (encoderProbeCache.has(binPath)) {
      preferredH264Encoder = encoderProbeCache.get(binPath) ?? null;
    } else {
      try {
        const encOut = await execFileAsync(binPath, ['-hide_banner', '-encoders'], {
          timeout: 5000,
          windowsHide: true,
        });
        const candidates = listListedH264Encoders(encOut.stdout);
        for (const enc of candidates) {
          if (await canRunEncoder(binPath, enc)) {
            preferredH264Encoder = enc;
            break;
          }
        }
      } catch {
        preferredH264Encoder = null;
      }
      encoderProbeCache.set(binPath, preferredH264Encoder);
    }
    return {
      available: true,
      path: binPath,
      source,
      version: firstLine,
      preferredH264Encoder,
    };
  } catch {
    return null;
  }
}

/**
 * Resolve local FFmpeg in priority order without hardcoding GPL binaries:
 * 1) User-configured `settings.ffmpegPath`
 * 2) Optional bundled LGPL binary under `<resourcesPath>/bin/ffmpeg.exe`
 * 3) `ffmpeg` on system PATH
 */
export async function detectFfmpeg(opts: {
  configuredPath?: string;
  resourcesPath?: string;
} = {}): Promise<FfmpegInfo> {
  const configured = opts.configuredPath?.trim();
  if (configured && fs.existsSync(configured)) {
    const hit = await probeExecutable(configured, 'settings');
    if (hit) return hit;
  }

  if (opts.resourcesPath) {
    const exeName = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
    const bundled = path.join(opts.resourcesPath, 'bin', exeName);
    if (fs.existsSync(bundled)) {
      const hit = await probeExecutable(bundled, 'bundled');
      if (hit) return hit;
    }
  }

  const onPath = await probeExecutable(process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg', 'path');
  if (onPath) return onPath;

  return {
    available: false,
    path: null,
    source: 'missing',
    version: null,
    preferredH264Encoder: null,
  };
}
