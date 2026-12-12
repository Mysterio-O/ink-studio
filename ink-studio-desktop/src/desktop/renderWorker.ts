import { useEffect } from 'react';
import { getDesktopApi, type RenderJobSpec } from './bridge';
import { registerMediaFiles, clearMedia } from '../engine/mediaElements';
import { clearSfxBuffers, autoLoadSfxFolder, loadSfxFromUrls, getSfxBuffersMap } from '../engine/sfxLibrary';
import { loadBgmFromUrl, loadVoiceoverFromUrl } from '../engine/voiceover';
import { runOfflineCfrMp4Render } from '../engine/export';
import type { ClipWithMedia } from '../engine/render';
import { parseStudioProject } from '../types/project';

/**
 * Headless background render worker mounted when Electron opens `?renderWorker=1`.
 * Runs queued 4-10+ GB CFR MP4 exports cleanly in isolation so the main editor
 * window remains snappy and free for other episodes.
 */
export function RenderWorkerHost() {
  useEffect(() => {
    const api = getDesktopApi();
    if (!api) return;

    let cancelledJobId: string | null = null;

    const unsubCancel = api.onWorkerCancel((jobId) => {
      cancelledJobId = jobId;
    });

    const unsubExec = api.onWorkerExecute(async ({ jobId, spec }: { jobId: string; spec: RenderJobSpec }) => {
      cancelledJobId = null;
      let voBuffer: AudioBuffer | null = null;
      let bgmBuffer: AudioBuffer | null = null;

      try {
        api.workerReportProgress(jobId, 0, 'Loading bundled & episode SFX…');
        if (/^(https?|file):$/i.test(window.location.protocol)) {
          await autoLoadSfxFolder('./sfx/').catch(() => {});
        }
        if (spec.sfxUrls.length > 0) {
          await loadSfxFromUrls(spec.sfxUrls).catch(() => {});
        }

        if (spec.voiceoverUrl) {
          api.workerReportProgress(jobId, 0, 'Decoding voiceover audio…');
          const voRes = await loadVoiceoverFromUrl(spec.voiceoverUrl);
          voBuffer = voRes.buffer;
        }
        if (spec.bgmUrl) {
          api.workerReportProgress(jobId, 0, 'Decoding BGM bed…');
          const bgmRes = await loadBgmFromUrl(spec.bgmUrl);
          bgmBuffer = bgmRes.buffer;
        }

        registerMediaFiles(
          spec.mediaItems.map((m) => ({
            name: m.name,
            url: m.url,
            proxyUrl: m.proxyUrl ?? null,
          })),
        );

        const parsedProject = parseStudioProject({
          studioVersion: '3.6.1',
          episodeId: spec.episodeId,
          episodeTitle: spec.title,
          aspectRatio: spec.settings.aspectRatio,
          totalDuration: spec.settings.totalDuration,
          captionOffsetSec: spec.settings.captionOffsetSec,
          trailingSilenceSec: 0.25,
          clips: spec.clips,
          sfxCues: spec.sfxCues,
          overlays: spec.settings.overlays,
          customThemes: spec.settings.customThemes ?? [],
        });

        const clipsWithMedia: ClipWithMedia[] = parsedProject.clips.map((c, idx) => ({
          ...c,
          index: idx,
          mediaType: 'placeholder',
          mediaEl: null,
        }));

        const res = await runOfflineCfrMp4Render({
          clips: clipsWithMedia,
          settings: spec.settings,
          dims: spec.dims,
          fps: spec.fps,
          stopTime: spec.stopTime,
          res: spec.res,
          videoFitMode: spec.videoFitMode,
          desktopOutputPath: spec.outputPath,
          hardwareAcceleration: spec.hardwareAcceleration,
          useOriginalsForExport: spec.useOriginalsForExport,
          audioMixInput: {
            stopTimeSec: spec.stopTime,
            voiceover: voBuffer,
            bgm: bgmBuffer,
            bgmVolume: spec.bgmVolume,
            autoDuckBgm: spec.autoDuckBgm,
            bgmDuckDb: spec.bgmDuckDb,
            sfxBuffers: getSfxBuffersMap(),
            sfxCues: spec.sfxCues,
            sfxEnabled: spec.sfxEnabled,
            sfxMasterGain: spec.sfxMasterGain,
            masterToLufs: spec.masterToLufs,
          },
          shouldAbort: () => cancelledJobId === jobId,
          onProgress: (pct, label) => {
            api.workerReportProgress(jobId, pct, label);
          },
        });

        voBuffer = null;
        bgmBuffer = null;
        api.workerReportDone(jobId, {
          outputPath: res.outputPath ?? spec.outputPath,
          totalBytes: res.totalBytes ?? 0,
          frameCount: res.frameCount,
          aborted: res.aborted,
        });
      } catch (err) {
        api.workerReportError(jobId, (err as Error).message || 'Background render failed');
      } finally {
        clearMedia();
        clearSfxBuffers();
      }
    });

    api.workerReady();

    return () => {
      unsubCancel();
      unsubExec();
    };
  }, []);

  return null;
}
