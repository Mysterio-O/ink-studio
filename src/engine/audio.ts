/**
 * Voice-energy timeline analysis — ported from v3.6.1 index.html.
 * Pure functions: take data in, return data out (no store / DOM coupling).
 */

import type { Clip } from '../types/project';
import { round2 } from '../lib/format';

export interface WordTiming {
  word: string;
  start: number;
  end: number;
}

export interface CaptionChunk {
  start: number;
  end: number;
  words: WordTiming[];
}

export interface BreathPause {
  centerSec: number;
  durSec: number;
  startSec: number;
  endSec: number;
}

export interface WaveformEnvelope {
  /** RMS per analysis window. */
  rms: Float32Array;
  /** Cumulative voiced-energy units (used to map speech mass → time). */
  cumVoiced: Float32Array;
  silenceThreshold: number;
  breathPauses: BreathPause[];
  /** Seconds per RMS window. */
  winSec: number;
}

export interface CaptionedClip extends Clip {
  captionChunks: CaptionChunk[];
}

export const DEFAULT_RMS_WIN_SEC = 0.02;
export const DEFAULT_CAP_WORDS_PER_CHUNK = 6;
export const DEFAULT_TRAILING_SILENCE_SEC = 0.25;

export function countWordSyllables(word: string): number {
  const w = (word || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!w) return 1;
  if (/^\d+$/.test(w)) {
    if (w === '2015' || w === '2023' || w === '2024' || w === '2018' || w === '1975') return 4;
    if (w === '9000' || w === '8000' || w === '1000') return 3;
    return Math.max(2, w.length);
  }
  if (w.length <= 3) return 1;
  const cleaned = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '');
  const matches = cleaned.match(/[aeiouy]{1,2}/g);
  return matches ? Math.max(1, matches.length) : 1;
}

export function computeClipSyllables(text: string): number {
  const words = (text || '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 2;
  let sum = 0;
  for (const w of words) sum += countWordSyllables(w);
  return Math.max(2, sum);
}

/** Interpolate cumulative voiced energy at a given second. */
export function getCumVoicedAtSec(
  cumVoiced: Float32Array | null | undefined,
  winSec: number,
  sec: number,
): number {
  if (!cumVoiced || cumVoiced.length === 0) return sec;
  const idx = Math.max(0, Math.min(cumVoiced.length - 1, Math.floor(sec / winSec)));
  return cumVoiced[idx];
}

/** Invert cumulative voiced energy → time (binary search). */
export function searchSecForCumVoiced(
  cumVoiced: Float32Array | null | undefined,
  winSec: number,
  targetVal: number,
): number {
  const arr = cumVoiced;
  if (!arr || arr.length === 0) return 0;
  let lo = 0;
  let hi = arr.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] < targetVal) lo = mid + 1;
    else hi = mid;
  }
  return lo * winSec;
}

export interface ExtractEnvelopeOptions {
  winSec?: number;
  /** Minimum silence windows (inclusive) to count as a breath pause. */
  minPauseWindows?: number;
}

/**
 * Build RMS + cumulative voiced-energy envelope from mono channel data.
 * Ported from `extractAudioWaveformEnvelope` in v3.6.1.
 */
export function extractAudioWaveformEnvelope(
  channelData: Float32Array,
  sampleRate: number,
  options: ExtractEnvelopeOptions = {},
): WaveformEnvelope {
  const winSec = options.winSec ?? DEFAULT_RMS_WIN_SEC;
  const minPauseWindows = options.minPauseWindows ?? 7;
  const winSamples = Math.max(1, Math.floor(sampleRate * winSec));
  const numWins = Math.floor(channelData.length / winSamples);
  const rms = new Float32Array(numWins);

  let sumAll = 0;
  for (let w = 0; w < numWins; w++) {
    let sum = 0;
    const offset = w * winSamples;
    for (let j = 0; j < winSamples; j++) {
      const v = channelData[offset + j];
      sum += v * v;
    }
    const val = Math.sqrt(sum / winSamples);
    rms[w] = val;
    sumAll += val;
  }
  const meanRms = sumAll / Math.max(1, numWins);
  const thresh = Math.max(0.011, meanRms * 0.25);

  const cumV = new Float32Array(numWins);
  let acc = 0;
  for (let w = 0; w < numWins; w++) {
    acc += rms[w] >= thresh ? 1.0 : 0.04;
    cumV[w] = acc;
  }

  const pauses: BreathPause[] = [];
  let st: number | null = null;
  for (let w = 0; w < numWins; w++) {
    const isSilent = rms[w] < thresh;
    if (isSilent && st === null) {
      st = w;
    } else if (!isSilent && st !== null) {
      if (w - st >= minPauseWindows) {
        pauses.push({
          centerSec: (st + w) * 0.5 * winSec,
          durSec: (w - st) * winSec,
          startSec: st * winSec,
          endSec: w * winSec,
        });
      }
      st = null;
    }
  }

  return { rms, cumVoiced: cumV, silenceThreshold: thresh, breathPauses: pauses, winSec };
}

