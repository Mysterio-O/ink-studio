/**
 * Media element registry — turns bound File/Blob objects into drawable
 * HTMLImageElement / HTMLVideoElement instances that the canvas compositor
 * can `drawImage` from. Elements are cached by file name so a clip's mediaEl
 * is decoded once and reused across preview frames and export.
 *
 * Includes v3.6.1 active video playback, autofit/loop rate matching, transition
 * keep-alive, upcoming clip pre-warming, and frame-exact async video seeking for CFR MP4 export.
 */

import type { Clip } from '../types/project';
import type { MediaFileInfo } from './mediaPool';
import type { ClipWithMedia } from './render';
import { findClipIndexAtTime } from '../lib/timeline';
import { resolveTransDur, transitionNeedsPrev } from './transitions';

export type MediaKind = 'image' | 'video' | 'placeholder';
export type VideoFitMode = 'autofit' | 'loop' | 'hold';
export type { MediaFileInfo };

export interface RegisteredMedia {
  name: string;
  kind: MediaKind;
  el: HTMLImageElement | HTMLVideoElement | null;
  ready: boolean;
  error: boolean;
  objectUrl: string | null;
  prewarmed?: boolean;
  decoded?: boolean;
}

const registry = new Map<string, RegisteredMedia>();
const readyListeners = new Set<() => void>();
let mediaExporting = false;

/** Suppress preview media-ready notifications while offline CFR export seeks video elements. */
export function setMediaExporting(active: boolean): void {
  mediaExporting = active;
}

export function isMediaExporting(): boolean {
  return mediaExporting;
}

function notifyMediaReady(): void {
  if (mediaExporting) return;
  for (const fn of readyListeners) {
    try {
      fn();
    } catch {
      /* ignore listener errors */
    }
  }
}

/** Subscribe to async image load/decode or video loadeddata/seeked so paused preview can redraw. */
export function subscribeMediaReady(listener: () => void): () => void {
  readyListeners.add(listener);
  return () => {
    readyListeners.delete(listener);
  };
}

function isVideoName(name: string): boolean {
  return /\.(mp4|webm|mov|m4v|mkv|avi)$/i.test(name);
}

function isImageName(name: string): boolean {
  return /\.(png|jpe?g|webp|gif|avif|bmp)$/i.test(name);
}

export function mediaKindForName(name: string): MediaKind {
  if (isVideoName(name)) return 'video';
  if (isImageName(name)) return 'image';
  return 'placeholder';
}

/** Register a file for drawing. Existing entries are replaced. */
export function registerMediaFile(info: MediaFileInfo): RegisteredMedia {
  const name = info.name;
  const kind = mediaKindForName(name);
  const prev = registry.get(name);
  if (prev?.objectUrl) URL.revokeObjectURL(prev.objectUrl);
  if (prev?.el && 'pause' in prev.el) {
    try {
      prev.el.pause();
    } catch {
      /* ignore */
    }
  }

  const entry: RegisteredMedia = {
    name,
    kind,
    el: null,
    ready: false,
    error: false,
    objectUrl: null,
    prewarmed: false,
    decoded: false,
  };
  registry.set(name, entry);

  const blob = info.file ?? null;
  if (!blob || kind === 'placeholder') return entry;

  const url = URL.createObjectURL(blob);
  entry.objectUrl = url;

  if (kind === 'image') {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      entry.ready = true;
      if (typeof img.decode === 'function') {
        img
          .decode()
          .then(() => {
            entry.decoded = true;
            notifyMediaReady();
          })
          .catch(() => {
            notifyMediaReady();
          });
      } else {
        notifyMediaReady();
      }
    };
    img.onerror = () => {
      entry.error = true;
    };
    img.src = url;
    entry.el = img;
  } else {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.onloadedmetadata = () => {
      if (video.currentTime === 0) {
        try {
          video.currentTime = 0.001;
        } catch {
          /* ignore */
        }
      }
    };
    video.onloadeddata = () => {
      entry.ready = true;
      if (video.readyState >= 2 && video.currentTime < 0.001) {
        try {
          video.currentTime = 0.001;
        } catch {
          /* seek may throw before metadata in some browsers */
        }
      }
      notifyMediaReady();
    };
    video.onseeked = () => {
      notifyMediaReady();
    };
    video.onerror = () => {
      entry.error = true;
    };
    video.src = url;
    try {
      video.load();
    } catch {
      /* jsdom stub */
    }
    entry.el = video;
  }
  return entry;
}

/** Register many files at once (idempotent per name). */
export function registerMediaFiles(files: MediaFileInfo[]): void {
  for (const f of files) registerMediaFile(f);
}

/** Return MediaFileInfo list for all currently registered assets (used to auto-bind when JSON loads later). */
export function listRegisteredMediaInfos(): MediaFileInfo[] {
  return Array.from(registry.values()).map((r) => ({ name: r.name }));
}

export function getRegisteredMedia(name: string | null | undefined): RegisteredMedia | null {
  if (!name) return null;
  return registry.get(name) ?? null;
}

