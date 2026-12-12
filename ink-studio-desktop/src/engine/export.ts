/**
 * Offline CFR MP4 export — WebCodecs H.264 + AAC + FaststartMp4Muxer + SRT exporters.
 * Ported 1:1 from HTML v3.6.1 `runOfflineCfrMp4Render` / `renderMixedAudioBufferOffline`,
 * including opaque 2d canvas context, image pre-decoding, frame-exact video seeking
 * (for both active and outgoing transition clips), SFX stem lookup, and AAC sample-rate probing.
 */

import { FaststartMp4Muxer } from './muxer';
import { getDesktopApi, type ExportChunkPacket } from '../desktop/bridge';
import {
  computeBgmDuckingCurve,
  masterAudioBufferInPlace,
} from './audioMastering';
import type { Clip, SfxCue } from '../types/project';
import type { ClipWithMedia, RenderSettings } from './render';
import { renderStudioFrame } from './render';
import { findClipIndexAtTime } from '../lib/timeline';
import { resolveTransDur, transitionNeedsPrev } from './transitions';
import { getSfxBuffersMap, resolveSfxBuffer } from './sfxLibrary';
import {
  computeVideoTargetParams,
  ensureClipMediaReady,
  getMediaProxyPreference,
  hydrateMediaEntry,
  pauseAllRegisteredVideos,
  predecodeAllRegisteredImages,
  seekVideoToExactTime,
  setMediaExporting,
  setMediaProxyPreference,
  type VideoFitMode,
} from './mediaElements';

export interface AvcConfig {
  codec: string;
  width: number;
  height: number;
  bitrate: number;
  framerate: number;
  avc: { format: 'avc' };
  hardwareAcceleration?: 'no-preference' | 'prefer-hardware' | 'prefer-software';
}

export function avcCodecCandidates(fps: number): string[] {
  return fps >= 60
    ? ['avc1.64002a', 'avc1.4d002a', 'avc1.42002a', 'avc1.640028']
    : ['avc1.640028', 'avc1.64002a', 'avc1.4d0028', 'avc1.420028', 'avc1.42E01F'];
}

export function buildAvcConfig(
  width: number,
  height: number,
  fps: number,
  bitrate: number,
  codec: string,
  hardwareAcceleration: 'no-preference' | 'prefer-hardware' | 'prefer-software' = 'prefer-hardware',
): AvcConfig {
  return {
    codec,
    width,
    height,
    bitrate,
    framerate: fps,
    avc: { format: 'avc' },
    hardwareAcceleration,
  };
}

export function exportBitrate(res: '720' | '1080', fps: number): number {
  return res === '1080' ? (fps >= 60 ? 16_000_000 : 12_000_000) : fps >= 60 ? 8_500_000 : 6_000_000;
}

/**
 * Probe WebCodecs for the first supported H.264 config.
 * Accepts an injectable `isConfigSupported` for tests.
 */
export async function selectSupportedAvcConfig(
  width: number,
  height: number,
  fps: number,
  bitrate: number,
  isConfigSupported?: (cfg: AvcConfig) => Promise<{ supported: boolean; config?: AvcConfig }>,
  hardwareAcceleration: 'no-preference' | 'prefer-hardware' | 'prefer-software' = 'prefer-hardware',
): Promise<AvcConfig | null> {
  const probe =
    isConfigSupported ??
    (async (cfg: AvcConfig) => {
      const VE = (globalThis as { VideoEncoder?: { isConfigSupported?: unknown } }).VideoEncoder;
      if (!VE || typeof VE.isConfigSupported !== 'function') {
        return { supported: false };
      }
      return (VE.isConfigSupported as (c: AvcConfig) => Promise<{ supported: boolean; config?: AvcConfig }>)(
        cfg,
      );
    });

  for (const codec of avcCodecCandidates(fps)) {
    const cfg = buildAvcConfig(width, height, fps, bitrate, codec, hardwareAcceleration);
    try {
      const support = await probe(cfg);
      if (support && support.supported) return support.config || cfg;
    } catch {
      // try next candidate
    }
  }
  return null;
}

export function sfxDbToLinear(volumeDb: number, masterGain: number): number {
  const db = Number.isFinite(Number(volumeDb)) ? Number(volumeDb) : -18;
  return Math.min(2.0, Math.pow(10, db / 20) * masterGain);
}

