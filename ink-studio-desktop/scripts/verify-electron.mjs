import { _electron as electron } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ink-electron-e2e-'));
const epDir = path.join(tmpDir, 'IE-TEST-EP');
const outMp4 = path.join(tmpDir, 'exports', 'test_desktop_export.mp4');
const queuedMp4 = path.join(tmpDir, 'exports', 'queued_background_export.mp4');

try {
  fs.mkdirSync(path.join(epDir, 'merged'), { recursive: true });
  const sampleVidPath = path.join(epDir, 'merged', 'VID-001.mp4');
  const sampleVoicePath = path.join(epDir, 'voiceover.mp3');
  // Create a real 1-second 1920x1080 H.264 clip so FFmpeg 720p proxy generation & Byte-Range streaming are both tested on real media
  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=0x1e293b:s=1920x1080:d=1:r=30',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      sampleVidPath,
    ],
    { stdio: 'ignore' },
  );
  // Create a 2.0s voiceover fixture (0.8s tone + 1.2s silence) for M3 silence trim + Rhubarb checks
  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=340:duration=0.8',
      '-f',
      'lavfi',
      '-i',
      'anullsrc=r=44100:cl=mono:d=1.2',
      '-filter_complex',
      '[0:a][1:a]concat=n=2:v=0:a=1[out]',
      '-map',
      '[out]',
      '-c:a',
      'libmp3lame',
      '-q:a',
      '2',
      sampleVoicePath,
    ],
    { stdio: 'ignore' },
  );

  const projectPayload = {
    studioVersion: '3.6.1',
    episodeId: 'IE-TEST',
    episodeTitle: 'Desktop E2E Verification',
    aspectRatio: '16:9',
    totalDuration: 1,
    clips: [
      {
        index: 0,
        id: 'VID-001',
        isHybridVid: true,
        archetype: 'SCENE',
        text: 'Desktop smoke test scene',
        motion: 'zoom-in',
        transition: 'cut',
        label: 'INTRO',
        start: 0,
        end: 1,
        mediaName: 'VID-001.mp4',
      },
    ],
    sfxCues: [],
    overlays: [],
  };
  fs.writeFileSync(
    path.join(epDir, 'IE-TEST_studio_project_synced.json'),
    JSON.stringify(projectPayload),
  );

  const electronApp = await electron.launch({
    args: [path.join(rootDir, 'dist-electron/main.cjs')],
    cwd: rootDir,
    env: {
      ...process.env,
      NODE_ENV: 'production',
    },
  });

  const page = await electronApp.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  await page.waitForSelector('button:has-text("Open Episode")', { timeout: 15000 });
  await page.waitForTimeout(600);

  const uiCheck = await page.evaluate(() => ({
    title: document.title,
    hasDesktopApi: Boolean(window.desktopApi),
    hasOpenEpisode: Boolean(
      Array.from(document.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Open Episode'),
      ),
    ),
    hasQueueBtn: Boolean(
      Array.from(document.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Queue'),
      ),
    ),
    hasAiHostBtn: Boolean(
      Array.from(document.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('AI & Host'),
      ),
    ),
    hasZoomPills: Array.from(document.querySelectorAll('.zoom-pill')).map((b) =>
      b.textContent?.trim(),
    ),
  }));
  console.log('UI Check:', uiCheck);
  if (
    !uiCheck.hasDesktopApi ||
    !uiCheck.hasOpenEpisode ||
    !uiCheck.hasQueueBtn ||
    !uiCheck.hasAiHostBtn
  ) {
    throw new Error('Desktop bridge or Milestone 2/3 UI controls missing');
  }

  // 1. Test Episode scan + Range 206 + Direct streaming IPC + FFmpeg proxy generation + cache reuse
  const proxyAndProtocol = await page.evaluate(
    async ({ epDir, outMp4 }) => {
      const api = window.desktopApi;
      const scan = await api.openEpisodeFolder(epDir);
      const mediaUrl = scan.mediaFiles[0]?.mediaUrl;
      if (!mediaUrl) throw new Error('Expected discovered VID-001.mp4');

      const rangeResp = await fetch(mediaUrl, { headers: { Range: 'bytes=0-15' } });
      const rangeBuf = new Uint8Array(await rangeResp.arrayBuffer());

      const ffmpegInfo = await api.detectFfmpeg();
      if (!ffmpegInfo.available) throw new Error('Expected FFmpeg to be detected on PATH');

      const proxyRes1 = await api.generateProxies(epDir);
      const proxyRes2 = await api.generateProxies(epDir);

      const sessionId = await api.exportStart({
        outputPath: outMp4,
        width: 1280,
        height: 720,
        fps: 30,
        audio: null,
      });
      await api.exportWriteBatch(sessionId, [
        {
          kind: 'video',
          bytes: new Uint8Array([0, 0, 0, 2, 0x65, 0xaa]),
          isKey: true,
          description: new Uint8Array([0x01, 0x64, 0x00, 0x28, 0xff, 0xe0, 0x00]),
        },
      ]);
      const fin = await api.exportFinalize(sessionId);

      return {
        rangeStatus: rangeResp.status,
        rangeLen: rangeBuf.byteLength,
        ffmpegEncoder: ffmpegInfo.preferredH264Encoder,
        proxyGen1: proxyRes1.generated,
        proxyReused2: proxyRes2.reused,
        proxyPath: proxyRes1.proxyMap['VID-001.mp4']?.proxyPath ?? null,
        exportBytes: fin.totalBytes,
      };
    },
    { epDir, outMp4 },
  );

  console.log('Proxy & Protocol Check:', proxyAndProtocol);
  if (
    proxyAndProtocol.rangeStatus !== 206 ||
    proxyAndProtocol.rangeLen !== 16 ||
    proxyAndProtocol.proxyGen1 !== 1 ||
    proxyAndProtocol.proxyReused2 !== 1 ||
    !proxyAndProtocol.proxyPath
  ) {
    throw new Error(`Proxy/protocol verification failed: ${JSON.stringify(proxyAndProtocol)}`);
  }

  const proxyProbe = JSON.parse(
    execFileSync(
      'ffprobe',
      ['-v', 'error', '-show_streams', '-of', 'json', proxyAndProtocol.proxyPath],
      { encoding: 'utf8' },
    ),
  );
  const proxyStream = proxyProbe.streams?.[0];
  console.log('Proxy ffprobe:', {
    width: proxyStream?.width,
    height: proxyStream?.height,
    codec: proxyStream?.codec_name,
  });
  if (proxyStream?.width !== 1280 || proxyStream?.height !== 720) {
    throw new Error('Expected 720p proxy dimensions');
  }

  // 2. Test full Background Render Queue (hidden ?renderWorker=1 window running real WebCodecs CFR render)
  const queueResult = await page.evaluate(
    async ({ epDir, queuedMp4, projectPayload }) => {
      const api = window.desktopApi;
      const scan = await api.openEpisodeFolder(epDir);
      const item = scan.mediaFiles[0];

      return await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Background queue timed out')), 30000);
        let unsub = () => {};
        unsub = api.onQueueUpdated((jobs) => {
          const hit = jobs.find((j) => j.outputPath === queuedMp4);
          if (!hit) return;
          if (hit.status === 'completed') {
            clearTimeout(timeout);
            unsub();
            resolve(hit);
          } else if (hit.status === 'failed' || hit.status === 'cancelled') {
            clearTimeout(timeout);
            unsub();
            reject(new Error(`Queue job ${hit.status}: ${hit.error || hit.label}`));
          }
        });

        void api.queueEnqueue({
          title: 'Background E2E Job',
          episodeId: 'IE-TEST',
          episodeFolderPath: epDir,
          outputPath: queuedMp4,
          filename: 'queued_background_export.mp4',
          res: '720',
          fps: 30,
          dims: { w: 1280, h: 720 },
          stopTime: 1,
          videoFitMode: 'autofit',
          hardwareAcceleration: 'prefer-hardware',
          useOriginalsForExport: true,
          clips: projectPayload.clips,
          settings: {
            zoomIntensity: 0.09,
            transDuration: 0.28,
            cameraFloat: true,
            vignette: true,
            captionsEnabled: false,
            captionStyle: 'ink-karaoke',
            capWordsPerChunk: 6,
            capWordGapPx: 20,
            capFontSize: 44,
            capYPos: 0.88,
            capHighlightColor: '#FACC15',
            capFontFamily: 'Inter',
            aspectRatio: '16:9',
            totalDuration: 1,
            captionOffsetSec: 0,
            showPlaceholderBadges: false,
            overlaysEnabled: false,
            overlays: [],
            customThemes: [],
          },
          mediaItems: [
            {
              name: item.name,
              url: item.mediaUrl,
              proxyUrl: item.proxyUrl ?? null,
            },
          ],
          voiceoverUrl: null,
          bgmUrl: null,
          bgmVolume: 0.12,
          autoDuckBgm: true,
          bgmDuckDb: 9,
          sfxEnabled: false,
          sfxMasterGain: 1.4,
          sfxCues: [],
          sfxUrls: [],
          masterToLufs: -14,
        });
      });
    },
    { epDir, queuedMp4, projectPayload },
  );

  console.log('Background Queue Job Completed:', {
    status: queueResult.status,
    frameCount: queueResult.frameCount,
    totalBytes: queueResult.totalBytes,
  });

  const qProbe = JSON.parse(
    execFileSync(
      'ffprobe',
      ['-v', 'error', '-show_streams', '-of', 'json', queuedMp4],
      { encoding: 'utf8' },
    ),
  );
  const qv = qProbe.streams?.find((s) => s.codec_type === 'video');
  console.log('Background Queue Output ffprobe:', {
    videoCodec: qv?.codec_name,
    width: qv?.width,
    height: qv?.height,
    rFrameRate: qv?.r_frame_rate,
  });
  if (qv?.codec_name !== 'h264' || qv?.width !== 1280 || qv?.height !== 720) {
    throw new Error('Background render output ffprobe mismatch');
  }

  // 3. Milestone 3 checks: Toolchain detection, Silence Trim, Rhubarb Lip Sync, Host Rig bundle & AI Modal
  const optionalRigDir = 'E:\\youtube\\host_rig\\nib';
  const hasLocalHostRig = fs.existsSync(path.join(optionalRigDir, 'rig_config.json'));
  const m3Result = await page.evaluate(
    async ({ epDir, sampleVoicePath, optionalRigDir, hasLocalHostRig }) => {
      const api = window.desktopApi;
      const tc = await api.detectToolchain();
      if (!tc.ffmpeg.available) throw new Error('Expected FFmpeg available in detectToolchain()');

      const rawUrl = await api.getMediaUrlForPath(sampleVoicePath);
      const trimmed = await api.trimSilence({
        episodeFolderPath: epDir,
        audioUrl: rawUrl,
        thresholdDb: -38,
        minSilenceSec: 0.4,
      });

      let mouthCueCount = null;
      if (tc.rhubarb.available) {
        const cues = await api.runRhubarb({
          audioUrl: trimmed.outputUrl,
          startSec: 0,
          endSec: 0.8,
          dialogText: 'Hello world',
        });
        mouthCueCount = cues.length;
      }

      let rigMouthCount = null;
      if (hasLocalHostRig) {
        const rig = await api.loadHostRigAssets(optionalRigDir);
        rigMouthCount = Object.keys(rig.mouths).length;
      }

      return {
        ffmpegOk: tc.ffmpeg.available,
        whisperMode: tc.whisper.mode,
        rhubarbOk: tc.rhubarb.available,
        trimmedName: trimmed.outputName,
        trimmedSec: trimmed.trimmedSec,
        mouthCueCount,
        rigMouthCount,
      };
    },
    { epDir, sampleVoicePath, optionalRigDir, hasLocalHostRig },
  );
  console.log('Milestone 3 Checks:', m3Result);
  if (!/^full_clean\.(mp3|m4a)$/.test(m3Result.trimmedName) || m3Result.trimmedSec <= 0.4) {
    throw new Error(`Silence trim verification failed: ${JSON.stringify(m3Result)}`);
  }
  if (m3Result.rhubarbOk && (!m3Result.mouthCueCount || m3Result.mouthCueCount < 1)) {
    throw new Error('Rhubarb returned 0 mouth cues');
  }
  if (hasLocalHostRig && (!m3Result.rigMouthCount || m3Result.rigMouthCount < 5)) {
    throw new Error('Host rig asset bundle missing mouth sprites');
  }

  // Verify 🤖 AI & Host modal opens and renders live toolchain badges
  await page.click('button:has-text("AI & Host")');
  await page.waitForSelector('h2:has-text("Local AI Audio & 2D Host Rig Tools")', { timeout: 5000 });
  await page.waitForSelector('.toolchain-badges', { timeout: 10000 });

  await electronApp.close();
  console.log('ALL MILESTONE 1-3 ELECTRON E2E CHECKS PASSED');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