/** The drawable element for a media name, or null when unbound/placeholder. */
export function resolveMediaEl(name: string | null | undefined): HTMLImageElement | HTMLVideoElement | null {
  const entry = getRegisteredMedia(name);
  return entry?.el ?? null;
}

export function resolveMediaType(name: string | null | undefined): 'image' | 'video' | 'placeholder' {
  const entry = getRegisteredMedia(name);
  return entry?.kind ?? 'placeholder';
}

/** True once at least one real media file has decoded. */
export function hasReadyMedia(): boolean {
  for (const e of registry.values()) if (e.ready) return true;
  return false;
}

export function pauseAllRegisteredVideos(): void {
  for (const e of registry.values()) {
    if (e.kind === 'video' && e.el && 'pause' in e.el) {
      try {
        if (!e.el.paused) e.el.pause();
      } catch {
        /* jsdom stub */
      }
    }
  }
}

/** Pre-decode all registered images once prior to deterministic offline CFR MP4 export. */
export async function predecodeAllRegisteredImages(): Promise<void> {
  const tasks: Promise<unknown>[] = [];
  for (const e of registry.values()) {
    if (e.kind === 'image' && e.el && 'decode' in e.el && typeof e.el.decode === 'function') {
      tasks.push(e.el.decode().catch(() => {}));
    }
  }
  if (tasks.length > 0) await Promise.all(tasks);
}

export function clearMedia(): void {
  for (const e of registry.values()) {
    if (e.objectUrl) URL.revokeObjectURL(e.objectUrl);
    if (e.el && 'pause' in e.el) {
      try {
        e.el.pause();
      } catch {
        /* ignore */
      }
    }
  }
  registry.clear();
  mediaExporting = false;
}

export function mediaRegistrySize(): number {
  return registry.size;
}

/**
 * Attach decoded media elements to clips by `mediaName` (or `assetFile` if already registered).
 * Clips without a bound name stay placeholders (the compositor draws a storyboard frame).
 */
export function withMediaEls(clips: Clip[]): ClipWithMedia[] {
  return clips.map((c) => {
    const lookupName = c.mediaName || c.assetFile || null;
    const entry = lookupName ? getRegisteredMedia(lookupName) : null;
    return {
      ...c,
      mediaType: entry?.kind ?? 'placeholder',
      mediaEl: entry?.el ?? null,
      mediaName: c.mediaName ?? (entry ? entry.name : null),
    } satisfies ClipWithMedia;
  });
}

/**
 * Ported 1:1 from HTML v3.6.1 `computeVideoTargetParams`:
 * - `autofit`: scales video playback speed (clamped 0.45x..2.0x) so clip fills `[start, end]`.
 * - `loop`: loops video seamlessly over clip duration.
 * - `hold`: plays 1x and holds final frame.
 */
export function computeVideoTargetParams(
  clip: Pick<ClipWithMedia, 'start' | 'end' | 'mediaEl'>,
  timeSec: number,
  opts: { playbackRate?: number; videoFitMode?: VideoFitMode } = {},
): { targetVidTime: number; rate: number; loop: boolean; vidNativeDur: number } {
  const vid = clip.mediaEl as HTMLVideoElement | null | undefined;
  const clipDur = Math.max(0.2, clip.end - clip.start);
  const elapsed = Math.max(0, timeSec - clip.start);
  const vidNativeDur =
    vid && vid.duration && Number.isFinite(vid.duration) && vid.duration > 0.2 ? vid.duration : 6.0;
  const playbackRate = opts.playbackRate ?? 1;
  const fitMode = opts.videoFitMode ?? 'autofit';

  let rate = playbackRate;
  let targetVidTime = 0;
  let loop = false;

  if (fitMode === 'autofit') {
    const fitRatio = Math.max(0.45, Math.min(2.0, vidNativeDur / clipDur));
    rate = fitRatio * playbackRate;
    targetVidTime = Math.min(Math.max(0.001, vidNativeDur - 0.03), elapsed * fitRatio);
  } else if (fitMode === 'loop') {
    loop = true;
    targetVidTime = elapsed % vidNativeDur;
  } else {
    targetVidTime = Math.min(Math.max(0.001, vidNativeDur - 0.03), elapsed);
  }

  return {
    targetVidTime: Math.max(0.001, targetVidTime),
    rate: Math.max(0.1, Math.min(4.0, rate)),
    loop,
    vidNativeDur,
  };
}

/**
 * Deterministic async video seek for offline CFR MP4 export (ported from HTML v3.6.1 `seekVideoToExactTime`).
 * Resolves once `readyState >= 2` and `!seeking` at `targetSec` (with 1200ms safety timeout).
 */