export interface MixAudioInput {
  voiceover?: AudioBuffer | null;
  bgm?: AudioBuffer | null;
  sfxBuffers?: ReadonlyMap<string, AudioBuffer>;
  sfxCues?: SfxCue[];
  bgmVolume?: number;
  sfxMasterGain?: number;
  sfxEnabled?: boolean;
  stopTimeSec: number;
  sampleRate?: number;
  /** Duck BGM automatically whenever voiceover speaks. */
  autoDuckBgm?: boolean;
  /** Duck attenuation in dB (e.g. 9 means -9 dB during speech). */
  bgmDuckDb?: number;
  /** Target integrated LUFS for broadcast mastering (e.g. -14). Null/undefined skips mastering. */
  masterToLufs?: number | null;
  peakCeilingDbfs?: number;
}

/**
 * Offline mix of voiceover + looping BGM + SFX cues via OfflineAudioContext.
 * Defaults `sfxBuffers` to the global SFX registry when omitted.
 * Returns null when there is nothing to mix.
 */
export async function renderMixedAudioBufferOffline(
  input: MixAudioInput,
  OfflineCtor?: typeof OfflineAudioContext,
): Promise<AudioBuffer | null> {
  const sampleRate = input.sampleRate ?? 48000;
  const voBuf = input.voiceover ?? null;
  const bgmBuf = input.bgm ?? null;
  const sfxEnabled = input.sfxEnabled !== false;
  const sfxMap = input.sfxBuffers !== undefined ? input.sfxBuffers : getSfxBuffersMap();

  const activeSfxCues =
    sfxEnabled && Array.isArray(input.sfxCues)
      ? input.sfxCues.filter((c) => c.enabled !== false && Boolean(resolveSfxBuffer(c.file, sfxMap)))
      : [];

  if (!voBuf && !bgmBuf && activeSfxCues.length === 0) return null;

  const totalSamples = Math.max(1024, Math.ceil(input.stopTimeSec * sampleRate));
  const Ctor =
    OfflineCtor ??
    ((globalThis as { OfflineAudioContext?: typeof OfflineAudioContext; webkitOfflineAudioContext?: typeof OfflineAudioContext })
      .OfflineAudioContext ??
      (globalThis as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext);
  if (!Ctor) throw new Error('OfflineAudioContext is not available');

  const offlineCtx = new Ctor(2, totalSamples, sampleRate);

  if (voBuf) {
    const voNode = offlineCtx.createBufferSource();
    voNode.buffer = voBuf;
    const voGain = offlineCtx.createGain();
    voGain.gain.value = 1.0;
    voNode.connect(voGain);
    voGain.connect(offlineCtx.destination);
    voNode.start(0);
  }

  const bgmVolume = input.bgmVolume ?? 0.12;
  if (bgmBuf && bgmVolume > 0.001) {
    const bgmNode = offlineCtx.createBufferSource();
    bgmNode.buffer = bgmBuf;
    bgmNode.loop = true;
    const bgmGain = offlineCtx.createGain();
    if (
      input.autoDuckBgm &&
      voBuf &&
      typeof bgmGain.gain.setValueCurveAtTime === 'function' &&
      input.stopTimeSec > 0.05
    ) {
      const curve = computeBgmDuckingCurve(
        voBuf,
        bgmVolume,
        input.bgmDuckDb ?? 9,
        input.stopTimeSec,
      );
      bgmGain.gain.setValueCurveAtTime(curve, 0, Math.max(0.04, input.stopTimeSec));
    } else {
      bgmGain.gain.value = bgmVolume;
    }
    bgmNode.connect(bgmGain);
    bgmGain.connect(offlineCtx.destination);
    bgmNode.start(0);
  }

  const sfxMasterGain = input.sfxMasterGain ?? 1.4;
  if (activeSfxCues.length > 0 && sfxMasterGain > 0.001) {
    for (const cue of activeSfxCues) {
      const buf = resolveSfxBuffer(cue.file, sfxMap);
      if (!buf) continue;
      const effTime = Math.max(0, (Number(cue.time) || 0) + (Number(cue.offsetSec) || 0));
      if (effTime >= input.stopTimeSec) continue;
      const linGain = sfxDbToLinear(cue.volumeDb, sfxMasterGain);
      if (linGain <= 0.0005) continue;
      const sfxNode = offlineCtx.createBufferSource();
      sfxNode.buffer = buf;
      const sfxGain = offlineCtx.createGain();
      sfxGain.gain.value = linGain;
      sfxNode.connect(sfxGain);
      sfxGain.connect(offlineCtx.destination);
      sfxNode.start(effTime);
    }
  }

  const rendered = await offlineCtx.startRendering();
  if (
    rendered &&
    typeof input.masterToLufs === 'number' &&
    Number.isFinite(input.masterToLufs)
  ) {
    masterAudioBufferInPlace(rendered, {
      targetLufs: input.masterToLufs,
      peakCeilingDbfs: input.peakCeilingDbfs ?? -1.5,
    });
  }
  return rendered;
}

export interface CfrRenderInput {
  clips: ClipWithMedia[];
  settings: RenderSettings;
  dims: { w: number; h: number };
  fps: number;
  stopTime: number;
  res: '720' | '1080';
  videoFitMode?: VideoFitMode;
  /** Mixed audio buffer, if already rendered. */
  mixedAudio?: AudioBuffer | null;
  /** Optional offline mix input rendered on-demand and released right after AAC encode. */
  audioMixInput?: MixAudioInput | null;
  /** When provided in Electron desktop mode, streams encoded MP4 chunks directly to this disk path. */
  desktopOutputPath?: string | null;
  hardwareAcceleration?: 'no-preference' | 'prefer-hardware' | 'prefer-software';
  /** When true (default), swaps any 720p preview proxies back to crisp original files for export. */
  useOriginalsForExport?: boolean;
  onProgress?: (pct: number, label: string) => void;
  shouldAbort?: () => boolean;
}

export interface CfrRenderResult {
  blob: Blob | null;
  outputPath?: string | null;
  totalBytes?: number;
  frameCount: number;
  aborted: boolean;
  filename: string;
}

export function exportFilename(
  aspectRatio: '16:9' | '9:16',
  res: '720' | '1080',
  fps: number,
): string {
  const ratioTag = aspectRatio === '9:16' ? '9x16_shorts' : '16x9';
  return `ink_explainer_${ratioTag}_${res}p_${fps}fps_cfr.mp4`;
}

/**
 * Deterministic offline CFR encode. Requires WebCodecs (VideoEncoder/VideoFrame).
 * Matches HTML v3.6.1 quality: pre-decodes images, frame-seeks videos cleanly,
 * renders onto an opaque 2D canvas, and encodes H.264 High Profile + 192kbps AAC.
 */
export async function runOfflineCfrMp4Render(
  input: CfrRenderInput,
  deps: {
    VideoEncoderCtor?: typeof VideoEncoder;
    createVideoFrame?: (source: CanvasImageSource, init: VideoFrameInit) => VideoFrame;
    keyframeInterval?: number;
  } = {},
): Promise<CfrRenderResult> {
  const { dims, fps, stopTime, res, clips, settings } = input;
  const videoFitMode = input.videoFitMode ?? 'autofit';
  const bitrate = exportBitrate(res, fps);
  const filename = exportFilename(settings.aspectRatio, res, fps);
  const keyframeInterval = deps.keyframeInterval ?? Math.round(fps * 2);
  const hwAccel = input.hardwareAcceleration ?? 'prefer-hardware';

  const videoConfig = await selectSupportedAvcConfig(
    dims.w,
    dims.h,
    fps,
    bitrate,
    undefined,
    hwAccel,
  );
  const EncoderCtor =
    deps.VideoEncoderCtor ??
    ((globalThis as { VideoEncoder?: typeof VideoEncoder }).VideoEncoder as typeof VideoEncoder | undefined);

  if (!videoConfig || !EncoderCtor) {
    return { blob: null, frameCount: 0, aborted: false, filename };
  }

  const desktopApi = input.desktopOutputPath ? getDesktopApi() : null;
  let desktopSessionId: string | null = null;
  let desktopFinalized = false;
  const prevProxyPref = getMediaProxyPreference();
  const forceOriginals = input.useOriginalsForExport !== false;

  // Pre-decode loaded images once & pause live videos so frame stepping is 100% deterministic.
  // Suppress preview media-ready listeners during export so paused PreviewCanvas never seeks
  // the active video clip back to the parked playhead while export steps frame-by-frame.
  setMediaExporting(true);
  if (forceOriginals && prevProxyPref) {
    setMediaProxyPreference(false);
  }
  try {
    pauseAllRegisteredVideos();
    await predecodeAllRegisteredImages();

    let mixedAudio: AudioBuffer | null =
      input.mixedAudio ??
      (input.audioMixInput ? await renderMixedAudioBufferOffline(input.audioMixInput) : null);

    // Probe AAC AudioEncoder support matching mixedAudio sample rate
    let audioConfig: AudioEncoderConfig | null = null;
    const AudioEncoderCtor = (globalThis as { AudioEncoder?: typeof AudioEncoder }).AudioEncoder;
    if (mixedAudio && AudioEncoderCtor && typeof AudioData !== 'undefined') {
      const targetSr = mixedAudio.sampleRate || 48000;
      const candidateCfg: AudioEncoderConfig = {
        codec: 'mp4a.40.2',
        sampleRate: targetSr,
        numberOfChannels: 2,
        bitrate: 192000,
      };
      try {
        if (typeof AudioEncoderCtor.isConfigSupported === 'function') {
          const sup = await AudioEncoderCtor.isConfigSupported(candidateCfg);
          if (sup && sup.supported) {
            audioConfig = sup.config || candidateCfg;
          }
        } else {
          audioConfig = candidateCfg;
        }
      } catch {
        audioConfig = null;
      }
    }

    const audioMeta =
      mixedAudio && audioConfig
        ? {
            sampleRate: audioConfig.sampleRate,
            numberOfChannels: audioConfig.numberOfChannels,
            bitrate: audioConfig.bitrate ?? 192000,
          }
        : null;

    let muxer: FaststartMp4Muxer | null = null;
    let pendingPackets: ExportChunkPacket[] = [];
    let pendingBytes = 0;
    const IPC_BATCH_BYTES = 2 * 1024 * 1024;
    let encodedVideoCount = 0;

    if (desktopApi && input.desktopOutputPath) {
      desktopSessionId = await desktopApi.exportStart({
        outputPath: input.desktopOutputPath,
        width: dims.w,
        height: dims.h,
        fps,
        audio: audioMeta,
      });
    } else {
      muxer = new FaststartMp4Muxer({
        width: dims.w,
        height: dims.h,
        fps,
        audio: audioMeta,
      });
    }

    const flushDesktopPackets = async (force = false) => {
      if (!desktopApi || !desktopSessionId) return;
      if (pendingPackets.length === 0) return;
      if (!force && pendingBytes < IPC_BATCH_BYTES) return;
      const batch = pendingPackets;
      pendingPackets = [];
      pendingBytes = 0;
      await desktopApi.exportWriteBatch(desktopSessionId, batch);
    };

    // Encode audio track first (fast, ~0.3-1.0s), then drop AudioBuffer immediately to reclaim RAM
    if (mixedAudio && audioConfig && AudioEncoderCtor) {
      let audioError: Error | null = null;
      const audioEncoder = new AudioEncoderCtor({
        output: (chunk: EncodedAudioChunk, meta?: EncodedAudioChunkMetadata) => {
          const bytes = new Uint8Array(chunk.byteLength);
          chunk.copyTo(bytes);
          const desc = meta?.decoderConfig?.description
            ? new Uint8Array(meta.decoderConfig.description as ArrayBufferLike)
            : null;
          if (desktopSessionId) {
            pendingPackets.push({ kind: 'audio', bytes, description: desc });
            pendingBytes += bytes.byteLength;
          } else {
            muxer?.addAudioChunk(bytes, desc);
          }
        },
        error: (err: unknown) => {
          audioError = err as Error;
        },
      });
      audioEncoder.configure(audioConfig);

      const sr = mixedAudio.sampleRate;
      const ch0 = mixedAudio.getChannelData(0);
      const ch1 = mixedAudio.numberOfChannels > 1 ? mixedAudio.getChannelData(1) : ch0;
      const totalSamples = mixedAudio.length;
      const chunkFrames = 4096;
      for (let offset = 0; offset < totalSamples; offset += chunkFrames) {
        if (audioError) break;
        const frames = Math.min(chunkFrames, totalSamples - offset);
        const data = new AudioData({
          format: 'f32-planar',
          sampleRate: sr,
          numberOfFrames: frames,
          numberOfChannels: 2,
          timestamp: Math.round((offset / sr) * 1_000_000),
          data: concatPlanar(ch0, ch1, offset, frames) as unknown as BufferSource,
        });
        audioEncoder.encode(data);
        data.close();
        if (pendingBytes >= IPC_BATCH_BYTES) {
          await flushDesktopPackets(true);
        }
      }
      await audioEncoder.flush();
      audioEncoder.close();
      await flushDesktopPackets(true);
      if (audioError) throw audioError;
    }
    mixedAudio = null;

    // Dedicated opaque canvas so live preview & UI never flicker and RGB->YUV has no alpha bleed
    const renderCanvas =
      typeof document !== 'undefined' && typeof document.createElement === 'function'
        ? Object.assign(document.createElement('canvas'), { width: dims.w, height: dims.h })
        : new OffscreenCanvas(dims.w, dims.h);
    const rctx =
      (renderCanvas.getContext('2d', { alpha: false }) as CanvasRenderingContext2D | null) ??
      (renderCanvas.getContext('2d') as CanvasRenderingContext2D | null);
    if (!rctx) throw new Error('2d context unavailable for export');

    let videoError: Error | null = null;
    const videoEncoder = new EncoderCtor({
      output: (chunk: EncodedVideoChunk, meta?: EncodedVideoChunkMetadata) => {
        const bytes = new Uint8Array(chunk.byteLength);
        chunk.copyTo(bytes);
        const desc = meta?.decoderConfig?.description
          ? new Uint8Array(meta.decoderConfig.description as ArrayBufferLike)
          : null;
        encodedVideoCount += 1;
        if (desktopSessionId) {
          pendingPackets.push({
            kind: 'video',
            bytes,
            isKey: chunk.type === 'key',
            description: desc,
          });
          pendingBytes += bytes.byteLength;
        } else {
          muxer?.addVideoChunk(bytes, chunk.type === 'key', desc);
        }
      },
      error: (err: unknown) => {
        videoError = err as Error;
      },
    });
    videoEncoder.configure(videoConfig as unknown as VideoEncoderConfig);

    const totalFrames = Math.max(1, Math.round(stopTime * fps));
    const frameDurationUs = Math.round(1_000_000 / fps);
    const createFrame =
      deps.createVideoFrame ??
      ((source: CanvasImageSource, init: VideoFrameInit) => new VideoFrame(source, init));

    const renderStartWall = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let lastUiUpdate = 0;

    for (let f = 0; f < totalFrames; f++) {
      if (input.shouldAbort?.() || videoError) {
        break;
      }
      const t = f / fps;
      const idx = findClipIndexAtTime(clips, t);
      const clip = idx >= 0 ? clips[idx] : null;

      if (clip) {
        await ensureClipMediaReady(clip);
        // Pre-warm next clip into the LRU media pool cleanly
        if (idx + 1 < clips.length) {
          const nextName = clips[idx + 1].mediaName || clips[idx + 1].assetFile || null;
          if (nextName) hydrateMediaEntry(nextName);
        }
      }

      // Frame-exact async seek on active video clip
      if (clip && clip.mediaType === 'video' && clip.mediaEl) {
        const { targetVidTime } = computeVideoTargetParams(clip, t, { videoFitMode });
        await seekVideoToExactTime(clip.mediaEl as HTMLVideoElement, targetVidTime);
      }

      // If in crossfade/slide/whip transition from a previous video clip, position prevClip cleanly too
      if (clip && idx > 0) {
        const transDur = resolveTransDur(clip.transDur, settings.transDuration || 0.28, clip.transition);
        const elapsedInClip = t - clip.start;
        if (
          transDur > 0 &&
          elapsedInClip >= 0 &&
          elapsedInClip < transDur &&
          transitionNeedsPrev(clip.transition)
        ) {
          const prevClip = clips[idx - 1];
          if (prevClip) {
            await ensureClipMediaReady(prevClip);
            if (prevClip.mediaType === 'video' && prevClip.mediaEl) {
              const { targetVidTime: prevT } = computeVideoTargetParams(
                prevClip,
                Math.max(prevClip.start, prevClip.end - 0.01),
                { videoFitMode },
              );
              await seekVideoToExactTime(prevClip.mediaEl as HTMLVideoElement, prevT);
            }
          }
        }
      }

      renderStudioFrame(rctx as CanvasRenderingContext2D, dims.w, dims.h, t, clips, settings, {
        isExport: true,
        isRendering: true,
      });

      while (videoEncoder.encodeQueueSize > 8 && !videoError) {
        await new Promise((r) => setTimeout(r, 4));
      }

      const frame = createFrame(renderCanvas as unknown as CanvasImageSource, {
        timestamp: Math.round((f * 1_000_000) / fps),
        duration: frameDurationUs,
      });
      videoEncoder.encode(frame, { keyFrame: f % keyframeInterval === 0 });
      frame.close();

      await flushDesktopPackets(false);

      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (now - lastUiUpdate >= 120 || f === totalFrames - 1) {
        lastUiUpdate = now;
        const pct = Math.min(100, Math.round(((f + 1) / totalFrames) * 100));
        const elapsedSec = Math.max(0.1, (now - renderStartWall) / 1000);
        const speedX = ((f + 1) / fps / elapsedSec).toFixed(1);
        input.onProgress?.(
          pct,
          `Encoding ${dims.w}×${dims.h} @ ${fps}fps CFR · Frame ${f + 1}/${totalFrames} (${speedX}x)`,
        );
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    if (videoError) {
      try {
        videoEncoder.close();
      } catch {
        /* already closed */
      }
      throw videoError;
    }

    input.onProgress?.(100, 'Finalizing Faststart MP4 container on disk…');
    await videoEncoder.flush();
    videoEncoder.close();
    await flushDesktopPackets(true);

    if (desktopApi && desktopSessionId) {
      if (encodedVideoCount === 0) {
        await desktopApi.exportAbort(desktopSessionId);
        desktopFinalized = true;
        return { blob: null, frameCount: 0, aborted: true, filename };
      }
      const fin = await desktopApi.exportFinalize(desktopSessionId);
      desktopFinalized = true;
      return {
        blob: null,
        outputPath: fin.outputPath,
        totalBytes: fin.totalBytes,
        frameCount: fin.frameCount,
        aborted: Boolean(input.shouldAbort?.()),
        filename,
      };
    }

    const frameCount = muxer ? muxer.videoSamples.length : 0;
    if (frameCount === 0 || !muxer) {
      return { blob: null, frameCount: 0, aborted: true, filename };
    }

    return {
      blob: muxer.finalizeBlob(),
      frameCount,
      aborted: Boolean(input.shouldAbort?.()),
      filename,
    };
  } finally {
    if (forceOriginals && prevProxyPref) {
      setMediaProxyPreference(true);
    }
    if (desktopApi && desktopSessionId && !desktopFinalized) {
      await desktopApi.exportAbort(desktopSessionId).catch(() => {});
    }
    setMediaExporting(false);
  }
}

function concatPlanar(
  ch0: Float32Array,
  ch1: Float32Array,
  offset: number,
  frames: number,
): Float32Array {
  const out = new Float32Array(frames * 2);
  out.set(ch0.subarray(offset, offset + frames), 0);
  out.set(ch1.subarray(offset, offset + frames), frames);
  return out;
}

export function formatSrtTime(sec: number): string {
  const s = Math.max(0, Number(sec) || 0);
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const whole = Math.floor(s % 60);
  const ms = Math.round((s - Math.floor(s)) * 1000);
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(whole).padStart(2, '0')},${String(Math.min(999, ms)).padStart(3, '0')}`;
}

/** Build CapCut visual sync guide .SRT (matches HTML v3.6.1 `exportCapCutVisualSyncSrt`). */
export function buildCapCutVisualSyncSrt(clips: Clip[]): string {
  const lines: string[] = [];
  clips.forEach((c, idx) => {
    lines.push(String(idx + 1));
    lines.push(`${formatSrtTime(c.start)} --> ${formatSrtTime(c.end)}`);
    lines.push(`[${String(idx + 1).padStart(3, '0')}: ${c.id} | ${c.motion.toUpperCase()}] ${c.text}`);
    lines.push('');
  });
  return lines.join('\n');
}

/** Build styled phrase subtitles .SRT (matches HTML v3.6.1 `exportStyledCaptionsSrt`). */
export function buildStyledCaptionsSrt(clips: Clip[], captionOffsetSec = 0): string {
  const lines: string[] = [];
  let counter = 1;
  for (const c of clips) {
    for (const ch of c.captionChunks ?? []) {
      const phrase = ch.words.map((w) => w.word).join(' ');
      if (!phrase.trim()) continue;
      const sTime = Math.max(0, ch.start + captionOffsetSec);
      const eTime = Math.max(sTime + 0.15, ch.end + captionOffsetSec);
      lines.push(String(counter++));
      lines.push(`${formatSrtTime(sTime)} --> ${formatSrtTime(eTime)}`);
      lines.push(phrase);
      lines.push('');
    }
  }
  return lines.join('\n');
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 15000);
}
