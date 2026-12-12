/**
 * Script preset parser — the `[ID | ARCHETYPE | MOTION | TRANSITION | LABEL] body` format
 * used by IE-0007 / custom scripts in v3.6.1.
 */

import type { Clip, ClipMotion, ClipTransition } from '../types/project';
import { CLIP_MOTIONS, CLIP_TRANSITIONS } from '../types/project';

export interface ParsedScriptLine {
  id: string;
  isHybridVid: boolean;
  archetype: string;
  motion: ClipMotion;
  transition: ClipTransition;
  label: string;
  text: string;
}

const HEADER_RE = /^\[([^\]]+)\]\s*(.*)$/;
const NOISE_RE = /\[SRC-[^\]]+\]|\(SRC-[^)]+\)|\[pause[^\]]*\]/gi;

function clampMotion(raw: string, fallback: ClipMotion): ClipMotion {
  const v = (raw || '').toLowerCase();
  return (CLIP_MOTIONS as readonly string[]).includes(v) ? (v as ClipMotion) : fallback;
}

function clampTransition(raw: string, fallback: ClipTransition): ClipTransition {
  const v = (raw || '').toLowerCase();
  return (CLIP_TRANSITIONS as readonly string[]).includes(v) ? (v as ClipTransition) : fallback;
}

function defaultMotion(index: number): ClipMotion {
  return index % 3 === 0 ? 'zoom-out' : 'zoom-in';
}

function defaultTransition(archetype: string, motion: ClipMotion): ClipTransition {
  if (archetype === 'DIAGRAM' || motion === 'static-pop') return 'pop';
  if (archetype === 'SPLIT') return 'whip';
  return 'dissolve';
}

/**
 * Parse a multi-line script preset into clip descriptors.
 * Lines without a `[...]` header are treated as plain narration (auto IDs).
 */
export function parseScriptPreset(text: string): ParsedScriptLine[] {
  const lines = (text || '')
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);

  const parsed: ParsedScriptLine[] = [];

  lines.forEach((line, idx) => {
    const m = line.match(HEADER_RE);
    let id = `IMG-${String(idx + 1).padStart(3, '0')}`;
    let archetype = '';
    let motionRaw = '';
    let transitionRaw = '';
    let label = '';
    let body = line;

    if (m) {
      const parts = m[1].split('|').map((p) => p.trim());
      id = (parts[0] || id).toUpperCase();
      archetype = parts[1] || '';
      motionRaw = (parts[2] || '').toLowerCase();
      transitionRaw = (parts[3] || '').toLowerCase();
      label = parts[4] || '';
      body = m[2];
    }

    const isVid = id.startsWith('VID');
    if (!archetype) archetype = isVid ? 'VID-ACTION' : 'SCENE';
    const motion = clampMotion(motionRaw, defaultMotion(parsed.length));
    const transition = clampTransition(transitionRaw, defaultTransition(archetype, motion));
    if (!label) label = id;

    const clean = body.replace(NOISE_RE, ' ').replace(/\s+/g, ' ').trim();
    if (clean) {
      parsed.push({
        id,
        isHybridVid: isVid,
        archetype,
        text: clean,
        motion,
        transition,
        label,
      });
    }
  });

  return parsed;
}

/** Convert parsed lines into store-ready clips without timings. */
export function parsedLinesToClips(lines: ParsedScriptLine[]): Clip[] {
  return lines.map((l, i) => ({
    index: i + 1,
    id: l.id,
    isHybridVid: l.isHybridVid,
    archetype: l.archetype,
    text: l.text,
    motion: l.motion,
    transition: l.transition,
    label: l.label,
    start: 0,
    end: 5,
  }));
}

/** Format one clip back into a preset line (used by the script modal). */
export function formatClipPresetLine(clip: Clip): string {
  return `[${clip.id} | ${clip.archetype} | ${clip.motion} | ${clip.transition} | ${clip.label}] ${clip.text}`;
}

export function formatClipsAsPreset(clips: Clip[]): string {
  return clips.map(formatClipPresetLine).join('\n');
}
