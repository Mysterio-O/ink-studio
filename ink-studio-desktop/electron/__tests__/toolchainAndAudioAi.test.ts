import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { buildSrtFromSegments, trimVoiceoverSilence } from '../aiAudioRunner';
import { detectFfmpeg } from '../ffmpegBridge';
import { detectToolchain, inspectHostRigDir } from '../toolchainBridge';

const execFileAsync = promisify(execFile);
const tempDirs: string[] = [];

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((d) => fs.promises.rm(d, { recursive: true, force: true }).catch(() => {})),
  );
});

describe('toolchainBridge & aiAudioRunner', () => {
  it('inspectHostRigDir validates rig_config.json + mouths/ and enumerates PNG variants', async () => {
    expect((await inspectHostRigDir('')).available).toBe(false);
    expect((await inspectHostRigDir('Z:\\does-not-exist-12345')).available).toBe(false);

    const rig = await makeTempDir('ink-rig-test-');
    await fs.promises.writeFile(
      path.join(rig, 'rig_config.json'),
      JSON.stringify({ character: 'Nib', fps: 30 }),
    );
    // Missing mouths/ -> invalid
    expect((await inspectHostRigDir(rig)).available).toBe(false);

    await fs.promises.mkdir(path.join(rig, 'mouths'));
    await fs.promises.mkdir(path.join(rig, 'outfits'));
    await fs.promises.mkdir(path.join(rig, 'brows'));
    await fs.promises.mkdir(path.join(rig, 'backgrounds'));
    await fs.promises.writeFile(path.join(rig, 'outfits', 'studio.png'), 'stub');
    await fs.promises.writeFile(path.join(rig, 'outfits', 'hoodie.png'), 'stub');
    await fs.promises.writeFile(path.join(rig, 'brows', 'neutral.png'), 'stub');
    await fs.promises.writeFile(path.join(rig, 'backgrounds', 'desk.png'), 'stub');

    const status = await inspectHostRigDir(rig);
    expect(status.available).toBe(true);
    expect(status.character).toBe('Nib');
    expect(status.outfits).toEqual(['hoodie', 'studio']);
    expect(status.poses).toEqual(['neutral']);
    expect(status.backgrounds).toEqual(['desk']);
  });

  it('detectToolchain returns structured status for all 4 local dependencies', async () => {
    const tc = await detectToolchain({});
    expect(typeof tc.ffmpeg.available).toBe('boolean');
    expect(typeof tc.whisper.available).toBe('boolean');
    expect(typeof tc.rhubarb.available).toBe('boolean');
    expect(tc.hostRig.available).toBe(false);
  }, 20000);

  it('buildSrtFromSegments formats SRT timestamps cleanly and skips blank segments', () => {
    const srt = buildSrtFromSegments([
      { start: 0.25, end: 1.5, text: 'Hello world' },
      { start: 2.0, end: 2.5, text: '   ' },
      { start: 3661.045, end: 3662.2, text: 'Hour mark' },
    ]);
    expect(srt).toBe(
      [
        '1',
        '00:00:00,250 --> 00:00:01,500',
        'Hello world',
        '',
        '2',
        '01:01:01,045 --> 01:01:02,200',
        'Hour mark',
        '',
      ].join('\n'),
    );
  });

  it('trimVoiceoverSilence removes long silent padding into full_clean audio when FFmpeg is present', async () => {
    const ff = await detectFfmpeg({});
    if (!ff.available || !ff.path) return;

    const epDir = await makeTempDir('ink-trim-ep-');
    const rawWav = path.join(epDir, 'raw_voice.wav');
    // Generate 0.6s tone followed by 1.2s silence -> total 1.8s
    await execFileAsync(
      ff.path,
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=440:duration=0.6',
        '-f',
        'lavfi',
        '-i',
        'anullsrc=r=48000:cl=mono:d=1.2',
        '-filter_complex',
        '[0:a][1:a]concat=n=2:v=0:a=1[out]',
        '-map',
        '[out]',
        rawWav,
      ],
      { timeout: 15000, windowsHide: true },
    );

    const res = await trimVoiceoverSilence({
      ffmpegPath: ff.path,
      inputAudioPath: rawWav,
      episodeFolderPath: epDir,
      thresholdDb: -38,
      minSilenceSec: 0.4,
    });

    expect(fs.existsSync(res.outputPath)).toBe(true);
    expect(res.outputName).toMatch(/^full_clean\.(mp3|m4a)$/);
    expect(res.inputDurationSec).toBeGreaterThan(1.5);
    expect(res.outputDurationSec).toBeLessThan(1.2);
    expect(res.trimmedSec).toBeGreaterThan(0.5);
  });
});