export interface BuildCaptionOptions {
  wordsPerChunk?: number;
  trailingSilenceSec?: number;
  cumVoiced?: Float32Array | null;
  winSec?: number;
  /** Exact decoded audio buffer duration (avoids winSec floor truncation). */
  exactDurationSec?: number;
}

/**
 * Split clip text into timed caption chunks.
 * Uses voice-energy mapping when available, else syllable-weighted linear timing.
 */
export function buildPhraseChunksForClip(
  clip: Clip,
  options: BuildCaptionOptions = {},
): CaptionChunk[] {
  const words = (clip.text || '').split(/\s+/).filter(Boolean);
  const maxW = options.wordsPerChunk ?? DEFAULT_CAP_WORDS_PER_CHUNK;
  const chunks: string[][] = [];
  for (let i = 0; i < words.length; i += maxW) {
    chunks.push(words.slice(i, i + maxW));
  }
  if (chunks.length === 0) chunks.push(['']);

  const wordSyllables = words.map((w) => countWordSyllables(w));
  const totalClipSyl = wordSyllables.reduce((a, b) => a + b, 0) || 1;
  const cumVoiced = options.cumVoiced ?? null;
  const winSec = options.winSec ?? DEFAULT_RMS_WIN_SEC;

  if (cumVoiced && cumVoiced.length > 0) {
    const baseV = getCumVoicedAtSec(cumVoiced, winSec, clip.start);
    const endV = getCumVoicedAtSec(cumVoiced, winSec, clip.end);
    const totV = Math.max(0.1, endV - baseV);

    let accSyl = 0;
    let wordIdx = 0;
    return chunks.map((chunkWords) => {
      const wordTimings = chunkWords.map((w) => {
        const sy = wordSyllables[wordIdx++] || 1;
        const wStart = searchSecForCumVoiced(cumVoiced, winSec, baseV + totV * (accSyl / totalClipSyl));
        accSyl += sy;
        const wEnd = searchSecForCumVoiced(cumVoiced, winSec, baseV + totV * (accSyl / totalClipSyl));
        return { word: w, start: wStart, end: Math.max(wStart + 0.06, wEnd) };
      });
      return {
        start: wordTimings[0].start,
        end: wordTimings[wordTimings.length - 1].end,
        words: wordTimings,
      };
    });
  }

  const clipDur = Math.max(0.2, clip.end - clip.start);
  const trim = Math.min(options.trailingSilenceSec ?? DEFAULT_TRAILING_SILENCE_SEC, clipDur * 0.22);
  const activeDur = Math.max(0.2, clipDur - trim);

  let accSyl = 0;
  let wordIdx = 0;
  return chunks.map((chunkWords) => {
    const wordTimings = chunkWords.map((w) => {
      const sy = wordSyllables[wordIdx++] || 1;
      const wStart = clip.start + activeDur * (accSyl / totalClipSyl);
      accSyl += sy;
      const wEnd = clip.start + activeDur * (accSyl / totalClipSyl);
      return { word: w, start: wStart, end: Math.max(wStart + 0.06, wEnd) };
    });
    return {
      start: wordTimings[0].start,
      end: wordTimings[wordTimings.length - 1].end,
      words: wordTimings,
    };
  });
}

/** Attach captionChunks to every clip (returns new array). */
export function rebuildAllCaptions(
  clips: Clip[],
  options: BuildCaptionOptions = {},
): CaptionedClip[] {
  return clips.map((c) => ({
    ...c,
    captionChunks: buildPhraseChunksForClip(c, options),
  }));
}

/**
 * Redistribute clip boundaries proportionally by spoken syllable count.
 * Ported from `syncClipsByWordWeight`.
 */
