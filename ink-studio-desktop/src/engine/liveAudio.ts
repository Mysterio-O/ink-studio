/**
 * Live audio engine — mirrors HTML v3.6.1 live Voiceover + looping BGM + Web Audio SFX cues.
 *
 * - Voiceover plays via an in-memory Blob URL `<audio>` element for pitch-preserved
 *   variable playbackRate (0.5x–2x), with Web Audio AudioBufferSourceNode fallback
 *   when only an AudioBuffer is supplied.
 * - While voiceover is actively playing, `getLiveVoiceoverTime()` returns the authoritative
 *   hardware playhead time so canvas animations, captions, and video clips stay sample-locked.
 * - SFX cues fire through a low-latency shared Web Audio context (`scheduleLiveSfxBetween`)
 *   and support instant one-click audition (`playDecodedSfxBuffer`).
 */

import type { SfxCue } from '../types/project';
import { resolveSfxBuffer } from './sfxLibrary';

let voAudioEl: HTMLAudioElement | null = null;
let voObjectUrl: string | null = null;
let voFallbackBuffer: AudioBuffer | null = null;

// Web Audio fallback state when no HTMLAudioElement / Blob is available
let voBufferSource: AudioBufferSourceNode | null = null;
let voBufferGain: GainNode | null = null;
let voBufferStartCtxTime = 0;
let voBufferStartOffset = 0;
let voBufferRate = 1;
let voBufferPlaying = false;

let bgmAudioEl: HTMLAudioElement | null = null;
let bgmObjectUrl: string | null = null;
let bgmVolumeState = 0.12;

let liveAudioCtx: AudioContext | null = null;
let activeSfxSources: AudioBufferSourceNode[] = [];
const firedSfxIdsInPass = new Set<string>();
let unlockBound = false;

function hasDomAudio(): boolean {
  return typeof document !== 'undefined' && typeof Audio !== 'undefined';
}

export function getLiveAudioContext(): AudioContext | null {
  if (!liveAudioCtx) {
    const Ctor =
      (globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext })
        .AudioContext ??
      (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (Ctor) {
      try {
        liveAudioCtx = new Ctor();
      } catch {
        liveAudioCtx = null;
      }
    }
  }
  if (liveAudioCtx && liveAudioCtx.state === 'suspended') {
    liveAudioCtx.resume().catch(() => {});
  }
  return liveAudioCtx;
}

/** Bind one-time pointer/key gesture unlock so Chrome/Edge never leave Web Audio suspended. */
export function ensureAudioUnlockListeners(): void {
  if (unlockBound || typeof document === 'undefined') return;
  unlockBound = true;
  const unlock = () => {
    const ctx = getLiveAudioContext();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
  };
  document.addEventListener('pointerdown', unlock, { passive: true });
  document.addEventListener('keydown', unlock, { passive: true });
}

function ensureVoElement(): HTMLAudioElement | null {
  if (!hasDomAudio()) return null;
  if (!voAudioEl) {
    voAudioEl = new Audio();
    voAudioEl.preload = 'auto';
  }
  return voAudioEl;
}

function ensureBgmElement(): HTMLAudioElement | null {
  if (!hasDomAudio()) return null;
  if (!bgmAudioEl) {
    bgmAudioEl = new Audio();
    bgmAudioEl.preload = 'auto';
    bgmAudioEl.loop = true;
  }
  return bgmAudioEl;
}

function stopVoBufferFallback(): void {
  if (voBufferSource) {
    try {
      voBufferSource.onended = null;
      voBufferSource.stop();
      voBufferSource.disconnect();
    } catch {
      /* ignore */
    }
    voBufferSource = null;
  }
  if (voBufferGain) {
    try {
      voBufferGain.disconnect();
    } catch {
      /* ignore */
    }
    voBufferGain = null;
  }
  voBufferPlaying = false;
}

