import type {
  HostRigAssetBundle,
  RhubarbMouthCue,
  RhubarbMouthShape,
} from '../../electron/desktopTypes';
import { getDesktopApi, type ExportChunkPacket } from '../desktop/bridge';
import { buildAvcConfig, selectSupportedAvcConfig } from './export';

const FALLBACK_MOUTH: Partial<Record<RhubarbMouthShape, RhubarbMouthShape>> = {
  G: 'C',
  H: 'E',
};

export function mouthShapeAtTime(
  cues: readonly RhubarbMouthCue[],
  timeSec: number,
): RhubarbMouthShape {
  for (let i = 0; i < cues.length; i++) {
    if (timeSec >= cues[i].start && timeSec <= cues[i].end) {
      return cues[i].value;
    }
  }
  return 'X';
}

export function eyeStateAtFrame(
  frameIdx: number,
  blinkInterval = 102,
  blinkClosed = 2,
  blinkHalf = 1,
): 'open' | 'half' | 'closed' {
  const interval = Math.max(10, Math.round(blinkInterval));
  const halfLen = Math.max(0, Math.round(blinkHalf));
  const closedLen = Math.max(1, Math.round(blinkClosed));
  const totalBlink = 2 * halfLen + closedLen;
  const phase = frameIdx % interval;
  const blinkStart = interval - totalBlink;
  if (phase < blinkStart) return 'open';
  const b = phase - blinkStart;
  if (b < halfLen || b >= halfLen + closedLen) return 'half';
  return 'closed';
}

export function resolveMouthLayerUrl(
  mouths: Record<string, string>,
  shape: RhubarbMouthShape,
): string | null {
  if (mouths[shape]) return mouths[shape];
  const fb = FALLBACK_MOUTH[shape];
  if (fb && mouths[fb]) return mouths[fb];
  return mouths.X ?? Object.values(mouths)[0] ?? null;
}