export function syncClipsByWordWeight(
  clips: Clip[],
  targetDuration: number,
  options: BuildCaptionOptions = {},
): CaptionedClip[] {
  const totalDuration = Math.max(5, Number(targetDuration) || 640);
  const weights = clips.map((c) => computeClipSyllables(c.text));
  const totalW = weights.reduce((a, b) => a + b, 0) || 1;

  let cursor = 0;
  return clips.map((c, idx) => {
    const dur = totalDuration * (weights[idx] / totalW);
    const start = round2(cursor);
    const end = idx === clips.length - 1 ? totalDuration : round2(cursor + dur);
    cursor = end;
    const next: CaptionedClip = { ...c, start, end, captionChunks: [] };
    next.captionChunks = buildPhraseChunksForClip(next, options);
    return next;
  });
}

export interface SnapCutsResult {
  clips: CaptionedClip[];
  totalDuration: number;
  mode: 'voice-energy' | 'syllable-weight';
}

/**
 * Align clip cuts to the global cumulative voiced-energy envelope, snapping
 * into breath pauses when available. Falls back to syllable weighting.
 * Ported from `snapCutsToAudioWaveform`.
 */
export function snapCutsToAudioWaveform(
  clips: Clip[],
  envelope: WaveformEnvelope | null,
  options: BuildCaptionOptions = {},
): SnapCutsResult {
  if (!envelope || !envelope.cumVoiced || clips.length < 2) {
    const totalDuration = clips.length > 0 ? clips[clips.length - 1].end : 0;
    return {
      clips: syncClipsByWordWeight(clips, Math.max(5, totalDuration), options),
      totalDuration: Math.max(5, totalDuration),
      mode: 'syllable-weight',
    };
  }

  const totalDuration = round2(
    options.exactDurationSec && Number.isFinite(options.exactDurationSec) && options.exactDurationSec > 0
      ? options.exactDurationSec
      : envelope.winSec * envelope.cumVoiced.length,
  );
  const syls = clips.map((c) => computeClipSyllables(c.text));
  const totalSyl = syls.reduce((a, b) => a + b, 0) || 1;
  const totalVoiced = envelope.cumVoiced[envelope.cumVoiced.length - 1] || 1;

  const winSec = envelope.winSec;
  let cumSyl = 0;
  let currentStartSec = 0.0;
  const out: CaptionedClip[] = [];

  for (let i = 0; i < clips.length - 1; i++) {
    const start = currentStartSec;
    cumSyl += syls[i];

    const globalTargetVoiced = totalVoiced * (cumSyl / totalSyl);
    const approxSec = searchSecForCumVoiced(envelope.cumVoiced, winSec, globalTargetVoiced);

    const endsWithPunct = /[.!?;:—,\-]["'\)\]]*$/.test((clips[i].text || '').trim());
    const searchRadius = endsWithPunct ? 0.48 : 0.24;

    const minAllowed = currentStartSec + 1.1;
    const maxAllowed = totalDuration - (clips.length - 1 - i) * 0.9;
    const cands = envelope.breathPauses.filter(
      (p) =>
        p.centerSec >= minAllowed &&
        p.centerSec <= maxAllowed &&
        Math.abs(p.centerSec - approxSec) <= searchRadius,
    );

    let snappedEnd = approxSec;
    if (cands.length > 0) {
      let bestP = cands[0];
      let bestScore = -Infinity;
      for (const p of cands) {
        const score = Math.min(0.45, p.durSec) - 0.65 * Math.abs(p.centerSec - approxSec);
        if (score > bestScore) {
          bestScore = score;
          bestP = p;
        }
      }
      const cutPoint = bestP.startSec + bestP.durSec * 0.65;
      snappedEnd = round2(Math.max(minAllowed, Math.min(maxAllowed, cutPoint)));
    } else {
      snappedEnd = round2(Math.max(minAllowed, Math.min(maxAllowed, approxSec)));
    }

    const next: CaptionedClip = { ...clips[i], start, end: snappedEnd, captionChunks: [] };
    next.captionChunks = buildPhraseChunksForClip(next, { ...options, cumVoiced: envelope.cumVoiced, winSec });
    out.push(next);
    currentStartSec = snappedEnd;
  }

  const last = clips[clips.length - 1];
  const lastOut: CaptionedClip = {
    ...last,
    start: currentStartSec,
    end: totalDuration,
    captionChunks: [],
  };
  lastOut.captionChunks = buildPhraseChunksForClip(lastOut, {
    ...options,
    cumVoiced: envelope.cumVoiced,
    winSec,
  });
  out.push(lastOut);

  return { clips: out, totalDuration, mode: 'voice-energy' };
}

export interface SrtEntry {
  start: number;
  end: number;
  text: string;
}

/** Parse SRT blocks into timed text entries. */
export function parseSrtEntries(srtText: string): SrtEntry[] {
  const blocks = srtText.trim().split(/\r?\n\r?\n+/);
  const entries: SrtEntry[] = [];
  const timeRe =
    /(\d{1,2}):(\d{2}):(\d{2})[,.](\d{3})\s*-->\s*(\d{1,2}):(\d{2}):(\d{2})[,.](\d{3})/;

  for (const b of blocks) {
    const lines = b.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(timeRe);
      if (m) {
        const st = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000;
        const en = Number(m[5]) * 3600 + Number(m[6]) * 60 + Number(m[7]) + Number(m[8]) / 1000;
        const txt = lines
          .slice(i + 1)
          .join(' ')
          .replace(/<[^>]+>/g, '')
          .trim();
        if (txt) entries.push({ start: st, end: en, text: txt });
        break;
      }
    }
  }
  return entries;
}