function startVoBufferFallback(offsetSec: number, playbackRate: number, volume = 1): boolean {
  if (!voFallbackBuffer) return false;
  const ctx = getLiveAudioContext();
  if (!ctx) return false;
  stopVoBufferFallback();

  const clampedOffset = Math.max(0, Math.min(voFallbackBuffer.duration, offsetSec));
  if (clampedOffset >= voFallbackBuffer.duration - 0.01) return false;

  const startNode = () => {
    if (!voFallbackBuffer) return;
    stopVoBufferFallback();
    const src = ctx.createBufferSource();
    src.buffer = voFallbackBuffer;
    src.playbackRate.value = playbackRate;
    const gain = ctx.createGain();
    gain.gain.value = Math.max(0, Math.min(1.5, volume));
    src.connect(gain);
    gain.connect(ctx.destination);
    voBufferSource = src;
    voBufferGain = gain;
    voBufferStartCtxTime = ctx.currentTime;
    voBufferStartOffset = clampedOffset;
    voBufferRate = playbackRate;
    voBufferPlaying = true;
    src.onended = () => {
      if (voBufferSource === src) {
        voBufferPlaying = false;
        voBufferSource = null;
      }
    };
    src.start(0, clampedOffset);
  };

  if (ctx.state === 'suspended') {
    ctx.resume().then(startNode).catch(() => {});
  } else {
    startNode();
  }
  return true;
}

/** Attach or clear the active voiceover media for live preview playback. */
export function setLiveVoiceoverSource(
  blob: Blob | null | undefined,
  buffer: AudioBuffer | null | undefined,
): void {
  ensureAudioUnlockListeners();
  stopVoBufferFallback();

  if (voAudioEl) {
    try {
      voAudioEl.pause();
    } catch {
      /* ignore */
    }
  }
  if (voObjectUrl) {
    try {
      URL.revokeObjectURL(voObjectUrl);
    } catch {
      /* ignore */
    }
    voObjectUrl = null;
  }

  voFallbackBuffer = buffer ?? null;

  if (blob && hasDomAudio()) {
    const el = ensureVoElement();
    if (el) {
      voObjectUrl = URL.createObjectURL(blob);
      el.src = voObjectUrl;
      el.muted = false;
      el.volume = 1.0;
      try {
        el.load();
      } catch {
        /* jsdom stub */
      }
    }
  } else if (voAudioEl) {
    voAudioEl.removeAttribute('src');
  }
}

/** Attach or clear looping background music for live preview playback. */
export function setLiveBgmSource(
  blob: Blob | null | undefined,
  volume = bgmVolumeState,
): void {
  ensureAudioUnlockListeners();
  bgmVolumeState = Math.max(0, Math.min(1, volume));
  if (bgmAudioEl) {
    try {
      bgmAudioEl.pause();
    } catch {
      /* ignore */
    }
  }
  if (bgmObjectUrl) {
    try {
      URL.revokeObjectURL(bgmObjectUrl);
    } catch {
      /* ignore */
    }
    bgmObjectUrl = null;
  }
  if (blob && hasDomAudio()) {
    const el = ensureBgmElement();
    if (el) {
      bgmObjectUrl = URL.createObjectURL(blob);
      el.src = bgmObjectUrl;
      el.loop = true;
      el.muted = bgmVolumeState <= 0.001;
      el.volume = bgmVolumeState;
      try {
        el.load();
      } catch {
        /* jsdom stub */
      }
    }
  } else if (bgmAudioEl) {
    bgmAudioEl.removeAttribute('src');
  }
}

export function setLiveBgmVolume(volume: number): void {
  bgmVolumeState = Math.max(0, Math.min(1, volume));
  if (bgmAudioEl) {
    bgmAudioEl.muted = bgmVolumeState <= 0.001;
    bgmAudioEl.volume = bgmVolumeState;
  }
}

export function stopAllLiveSfx(): void {
  for (const src of activeSfxSources) {
    try {
      src.stop();
      src.disconnect();
    } catch {
      /* ignore */
    }
  }
  activeSfxSources = [];
}

/**
 * Mark cues strictly earlier than `currentSec - 0.04` as already passed so
 * starting/scrubbing mid-timeline doesn't replay old cues, while cues at `currentSec` still fire.
 */
export function resetLiveSfxPlaybackState(currentSec: number, sfxCues: SfxCue[]): void {
  stopAllLiveSfx();
  firedSfxIdsInPass.clear();
  for (const cue of sfxCues) {
    const effT = Math.max(0, (Number(cue.time) || 0) + (Number(cue.offsetSec) || 0));
    if (effT < currentSec - 0.04) {
      firedSfxIdsInPass.add(cue.id);
    }
  }
}

