import type { Clip, Overlay, SfxCue } from '../types/project';
import { makeSfxCue } from './sfxLibrary';

export interface SfxAutoPlanOptions {
  minSpacingSec?: number;
  includeKeywords?: boolean;
  replaceExisting?: boolean;
}

export interface SfxAutoPlanResult {
  cues: SfxCue[];
  addedCount: number;
}

const OVERLAY_SFX: Record<string, { file: string; volumeDb: number }> = {
  chapter: { file: 'whoosh_heavy.wav', volumeDb: -16 },
  callout: { file: 'marker_sweep.wav', volumeDb: -17 },
  compare: { file: 'alert_low.wav', volumeDb: -18 },
  source: { file: 'paper_flip_2.wav', volumeDb: -19 },
  stat: { file: 'tick_counter_1.wav', volumeDb: -19 },
  'stat-row': { file: 'tick_counter_1.wav', volumeDb: -19 },
  dateline: { file: 'whoosh_soft_2.wav', volumeDb: -18 },
  'timeline-pin': { file: 'whoosh_soft_2.wav', volumeDb: -18 },
};

const KEYWORD_RULES: Array<{ re: RegExp; file: string; volumeDb: number; reason: string }> = [
  {
    re: /\b(dollar|dollars|million|billion|price|cost|cash|money|profit)\b/i,
    file: 'cash_cha_ching.wav',
    volumeDb: -18,
    reason: 'Auto keyword: financial emphasis',
  },
  {
    re: /\b(boom|explosion|crash|shocking|massive|shatter)\b/i,
    file: 'boom_impact.wav',
    volumeDb: -18,
    reason: 'Auto keyword: impact emphasis',
  },
  {
    re: /\b(secret|mystery|twist|hidden|actually|truth)\b/i,
    file: 'sub_drop.wav',
    volumeDb: -18,
    reason: 'Auto keyword: dramatic reveal',
  },
  {
    re: /\b(wait|countdown|clock|century|decade)\b/i,
    file: 'tick_counter_2.wav',
    volumeDb: -20,
    reason: 'Auto keyword: time beat',
  },
];

function findWordTimeInClip(clip: Clip, re: RegExp): number {
  for (const ch of clip.captionChunks ?? []) {
    for (const w of ch.words) {
      if (re.test(w.word)) {
        return Math.max(clip.start, Math.min(clip.end - 0.1, w.start));
      }
    }
  }
  return clip.start + Math.min(0.6, Math.max(0.15, (clip.end - clip.start) * 0.35));
}

function canPlaceAt(
  t: number,
  placedTimes: number[],
  protectedTimes: number[],
  minSpacingSec: number,
): boolean {
  for (const pt of protectedTimes) {
    if (Math.abs(t - pt) < 1.0) return false;
  }
  for (const existing of placedTimes) {
    if (Math.abs(t - existing) < minSpacingSec) return false;
  }
  return true;
}

/**
 * Generate balanced editorial SFX cues from GFX overlays, scene transitions/archetypes,
 * and spoken emphasis keywords while avoiding crowding or colliding with UI-protected cues.
 */
