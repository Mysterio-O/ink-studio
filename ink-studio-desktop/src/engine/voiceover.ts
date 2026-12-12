/**
 * Voiceover pipeline — decode audio, extract envelope, snap cuts,
 * and retain an in-memory Blob for pitch-preserved live <audio> playback.
 */

import {
  extractAudioWaveformEnvelope,
  snapCutsToAudioWaveform,
  rebuildAllCaptions,
  type WaveformEnvelope,
  type CaptionedClip,
} from './audio';
import type { Clip } from '../types/project';

export interface VoiceoverLoadResult {
  buffer: AudioBuffer;
  blob: Blob;
  envelope: WaveformEnvelope;
  durationSec: number;
  breathPauseCount: number;
}

/** Decode a File/Blob into an AudioBuffer + analysis envelope + in-memory playback Blob. */
export async function loadVoiceoverFile(
  file: File | Blob,
  AudioCtor?: typeof AudioContext,
): Promise<VoiceoverLoadResult> {
  const Ctor =
    AudioCtor ??
    ((globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext })
      .AudioContext ??
      (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext);
  if (!Ctor) throw new Error('AudioContext is not available');

  const arr = await file.arrayBuffer();
  const mimeType = ('type' in file && file.type) ? file.type : 'audio/mpeg';
  const blob = new Blob([arr.slice(0)], { type: mimeType });

  const actx = new Ctor();
  try {
    const buffer = await actx.decodeAudioData(arr.slice(0));
    const ch0 = buffer.getChannelData(0);
    const envelope = extractAudioWaveformEnvelope(ch0, buffer.sampleRate);
    return {
      buffer,
      blob,
      envelope,
      durationSec: buffer.duration,
      breathPauseCount: envelope.breathPauses.length,
    };
  } finally {
    await actx.close().catch(() => {});
  }
}

/** Fetch a desktop local media URL (`ink-media://...`) and decode as voiceover. */
export async function loadVoiceoverFromUrl(
  url: string,
  mimeType = 'audio/mpeg',
  AudioCtor?: typeof AudioContext,
): Promise<VoiceoverLoadResult> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to read audio (${res.status})`);
  const blob = await res.blob();
  const typedBlob = blob.type ? blob : new Blob([blob], { type: mimeType });
  return loadVoiceoverFile(typedBlob, AudioCtor);
}

/** Decode a BGM File/Blob into an AudioBuffer + in-memory playback Blob. */
export async function loadBgmFile(
  file: File | Blob,
  AudioCtor?: typeof AudioContext,
): Promise<{ buffer: AudioBuffer; blob: Blob; durationSec: number }> {
  const Ctor =
    AudioCtor ??
    ((globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext })
      .AudioContext ??
      (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext);
  if (!Ctor) throw new Error('AudioContext is not available');

  const arr = await file.arrayBuffer();
  const mimeType = ('type' in file && file.type) ? file.type : 'audio/mpeg';
  const blob = new Blob([arr.slice(0)], { type: mimeType });

  const actx = new Ctor();
  try {
    const buffer = await actx.decodeAudioData(arr.slice(0));
    return {
      buffer,
      blob,
      durationSec: buffer.duration,
    };
  } finally {
    await actx.close().catch(() => {});
  }
}

/** Fetch a desktop local media URL (`ink-media://...`) and decode as BGM. */
export async function loadBgmFromUrl(
  url: string,
  mimeType = 'audio/mpeg',
  AudioCtor?: typeof AudioContext,
): Promise<{ buffer: AudioBuffer; blob: Blob; durationSec: number }> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to read BGM (${res.status})`);
  const blob = await res.blob();
  const typedBlob = blob.type ? blob : new Blob([blob], { type: mimeType });
  return loadBgmFile(typedBlob, AudioCtor);
}

/**
 * Snap clip cuts to the voice energy envelope (or syllable-weight fallback).
 * Uses exact `durationSec` when available so trailing sub-window audio isn't clipped.
 * Returns new clips + captions (does not mutate).
 */
export function applyVoiceSnap(
  clips: Clip[],
  envelope: WaveformEnvelope | null,
  exactDurationSec?: number,
): { clips: CaptionedClip[]; totalDuration: number; mode: 'voice-energy' | 'syllable-weight' } {
  const result = snapCutsToAudioWaveform(clips, envelope, {
    exactDurationSec,
  });
  return {
    clips: rebuildAllCaptions(result.clips, {
      cumVoiced: envelope?.cumVoiced,
      winSec: envelope?.winSec,
    }),
    totalDuration: result.totalDuration,
    mode: result.mode,
  };
}

/** Simple RMS peak summary for UI (0–1). */
export function envelopePeak(envelope: WaveformEnvelope): number {
  let max = 0;
  for (let i = 0; i < envelope.rms.length; i++) {
    if (envelope.rms[i] > max) max = envelope.rms[i];
  }
  return max;
}

/** Downsample envelope to N bars for a mini waveform display (0–1 each). */
export function waveformBars(envelope: WaveformEnvelope, barCount = 64): number[] {
  const n = Math.max(1, barCount);
  const out: number[] = [];
  const peak = Math.max(1e-6, envelopePeak(envelope));
  const step = Math.max(1, Math.floor(envelope.rms.length / n));
  for (let i = 0; i < n; i++) {
    let sum = 0;
    const start = i * step;
    const end = Math.min(envelope.rms.length, start + step);
    for (let j = start; j < end; j++) sum += envelope.rms[j];
    const avg = end > start ? sum / (end - start) : 0;
    out.push(Math.min(1, avg / peak));
  }
  return out;
}