/** Play a single decoded SFX file immediately (used for both timeline cues and ▶ Test audition). */
export function playDecodedSfxBuffer(
  fileName: string,
  volumeDb = -18.0,
  masterGain = 1.4,
): boolean {
  ensureAudioUnlockListeners();
  const buf = resolveSfxBuffer(fileName);
  if (!buf) return false;
  const ctx = getLiveAudioContext();
  if (!ctx) return false;

  const db = Number.isFinite(Number(volumeDb)) ? Number(volumeDb) : -18.0;
  const linGain = Math.min(3.0, Math.pow(10, db / 20) * masterGain);
  if (linGain <= 0.0005) return true;

  const fire = () => {
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const gain = ctx.createGain();
    gain.gain.value = linGain;
    src.connect(gain);
    gain.connect(ctx.destination);
    src.onended = () => {
      activeSfxSources = activeSfxSources.filter((s) => s !== src);
    };
    activeSfxSources.push(src);
    src.start(0);
  };

  if (ctx.state === 'suspended') {
    ctx.resume().then(fire).catch(() => {});
  } else {
    fire();
  }
  return true;
}

/** Schedule any enabled SFX cues whose effective timestamp falls within `[prevT, curT]`. */
export function scheduleLiveSfxBetween(
  prevT: number,
  curT: number,
  sfxCues: SfxCue[],
  opts: { sfxEnabled?: boolean; sfxMasterGain?: number } = {},
): void {
  if (opts.sfxEnabled === false || sfxCues.length === 0) return;
  if (curT < prevT - 0.1) {
    resetLiveSfxPlaybackState(curT, sfxCues);
    return;
  }
  if (curT < prevT) return;
  const masterGain = opts.sfxMasterGain ?? 1.4;

  for (const cue of sfxCues) {
    if (cue.enabled === false || firedSfxIdsInPass.has(cue.id)) continue;
    const effT = Math.max(0, (Number(cue.time) || 0) + (Number(cue.offsetSec) || 0));
    if (effT >= prevT - 0.03 && effT <= curT + 0.03) {
      firedSfxIdsInPass.add(cue.id);
      playDecodedSfxBuffer(cue.file, cue.volumeDb, masterGain);
    }
  }
}

/** Start synchronized live playback of Voiceover + BGM + SFX state at `startTimeSec`. */
export function startLiveAudioPlayback(opts: {
  currentTime: number;
  playbackRate: number;
  sfxCues: SfxCue[];
  bgmVolume?: number;
  voiceoverVolume?: number;
}): void {
  ensureAudioUnlockListeners();
  const ctx = getLiveAudioContext();
  if (ctx && ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }

  resetLiveSfxPlaybackState(opts.currentTime, opts.sfxCues);

  const voVol = opts.voiceoverVolume ?? 1.0;
  let usedHtmlAudio = false;

  if (voAudioEl && voObjectUrl) {
    voAudioEl.muted = voVol <= 0.001;
    voAudioEl.volume = Math.max(0, Math.min(1, voVol));
    voAudioEl.playbackRate = opts.playbackRate;
    if (Math.abs((voAudioEl.currentTime || 0) - opts.currentTime) > 0.05) {
      try {
        voAudioEl.currentTime = opts.currentTime;
      } catch {
        /* metadata may still be loading */
      }
    }
    try {
      const p = voAudioEl.play();
      usedHtmlAudio = true;
      if (p && typeof p.catch === 'function') {
        p.catch(() => {
          const retry = () => {
            voAudioEl?.removeEventListener('canplay', retry);
            if (voAudioEl && voObjectUrl) {
              try {
                voAudioEl.currentTime = opts.currentTime;
              } catch {
                /* ignore */
              }
              voAudioEl.play().catch(() => {
                startVoBufferFallback(opts.currentTime, opts.playbackRate, voVol);
              });
            }
          };
          voAudioEl?.addEventListener('canplay', retry);
        });
      }
    } catch {
      usedHtmlAudio = false;
    }
  }

  if (!usedHtmlAudio && voFallbackBuffer) {
    startVoBufferFallback(opts.currentTime, opts.playbackRate, voVol);
  }

  const bVol = opts.bgmVolume ?? bgmVolumeState;
  if (bgmAudioEl && bgmObjectUrl && bVol > 0.001) {
    bgmAudioEl.muted = false;
    bgmAudioEl.volume = Math.max(0, Math.min(1, bVol));
    if (bgmAudioEl.duration && Number.isFinite(bgmAudioEl.duration) && bgmAudioEl.duration > 0.1) {
      try {
        bgmAudioEl.currentTime = opts.currentTime % bgmAudioEl.duration;
      } catch {
        /* ignore */
      }
    }
    try {
      const bp = bgmAudioEl.play();
      if (bp && typeof bp.catch === 'function') bp.catch(() => {});
    } catch {
      /* ignore */
    }
  }
}

