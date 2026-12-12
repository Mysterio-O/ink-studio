import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { DesktopSettings, HostRigConfig, ToolchainStatus } from './desktopTypes.ts';
import { detectFfmpeg } from './ffmpegBridge.ts';

const execFileAsync = promisify(execFile);

async function probeRhubarb(configuredPath?: string): Promise<ToolchainStatus['rhubarb']> {
  const candidates = [
    ...(configuredPath?.trim() ? [configuredPath.trim()] : []),
    process.platform === 'win32' ? 'rhubarb.exe' : 'rhubarb',
  ];

  for (const bin of candidates) {
    if (bin !== 'rhubarb' && bin !== 'rhubarb.exe' && !fs.existsSync(bin)) continue;
    try {
      const { stdout } = await execFileAsync(bin, ['--version'], {
        timeout: 5000,
        windowsHide: true,
      });
      // Resolve full path via `where` on Windows if invoked by bare command name
      let resolvedPath = bin;
      if (!path.isAbsolute(bin) && process.platform === 'win32') {
        try {
          const w = await execFileAsync('where', [bin], { timeout: 3000, windowsHide: true });
          const first = w.stdout.split(/\r?\n/)[0]?.trim();
          if (first) resolvedPath = first;
        } catch {
          /* keep bare name */
        }
      }
      return {
        available: true,
        path: resolvedPath,
        version: stdout.split(/\r?\n/)[0]?.trim() || 'Rhubarb Lip Sync',
      };
    } catch {
      /* try next */
    }
  }

  return { available: false, path: null, version: null };
}

async function probeWhisper(configuredPath?: string): Promise<ToolchainStatus['whisper']> {
  const cfg = configuredPath?.trim();
  if (cfg && fs.existsSync(cfg)) {
    if (/\.py$/i.test(cfg)) {
      try {
        const py = process.platform === 'win32' ? 'python' : 'python3';
        await execFileAsync(py, ['-c', 'import faster_whisper'], {
          timeout: 6000,
          windowsHide: true,
        });
        return {
          available: true,
          mode: 'faster-whisper',
          path: cfg,
          detail: 'Configured Python script + faster-whisper',
        };
      } catch {
        /* fall through */
      }
    } else {
      return {
        available: true,
        mode: 'cli',
        path: cfg,
        detail: 'Configured Whisper CLI binary',
      };
    }
  }

  // Check whisper-cli / whisper on PATH
  for (const cmd of process.platform === 'win32'
    ? ['whisper-cli.exe', 'whisper.exe']
    : ['whisper-cli', 'whisper']) {
    try {
      const w = await execFileAsync(process.platform === 'win32' ? 'where' : 'which', [cmd], {
        timeout: 3000,
        windowsHide: true,
      });
      const hit = w.stdout.split(/\r?\n/)[0]?.trim();
      if (hit) {
        return {
          available: true,
          mode: 'cli',
          path: hit,
          detail: `Detected ${path.basename(hit)} on PATH`,
        };
      }
    } catch {
      /* ignore */
    }
  }

  // Check Python + faster_whisper module
  for (const pyCmd of process.platform === 'win32' ? ['python', 'py'] : ['python3', 'python']) {
    try {
      const { stdout } = await execFileAsync(
        pyCmd,
        ['-c', 'import sys, faster_whisper; print(sys.executable)'],
        { timeout: 12000, windowsHide: true },
      );
      const exe = stdout.split(/\r?\n/)[0]?.trim() || pyCmd;
      return {
        available: true,
        mode: 'faster-whisper',
        path: exe,
        detail: 'Python faster-whisper (local)',
      };
    } catch {
      /* try next */
    }
  }

  return { available: false, mode: 'missing', path: null, detail: null };
}

function listPngStems(dirPath: string): string[] {
  try {
    return fs
      .readdirSync(dirPath, { withFileTypes: true })
      .filter((d) => d.isFile() && /\.png$/i.test(d.name))
      .map((d) => path.basename(d.name, path.extname(d.name)))
      .sort();
  } catch {
    return [];
  }
}

export async function inspectHostRigDir(
  rigDir?: string | null,
): Promise<ToolchainStatus['hostRig']> {
  const cleaned = rigDir?.trim();
  if (!cleaned || !fs.existsSync(cleaned)) {
    return {
      available: false,
      dir: null,
      character: null,
      outfits: [],
      poses: [],
      backgrounds: [],
    };
  }
  const resolved = path.resolve(cleaned);
  const cfgPath = path.join(resolved, 'rig_config.json');
  const mouthsDir = path.join(resolved, 'mouths');
  if (!fs.existsSync(cfgPath) || !fs.existsSync(mouthsDir)) {
    return {
      available: false,
      dir: resolved,
      character: null,
      outfits: [],
      poses: [],
      backgrounds: [],
    };
  }
  try {
    const cfg = JSON.parse(await fs.promises.readFile(cfgPath, 'utf8')) as HostRigConfig;
    return {
      available: true,
      dir: resolved,
      character: cfg.character || path.basename(resolved),
      outfits: listPngStems(path.join(resolved, 'outfits')),
      poses: listPngStems(path.join(resolved, 'brows')),
      backgrounds: listPngStems(path.join(resolved, 'backgrounds')),
    };
  } catch {
    return {
      available: false,
      dir: resolved,
      character: null,
      outfits: [],
      poses: [],
      backgrounds: [],
    };
  }
}

export async function detectToolchain(
  settings: Partial<DesktopSettings>,
  resourcesPath?: string,
): Promise<ToolchainStatus> {
  const [ffmpeg, whisper, rhubarb, hostRig] = await Promise.all([
    detectFfmpeg({ configuredPath: settings.ffmpegPath, resourcesPath }),
    probeWhisper(settings.whisperCliPath),
    probeRhubarb(settings.rhubarbPath),
    inspectHostRigDir(settings.hostRigDir),
  ]);
  return { ffmpeg, whisper, rhubarb, hostRig };
}