async function loadImage(url: string | null | undefined): Promise<HTMLImageElement | null> {
  if (!url) return null;
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

/**
 * Pure TypeScript + Canvas 2D + WebCodecs CFR Host Rig renderer.
 * Composites background, splash loop, outfit, head, eyes, brows, and Rhubarb mouth layers
 * straight to a muted 1080p/30fps MP4 file via Electron's streaming muxer.
 */
export async function renderHostRigClipToDisk(input: {
  assets: HostRigAssetBundle;
  mouthCues: RhubarbMouthCue[];
  durationSec: number;
  outputPath: string;
  outfit?: string;
  pose?: string;
  background?: string;
  hardwareAcceleration?: 'no-preference' | 'prefer-hardware' | 'prefer-software';
  onProgress?: (pct: number, label: string) => void;
}): Promise<{ outputPath: string; frameCount: number; totalBytes: number }> {
  const api = getDesktopApi();
  if (!api) throw new Error('Desktop IPC unavailable');

  const { assets, mouthCues, outputPath } = input;
  const cfg = assets.config;
  const [w, h] = cfg.outputResolution ?? [1920, 1080];
  const fps = cfg.fps || 30;
  const totalFrames = Math.max(1, Math.round(Math.max(0.4, input.durationSec) * fps));

  const bgUrl =
    assets.backgrounds[input.background || cfg.defaultBackground || ''] ??
    Object.values(assets.backgrounds)[0] ??
    null;
  const outfitUrl =
    assets.outfits[input.outfit || cfg.defaultOutfit || ''] ??
    Object.values(assets.outfits)[0] ??
    null;
  const browUrl =
    assets.brows[input.pose || cfg.defaultPose || ''] ??
    Object.values(assets.brows)[0] ??
    null;

  const [bgImg, outfitImg, headImg, browImg, eyeOpen, eyeHalf, eyeClosed] = await Promise.all([
    loadImage(bgUrl),
    loadImage(outfitUrl),
    loadImage(assets.headUrl),
    loadImage(browUrl),
    loadImage(assets.eyes.open),
    loadImage(assets.eyes.half),
    loadImage(assets.eyes.closed),
  ]);

  const splashImgs = (await Promise.all(assets.splashLoopUrls.map(loadImage))).filter(
    (im): im is HTMLImageElement => Boolean(im),
  );

  const mouthImgs: Record<string, HTMLImageElement | null> = {};
  const shapes: RhubarbMouthShape[] = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'X'];
  await Promise.all(
    shapes.map(async (sh) => {
      mouthImgs[sh] = await loadImage(resolveMouthLayerUrl(assets.mouths, sh));
    }),
  );

  const hwAccel = input.hardwareAcceleration ?? 'prefer-hardware';
  const videoConfig =
    (await selectSupportedAvcConfig(w, h, fps, 10_000_000, undefined, hwAccel)) ??
    buildAvcConfig(w, h, fps, 10_000_000, 'avc1.640028', hwAccel);

  const sessionId = await api.exportStart({
    outputPath,
    width: w,
    height: h,
    fps,
    audio: null,
  });

  let finalized = false;
  try {
    let pending: ExportChunkPacket[] = [];
    let pendingBytes = 0;
    let encError: Error | null = null;

    const encoder = new VideoEncoder({
      output: (chunk, meta) => {
        const bytes = new Uint8Array(chunk.byteLength);
        chunk.copyTo(bytes);
        const desc = meta?.decoderConfig?.description
          ? new Uint8Array(meta.decoderConfig.description as ArrayBufferLike)
          : null;
        pending.push({ kind: 'video', bytes, isKey: chunk.type === 'key', description: desc });
        pendingBytes += bytes.byteLength;
      },
      error: (err) => {
        encError = err as Error;
      },
    });
    encoder.configure(videoConfig as unknown as VideoEncoderConfig);

    const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('2D context unavailable for Host Rig render');

    const [anchorX, anchorY] = cfg.poseAnchor ?? [420, 4];
    const [rigW, rigH] = cfg.canvasSize ?? [1080, 1080];
    const breathAmp = cfg.breathingAmplitudePx ?? 3;
    const breathSpeed = cfg.breathingSpeedRadPerSec ?? 2.2;
    const splashDivisor = Math.max(1, cfg.splashLoopFpsDivisor ?? 2);
    const frameDurationUs = Math.round(1_000_000 / fps);
    const keyInterval = fps * 2;

    const drawLayer = (img: HTMLImageElement | null, ox = 0, oy = 0) => {
      if (!img) return;
      ctx.drawImage(img, anchorX + ox, anchorY + oy, rigW, rigH);
    };

    for (let f = 0; f < totalFrames; f++) {
      if (encError) throw encError;
      const t = f / fps;

      ctx.fillStyle = '#111827';
      ctx.fillRect(0, 0, w, h);
      if (bgImg) {
        ctx.drawImage(bgImg, 0, 0, w, h);
      }

      const breathY = Math.sin(t * breathSpeed) * breathAmp;

      if (splashImgs.length > 0) {
        const sIdx = Math.floor(f / splashDivisor) % splashImgs.length;
        const [sx, sy] = cfg.splashOffset ?? [0, 0];
        drawLayer(splashImgs[sIdx], sx, sy);
      }

      const [ox, oy] = cfg.outfitOffset ?? [0, 0];
      drawLayer(outfitImg, ox, oy + breathY * 0.45);

      const [hx, hy] = cfg.headOffset ?? [0, 0];
      drawLayer(headImg, hx, hy + breathY);

      const eyeState = eyeStateAtFrame(
        f,
        cfg.blinkIntervalFrames ?? 102,
        cfg.blinkClosedFrames ?? 2,
        cfg.blinkHalfFrames ?? 1,
      );
      const eyeImg = eyeState === 'closed' ? eyeClosed : eyeState === 'half' ? eyeHalf : eyeOpen;
      const [ex, ey] = cfg.eyesOffset ?? [0, 0];
      drawLayer(eyeImg, ex, ey + breathY);

      const [bx, by] = cfg.browsOffset ?? [0, 0];
      drawLayer(browImg, bx, by + breathY);

      const shape = mouthShapeAtTime(mouthCues, t);
      const [mx, my] = cfg.mouthOffset ?? [0, 0];
      drawLayer(mouthImgs[shape] ?? null, mx, my + breathY);

      while (encoder.encodeQueueSize > 8 && !encError) {
        await new Promise((r) => setTimeout(r, 4));
      }

      const frame = new VideoFrame(canvas, {
        timestamp: Math.round((f * 1_000_000) / fps),
        duration: frameDurationUs,
      });
      encoder.encode(frame, { keyFrame: f % keyInterval === 0 });
      frame.close();

      if (pendingBytes >= 2 * 1024 * 1024) {
        const batch = pending;
        pending = [];
        pendingBytes = 0;
        await api.exportWriteBatch(sessionId, batch);
      }

      if (f % 15 === 0 || f === totalFrames - 1) {
        const pct = Math.min(100, Math.round(((f + 1) / totalFrames) * 100));
        input.onProgress?.(pct, `Rendering Host Lip-Sync · Frame ${f + 1}/${totalFrames}`);
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    await encoder.flush();
    encoder.close();
    if (encError) throw encError;

    if (pending.length > 0) {
      await api.exportWriteBatch(sessionId, pending);
      pending = [];
    }

    const fin = await api.exportFinalize(sessionId);
    finalized = true;
    return fin;
  } finally {
    if (!finalized) {
      await api.exportAbort(sessionId).catch(() => {});
    }
  }
}