/** Pause all live audio sources (voiceover, BGM, and ringing SFX cues). */
export function pauseLiveAudioPlayback(): void {
  if (voAudioEl) {
    try {
      voAudioEl.pause();
    } catch {
      /* ignore */
    }
  }
  stopVoBufferFallback();
  if (bgmAudioEl) {
    try {
      bgmAudioEl.pause();
    } catch {
      /* ignore */
    }
  }
  stopAllLiveSfx();
}

/** Sync live audio playhead on user scrub / seek. */
export function seekLiveAudioPlayback(
  timeSec: number,
  sfxCues: SfxCue[],
  isPlaying: boolean,
  playbackRate = 1,
): void {
  resetLiveSfxPlaybackState(timeSec, sfxCues);

  if (voAudioEl && voObjectUrl) {
    if (Math.abs((voAudioEl.currentTime || 0) - timeSec) > 0.03) {
      try {
        voAudioEl.currentTime = Math.max(0, timeSec);
      } catch {
        /* ignore */
      }
    }
  } else if (isPlaying && voFallbackBuffer) {
    startVoBufferFallback(timeSec, playbackRate);
  }

  if (bgmAudioEl && bgmObjectUrl && bgmAudioEl.duration && Number.isFinite(bgmAudioEl.duration)) {
    try {
      bgmAudioEl.currentTime = Math.max(0, timeSec) % bgmAudioEl.duration;
    } catch {
      /* ignore */
    }
  }
}

/** Update live voiceover playback rate while playing or paused. */
export function setLivePlaybackRate(rate: number, currentTimeSec?: number, isPlaying?: boolean): void {
  if (voAudioEl) {
    voAudioEl.playbackRate = rate;
  }
  if (voBufferPlaying && voFallbackBuffer && isPlaying) {
    const nowT = getLiveVoiceoverTime() ?? currentTimeSec ?? 0;
    startVoBufferFallback(nowT, rate);
  }
}

/**
 * Authoritative hardware clock from the playing voiceover (in seconds),
 * or `null` when no voiceover is actively playing (so PreviewEngine uses rAF delta time).
 */
export function getLiveVoiceoverTime(): number | null {
  if (
    voAudioEl &&
    voObjectUrl &&
    !voAudioEl.paused &&
    !voAudioEl.ended &&
    voAudioEl.readyState >= 2
  ) {
    return voAudioEl.currentTime;
  }
  if (voBufferPlaying && liveAudioCtx && voFallbackBuffer) {
    const elapsed = (liveAudioCtx.currentTime - voBufferStartCtxTime) * voBufferRate;
    return Math.min(voFallbackBuffer.duration, voBufferStartOffset + Math.max(0, elapsed));
  }
  return null;
}

/** Diagnostic snapshot for UI & browser automated verification. */
export function getLiveAudioDiagnostics(): {
  hasVoiceoverSource: boolean;
  voiceoverPaused: boolean;
  voiceoverCurrentTime: number;
  voiceoverReadyState: number;
  hasBgmSource: boolean;
  audioContextState: string;
  activeSfxCount: number;
} {
  return {
    hasVoiceoverSource: Boolean(voObjectUrl || voFallbackBuffer),
    voiceoverPaused: voAudioEl && voObjectUrl ? voAudioEl.paused : !voBufferPlaying,
    voiceoverCurrentTime:
      voAudioEl && voObjectUrl ? voAudioEl.currentTime : getLiveVoiceoverTime() ?? 0,
    voiceoverReadyState: voAudioEl && voObjectUrl ? voAudioEl.readyState : voFallbackBuffer ? 4 : 0,
    hasBgmSource: Boolean(bgmObjectUrl),
    audioContextState: liveAudioCtx?.state ?? 'uninitialized',
    activeSfxCount: activeSfxSources.length,
  };
}