export function seekVideoToExactTime(
  vid: HTMLVideoElement | null | undefined,
  targetSec: number,
): Promise<void> {
  return new Promise((resolve) => {
    if (!vid || typeof vid.addEventListener !== 'function') {
      resolve();
      return;
    }
    try {
      if (!vid.paused) vid.pause();
    } catch {
      /* ignore */
    }
    const maxT =
      vid.duration && Number.isFinite(vid.duration) && vid.duration > 0.05
        ? vid.duration - 0.02
        : targetSec;
    const clamped = Math.max(0.001, Math.min(maxT, targetSec));

    if (vid.readyState >= 2 && !vid.seeking && Math.abs(vid.currentTime - clamped) < 0.002) {
      resolve();
      return;
    }

    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      vid.removeEventListener('seeked', onSeeked);
      vid.removeEventListener('loadeddata', onLoadedData);
      vid.removeEventListener('error', done);
      resolve();
    };
    const onSeeked = () => {
      if (vid.readyState >= 2) done();
    };
    const onLoadedData = () => {
      if (!vid.seeking && vid.readyState >= 2) done();
    };

    const timer = setTimeout(done, 1200);
    vid.addEventListener('seeked', onSeeked);
    vid.addEventListener('loadeddata', onLoadedData);
    vid.addEventListener('error', done);

    try {
      vid.currentTime = clamped;
    } catch {
      done();
    }
  });
}

/**
 * Live preview video synchronizer — plays only the active video clip (plus outgoing transition video),
 * pauses inactive videos, prewarms the upcoming clip 1.8s ahead, and supports video foley audio.
 */
export function syncVideoElements(
  clips: ClipWithMedia[],
  timeSec: number,
  opts: {
    isPlaying?: boolean;
    playbackRate?: number;
    videoFitMode?: VideoFitMode;
    videoFoleyVolume?: number;
    transDuration?: number;
  } = {},
): void {
  if (clips.length === 0) return;
  const isPlaying = Boolean(opts.isPlaying);
  const playbackRate = opts.playbackRate ?? 1;
  const videoFitMode = opts.videoFitMode ?? 'autofit';
  const foleyVol = Math.max(0, Math.min(1, opts.videoFoleyVolume ?? 0));

  const idx = findClipIndexAtTime(clips, timeSec);
  const activeClip = idx >= 0 ? clips[idx] : null;
  if (!activeClip) return;

  const transDur = resolveTransDur(activeClip.transDur, opts.transDuration ?? 0.28, activeClip.transition);
  const elapsedInClip = timeSec - activeClip.start;
  const inTransition =
    idx > 0 && transDur > 0 && elapsedInClip >= 0 && elapsedInClip < transDur && activeClip.transition !== 'cut';
  const keepPrevAlive = inTransition && transitionNeedsPrev(activeClip.transition);

  // Pause all inactive video elements
  for (let i = 0; i < clips.length; i++) {
    const keep = i === idx || (keepPrevAlive && i === idx - 1);
    const c = clips[i];
    if (!keep && c.mediaType === 'video' && c.mediaEl && 'pause' in c.mediaEl) {
      if (!c.mediaEl.paused) {
        try {
          c.mediaEl.pause();
        } catch {
          /* ignore */
        }
      }
    }
  }

  // Sync active video element
  if (activeClip.mediaType === 'video' && activeClip.mediaEl && 'currentTime' in activeClip.mediaEl) {
    const vid = activeClip.mediaEl as HTMLVideoElement;
    const { targetVidTime, rate, loop, vidNativeDur } = computeVideoTargetParams(activeClip, timeSec, {
      playbackRate,
      videoFitMode,
    });
    const seekTol = isPlaying ? 0.38 : 0.04;

    vid.loop = loop;
    if (!vid.seeking && Math.abs(vid.currentTime - targetVidTime) > seekTol) {
      try {
        vid.currentTime = targetVidTime;
      } catch {
        /* ignore seek errors on not-yet-ready media */
      }
    }
    if (Math.abs(vid.playbackRate - rate) > 0.01) {
      try {
        vid.playbackRate = rate;
      } catch {
        /* ignore */
      }
    }
    vid.muted = foleyVol <= 0.01;
    vid.volume = foleyVol;

    const atEndHold = videoFitMode !== 'loop' && targetVidTime >= vidNativeDur - 0.04;
    if (isPlaying && !atEndHold) {
      if (vid.paused && typeof vid.play === 'function') {
        try {
          const p = vid.play();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch {
          /* jsdom stub */
        }
      }
    } else if (!vid.paused && typeof vid.pause === 'function') {
      try {
        vid.pause();
      } catch {
        /* jsdom stub */
      }
    }
  }

  // Pre-warm upcoming clip within 1.8s of cut
  if (isPlaying && idx + 1 < clips.length) {
    const timeToNext = activeClip.end - timeSec;
    if (timeToNext >= 0 && timeToNext <= 1.8) {
      const next = clips[idx + 1];
      const entry = next.mediaName ? getRegisteredMedia(next.mediaName) : null;
      if (entry && entry.el) {
        if (entry.kind === 'image' && !entry.decoded && 'decode' in entry.el && typeof entry.el.decode === 'function') {
          entry.decoded = true;
          entry.el.decode().catch(() => {});
        } else if (entry.kind === 'video' && !entry.prewarmed && 'currentTime' in entry.el) {
          entry.prewarmed = true;
          const v = entry.el;
          if (v.paused && v.readyState >= 1 && Math.abs(v.currentTime - 0.001) > 0.05) {
            try {
              v.currentTime = 0.001;
            } catch {
              /* ignore */
            }
          }
        }
      }
    }
  }
}
