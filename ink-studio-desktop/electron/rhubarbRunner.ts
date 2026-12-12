import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  HostRigAssetBundle,
  HostRigConfig,
  RhubarbMouthCue,
} from './desktopTypes.ts';
import { buildMediaUrl } from './episodeScanner.ts';

const execFileAsync = promisify(execFile);

export async function runRhubarbLipSync(input: {
  rhubarbPath: string;
  ffmpegPath: string | null;
  audioPath: string;
  startSec?: number;
  endSec?: number;
  dialogText?: string;
}): Promise<RhubarbMouthCue[]> {
  const { rhubarbPath, ffmpegPath, audioPath } = input;
  const startSec = Math.max(0, input.startSec ?? 0);
  const endSec = input.endSec ?? 0;

  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'ink-rhubarb-'));
  try {
    let wavPath = audioPath;
    const needsSlice = endSec > startSec || !/\.wav$/i.test(audioPath);

    if (needsSlice) {
      if (!ffmpegPath) {
        throw new Error(
          'FFmpeg is required to slice/convert audio into 16kHz WAV for Rhubarb Lip Sync.',
        );
      }
      wavPath = path.join(tmpDir, 'slice.wav');
      const ffArgs = ['-y'];
      if (endSec > startSec) {
        ffArgs.push('-ss', startSec.toFixed(3), '-to', endSec.toFixed(3));
      }
      ffArgs.push('-i', audioPath, '-ac', '1', '-ar', '16000', wavPath);
      await execFileAsync(ffmpegPath, ffArgs, { timeout: 60000, windowsHide: true });
    }

    const outJson = path.join(tmpDir, 'mouth_cues.json');
    const args = ['-f', 'json', '-o', outJson];
    if (input.dialogText && input.dialogText.trim()) {
      const dialogFile = path.join(tmpDir, 'dialog.txt');
      await fs.promises.writeFile(dialogFile, input.dialogText.trim(), 'utf8');
      args.push('--dialogFile', dialogFile);
    }
    args.push(wavPath);

    await execFileAsync(rhubarbPath, args, { timeout: 120000, windowsHide: true });
    const parsed = JSON.parse(await fs.promises.readFile(outJson, 'utf8')) as {
      mouthCues?: RhubarbMouthCue[];
    };
    return parsed.mouthCues ?? [];
  } finally {
    await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

function collectPngMap(dirPath: string): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    const entries = fs
      .readdirSync(dirPath, { withFileTypes: true })
      .filter((d) => d.isFile() && /\.png$/i.test(d.name))
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of entries) {
      const stem = path.basename(ent.name, path.extname(ent.name));
      out[stem] = buildMediaUrl(path.join(dirPath, ent.name));
    }
  } catch {
    /* optional directory */
  }
  return out;
}

export async function loadHostRigAssets(rigDir: string): Promise<HostRigAssetBundle> {
  const resolved = path.resolve(rigDir);
  const cfgRaw = await fs.promises.readFile(path.join(resolved, 'rig_config.json'), 'utf8');
  const config = JSON.parse(cfgRaw) as HostRigConfig;

  const backgrounds = collectPngMap(path.join(resolved, 'backgrounds'));
  const outfits = collectPngMap(path.join(resolved, 'outfits'));
  const brows = collectPngMap(path.join(resolved, 'brows'));
  const mouths = collectPngMap(path.join(resolved, 'mouths'));

  const headMap = collectPngMap(path.join(resolved, 'head'));
  const headUrl = headMap.nib_head ?? Object.values(headMap)[0] ?? null;

  const eyeMap = collectPngMap(path.join(resolved, 'eyes'));
  const eyes = {
    open: eyeMap.open ?? null,
    half: eyeMap.half ?? eyeMap.open ?? null,
    closed: eyeMap.closed ?? eyeMap.half ?? eyeMap.open ?? null,
  };

  const splashMap = collectPngMap(path.join(resolved, 'splash_loop'));
  const splashLoopUrls = Object.keys(splashMap)
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .map((k) => splashMap[k]);

  return {
    rigDir: resolved,
    config,
    backgrounds,
    splashLoopUrls,
    outfits,
    headUrl,
    eyes,
    brows,
    mouths,
  };
}