export function autoPlanSfxCues(
  clips: Clip[],
  overlays: Overlay[],
  existingCues: SfxCue[],
  options: SfxAutoPlanOptions = {},
): SfxAutoPlanResult {
  const minSpacingSec = Math.max(0.8, options.minSpacingSec ?? 2.2);
  const includeKeywords = options.includeKeywords !== false;
  const replaceExisting = Boolean(options.replaceExisting);

  const kept = replaceExisting
    ? existingCues.filter((c) => /subscribe|bell|endscreen/i.test(c.file))
    : existingCues.map((c) => ({ ...c }));

  const protectedTimes = kept
    .filter((c) => /subscribe|bell|endscreen/i.test(c.file))
    .map((c) => Math.max(0, (Number(c.time) || 0) + (Number(c.offsetSec) || 0)));

  const occupiedTimes = kept.map((c) =>
    Math.max(0, (Number(c.time) || 0) + (Number(c.offsetSec) || 0)),
  );

  const additions: SfxCue[] = [];
  let seq = 1;
  const nextId = () => `SFX-AUTO-${String(seq++).padStart(3, '0')}`;

  // 1. High-priority GFX overlay entrances
  for (const ov of overlays) {
    if (ov.enabled === false) continue;
    const t = Math.max(0, (Number(ov.start) || 0) + (Number(ov.offsetSec) || 0));
    if (!canPlaceAt(t, occupiedTimes, protectedTimes, minSpacingSec)) continue;
    const mapped = OVERLAY_SFX[ov.type] ?? { file: 'ui_pop_2.wav', volumeDb: -18 };
    additions.push(
      makeSfxCue(nextId(), mapped.file, t, {
        clipId: ov.clipId || '',
        volumeDb: mapped.volumeDb,
        reason: `Auto GFX (${ov.type})`,
      }),
    );
    occupiedTimes.push(t);
  }

  // 2. Scene transitions & archetypes
  for (let i = 0; i < clips.length; i++) {
    const c = clips[i];
    const t = Math.max(0, Number(c.start) || 0);
    if (i === 0 && t < 0.05) continue;

    let candidate: { file: string; volumeDb: number; reason: string } | null = null;
    const arch = (c.archetype || '').toUpperCase();
    const idUpper = (c.id || '').toUpperCase();

    if (idUpper.startsWith('HOST-') || arch.includes('HOST')) {
      candidate = { file: 'whoosh_soft_1.wav', volumeDb: -18, reason: 'Auto host entrance' };
    } else if (arch.includes('DEBATE') || arch.includes('CARD')) {
      candidate = { file: 'ui_pop_1.wav', volumeDb: -18, reason: 'Auto debate card' };
    } else if (arch.includes('ARCHIVE') || arch.includes('PHOTO') || arch.includes('DOCUMENT')) {
      candidate = { file: 'camera_shutter.wav', volumeDb: -19, reason: 'Auto archival frame' };
    } else if (c.transition === 'whip' || c.transition === 'zoom-through') {
      candidate = { file: 'whoosh_heavy.wav', volumeDb: -17, reason: `Auto transition (${c.transition})` };
    } else if (
      c.transition === 'slide-left' ||
      c.transition === 'slide-right' ||
      c.transition === 'slide-up'
    ) {
      candidate = { file: 'whoosh_soft_2.wav', volumeDb: -19, reason: `Auto transition (${c.transition})` };
    } else if (c.transition === 'pop' || c.transition === 'flash') {
      candidate = { file: 'ui_pop_2.wav', volumeDb: -18, reason: `Auto transition (${c.transition})` };
    } else if (c.transition === 'glitch') {
      candidate = { file: 'rewind_tape.wav', volumeDb: -18, reason: 'Auto transition (glitch)' };
    }

    if (candidate && canPlaceAt(t, occupiedTimes, protectedTimes, minSpacingSec)) {
      additions.push(
        makeSfxCue(nextId(), candidate.file, t, {
          clipId: c.id,
          volumeDb: candidate.volumeDb,
          reason: candidate.reason,
        }),
      );
      occupiedTimes.push(t);
    }
  }

  // 3. Spoken keyword sweet-spots
  if (includeKeywords) {
    for (const c of clips) {
      for (const rule of KEYWORD_RULES) {
        if (!rule.re.test(c.text || '')) continue;
        const t = findWordTimeInClip(c, rule.re);
        if (canPlaceAt(t, occupiedTimes, protectedTimes, minSpacingSec)) {
          additions.push(
            makeSfxCue(nextId(), rule.file, t, {
              clipId: c.id,
              volumeDb: rule.volumeDb,
              reason: rule.reason,
            }),
          );
          occupiedTimes.push(t);
          break;
        }
      }
    }
  }

  const combined = [...kept, ...additions].sort(
    (a, b) => (a.time + (a.offsetSec || 0)) - (b.time + (b.offsetSec || 0)),
  );
  return { cues: combined, addedCount: additions.length };
}
