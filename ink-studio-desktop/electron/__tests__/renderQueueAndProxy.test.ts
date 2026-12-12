import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RenderJobSpec } from '../desktopTypes.ts';
import { selectBestH264Encoder } from '../ffmpegBridge.ts';
import {
  attachExistingProxies,
  buildProxyFilename,
  buildProxyFfmpegArgs,
  proxyDirForEpisode,
  writeProxyManifest,
} from '../proxyManager.ts';
import { RenderQueueManager } from '../renderQueue.ts';

const tmpDirs: string[] = [];

function makeTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ink-m2-test-'));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    fs.rmSync(tmpDirs.pop()!, { recursive: true, force: true });
  }
});

function makeDummySpec(name: string): RenderJobSpec {
  return {
    title: name,
    episodeId: 'IE-0025',
    episodeFolderPath: null,
    outputPath: `C:\\exports\\${name}.mp4`,
    filename: `${name}.mp4`,
    res: '1080',
    fps: 30,
    dims: { w: 1920, h: 1080 },
    stopTime: 60,
    videoFitMode: 'autofit',
    hardwareAcceleration: 'prefer-hardware',
    useOriginalsForExport: true,
    clips: [],
    settings: {} as RenderJobSpec['settings'],
    mediaItems: [],
    voiceoverUrl: null,
    bgmUrl: null,
    bgmVolume: 0.12,
    autoDuckBgm: true,
    bgmDuckDb: 9,
    sfxEnabled: true,
    sfxMasterGain: 1.4,
    sfxCues: [],
    sfxUrls: [],
    masterToLufs: -14,
  };
}

describe('RenderQueueManager', () => {
  it('executes queued jobs sequentially, tracks progress, and handles cancellation', async () => {
    const started: string[] = [];
    const cancelSpy = vi.fn();
    let lastSnapshotLength = 0;

    const queue = new RenderQueueManager({
      executeJob: async (jobId) => {
        started.push(jobId);
      },
      cancelActiveWorker: cancelSpy,
      onQueueChanged: (jobs) => {
        lastSnapshotLength = jobs.length;
      },
    });

    const j1 = queue.enqueue(makeDummySpec('ep1'));
    const j2 = queue.enqueue(makeDummySpec('ep2'));
    const j3 = queue.enqueue(makeDummySpec('ep3'));
    expect(lastSnapshotLength).toBe(3);

    // Wait a microtask for pump() to start job 1
    await Promise.resolve();
    expect(started).toEqual([j1.id]);

    // Cancel queued j3 immediately
    expect(queue.cancel(j3.id)).toBe(true);
    expect(queue.list().find((j) => j.id === j3.id)?.status).toBe('cancelled');

    // Progress + completion on j1 automatically pumps j2 (skipping cancelled j3)
    queue.reportProgress(j1.id, 55, 'Encoding frame 100');
    expect(queue.list().find((j) => j.id === j1.id)?.progress).toBe(55);

    queue.completeJob(j1.id, { outputPath: j1.outputPath, totalBytes: 123456, frameCount: 300 });
    await Promise.resolve();
    expect(started).toEqual([j1.id, j2.id]);

    // Cancelling running j2 calls cancelActiveWorker
    expect(queue.cancel(j2.id)).toBe(true);
    expect(cancelSpy).toHaveBeenCalledWith(j2.id);
    queue.completeJob(j2.id, { outputPath: j2.outputPath, totalBytes: 0, frameCount: 10, aborted: true });

    const finished = queue.clearFinished();
    expect(finished).toHaveLength(0);
  });
});

describe('FFmpeg encoder selection & proxy manifest', () => {
  it('prefers hardware encoders before software x264', () => {
    expect(selectBestH264Encoder(' V..... h264_nvenc \n V..... libx264')).toBe('h264_nvenc');
    expect(selectBestH264Encoder(' V..... libopenh264 \n V..... libx264')).toBe('libopenh264');
    expect(selectBestH264Encoder(' V..... libx264')).toBe('libx264');
    expect(selectBestH264Encoder('')).toBeNull();
  });

  it('builds keyframe-dense 720p proxy FFmpeg arguments', () => {
    const args = buildProxyFfmpegArgs('C:\\in.mp4', 'C:\\out.mp4', 'h264_nvenc');
    expect(args).toContain('h264_nvenc');
    expect(args).toContain('-g');
    expect(args).toContain('15');
    expect(args).toContain('+faststart');
  });

  it('attaches valid cached proxies from manifest and skips stale entries', async () => {
    const epDir = makeTmpDir();
    const proxyDir = proxyDirForEpisode(epDir);
    fs.mkdirSync(proxyDir, { recursive: true });
    const proxyFilename = buildProxyFilename('VID-001.mp4');
    fs.writeFileSync(path.join(proxyDir, proxyFilename), 'proxy');

    await writeProxyManifest(proxyDir, {
      version: 1,
      entries: {
        'VID-001.mp4': {
          sourceName: 'VID-001.mp4',
          sourceSize: 5000,
          sourceMtimeMs: 1000,
          proxyFilename,
        },
        'VID-002.mp4': {
          sourceName: 'VID-002.mp4',
          sourceSize: 1111, // mismatched size -> stale!
          sourceMtimeMs: 1000,
          proxyFilename: 'VID-002.proxy.mp4',
        },
      },
    });

    const out = await attachExistingProxies(epDir, [
      {
        name: 'VID-001.mp4',
        relativePath: 'VID-001.mp4',
        absolutePath: path.join(epDir, 'VID-001.mp4'),
        mediaUrl: 'ink-media://local?path=1',
        size: 5000,
        lastModified: 1000,
      },
      {
        name: 'VID-002.mp4',
        relativePath: 'VID-002.mp4',
        absolutePath: path.join(epDir, 'VID-002.mp4'),
        mediaUrl: 'ink-media://local?path=2',
        size: 9999,
        lastModified: 1000,
      },
    ]);

    expect(out[0].proxyUrl).toMatch(/^ink-media:\/\/local\?path=/);
    expect(out[1].proxyUrl).toBeUndefined();
  });
});