/**
 * Re-time clips from imported SRT entries (1:1 when counts match, else word-weighted).
 * Ported from `parseAndSyncFromImportedSrt` (data half).
 */
export function syncClipsFromSrt(
  clips: Clip[],
  srtText: string,
  totalDuration: number,
  options: BuildCaptionOptions = {},
): CaptionedClip[] {
  const entries = parseSrtEntries(srtText);
  if (entries.length === 0) return rebuildAllCaptions(clips, options);

  if (entries.length === clips.length) {
    return clips.map((c, i) => {
      const start = round2(entries[i].start);
      const end = round2(i < entries.length - 1 ? entries[i + 1].start : entries[i].end);
      const next: CaptionedClip = { ...c, start, end, captionChunks: [] };
      next.captionChunks = buildPhraseChunksForClip(next, options);
      return next;
    });
  }

  const timedWords: WordTiming[] = [];
  for (const e of entries) {
    const ws = e.text.split(/\s+/).filter(Boolean);
    const d = Math.max(0.05, (e.end - e.start) / Math.max(1, ws.length));
    ws.forEach((w, idx) => {
      timedWords.push({ word: w, start: e.start + idx * d, end: e.start + (idx + 1) * d });
    });
  }

  if (timedWords.length <= 10) return rebuildAllCaptions(clips, options);

  const totalScriptWords =
    clips.reduce((acc, c) => acc + c.text.split(/\s+/).filter(Boolean).length, 0) || 1;
  let accW = 0;
  let curStart = 0;
  return clips.map((c, idx) => {
    const cw = c.text.split(/\s+/).filter(Boolean).length;
    const start = curStart;
    accW += cw;
    const targetIdx = Math.min(
      timedWords.length - 1,
      Math.floor((accW / totalScriptWords) * timedWords.length),
    );
    const end =
      idx === clips.length - 1 ? totalDuration : round2(timedWords[targetIdx].end);
    curStart = end;
    const next: CaptionedClip = { ...c, start, end, captionChunks: [] };
    next.captionChunks = buildPhraseChunksForClip(next, options);
    return next;
  });
}

/** Extract IMG-### / VID-### / CODE-## / HOST-## canonical id from a filename or clip id. */
export function extractCanonicalMediaId(nameOrId: string | null | undefined): string | null {
  if (!nameOrId) return null;
  const base = String(nameOrId).replace(/\.[^.]+$/, '').trim();
  const m = base.match(
    /(?:^|[^a-zA-Z0-9])(IMG|VID|CODE|HOST)[-_\.\s]*0*(\d+)([A-Za-z]?)(?=$|[^a-zA-Z0-9])/i,
  );
  if (m) {
    const prefix = m[1].toUpperCase();
    const padWidth = prefix === 'CODE' || prefix === 'HOST' ? 2 : 3;
    const num = String(parseInt(m[2], 10)).padStart(padWidth, '0');
    const suffix = (m[3] || '').toUpperCase();
    return `${prefix}-${num}${suffix}`;
  }
  return null;
}
