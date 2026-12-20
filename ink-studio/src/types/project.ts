/**
 * Studio project JSON schema — the on-disk contract shared by save/load in v3.6.1.
 * Types mirror `btnSaveProjectJson` / `inputLoadProjectJson` in the original editor.
 */

import type { Keyframe } from '../engine/keyframes';
import type { CaptionChunk } from '../engine/audio';

export const STUDIO_VERSION = '3.6.1';

export const CLIP_MOTIONS = ['zoom-in', 'zoom-out', 'pan-right', 'pan-left', 'static-pop'] as const;
export type ClipMotion = (typeof CLIP_MOTIONS)[number];

export const CLIP_TRANSITIONS = [
  'cut',
  'dissolve',
  'whip',
  'pop',
  'dip-black',
  'slide-left',
  'slide-right',
  'slide-up',
  'wipe',
  'blur-dissolve',
  'zoom-through',
  'flash',
  'glitch',
] as const;
export type ClipTransition = (typeof CLIP_TRANSITIONS)[number];

/** Built-in transition durations (seconds) used as UI defaults. */
export const TRANSITION_DEFAULT_DURATIONS: Record<ClipTransition, number> = {
  cut: 0,
  dissolve: 0.35,
  whip: 0.22,
  pop: 0.18,
  'dip-black': 0.28,
  'slide-left': 0.32,
  'slide-right': 0.32,
  'slide-up': 0.32,
  wipe: 0.38,
  'blur-dissolve': 0.45,
  'zoom-through': 0.4,
  flash: 0.16,
  glitch: 0.24,
};

export const OVERLAY_TYPES = [
  'stat',
  'dateline',
  'chapter',
  'source',
  'callout',
  'compare',
  'lower-third',
  'quote',
  'bullets',
  'stat-row',
  'logo-bug',
  'progress',
  'countdown',
  'timeline-pin',
] as const;
export type OverlayType = (typeof OVERLAY_TYPES)[number];

export const OVERLAY_POSITIONS = ['top-left', 'top-right', 'lower-left', 'center'] as const;
export type OverlayPosition = (typeof OVERLAY_POSITIONS)[number];

export const OVERLAY_ACCENTS = ['gold', 'red', 'emerald', 'cyan'] as const;
export type OverlayAccent = (typeof OVERLAY_ACCENTS)[number];

export const OVERLAY_THEMES = ['dark', 'parchment'] as const;
export type OverlayTheme = (typeof OVERLAY_THEMES)[number];

export const GFX_CARD_SHAPES = [
  'rounded-rect',
  'pill',
  'circle',
  'banner',
  'notched',
  'glass',
  'outline',
  'stamp',
] as const;
export type GfxCardShape = (typeof GFX_CARD_SHAPES)[number];

export const GFX_CARD_ANIMS = [
  'none',
  'fade',
  'slide-up',
  'slide-down',
  'slide-left',
  'slide-right',
  'pop-spring',
  'wipe-left',
  'wipe-up',
  'drop-zoom',
  'flip-x',
  'flip-y',
  'glitch-snap',
] as const;
export type GfxCardAnim = (typeof GFX_CARD_ANIMS)[number];

export const GFX_INNER_ANIMS = [
  'none',
  'stagger-slide',
  'stagger-pop',
  'mask-wipe',
  'typewriter',
  'counter-roll',
] as const;
export type GfxInnerAnim = (typeof GFX_INNER_ANIMS)[number];

export const GFX_INNER_EXIT_MODES = ['reverse-stagger', 'with-card'] as const;
export type GfxInnerExitMode = (typeof GFX_INNER_EXIT_MODES)[number];

export interface OverlayAnimation {
  entry?: GfxCardAnim;
  exit?: GfxCardAnim;
  inner?: GfxInnerAnim;
  innerExit?: GfxInnerExitMode;
  inDur?: number;
  outDur?: number;
  stagger?: number;
}

export const ASPECT_RATIOS = ['16:9', '9:16'] as const;
export type AspectRatio = (typeof ASPECT_RATIOS)[number];

export interface Clip {
  index: number;
  id: string;
  isHybridVid: boolean;
  archetype: string;
  text: string;
  motion: ClipMotion;
  transition: ClipTransition;
  /** Per-clip transition length in seconds. Falls back to global transDuration when null/undefined. */
  transDur?: number | null;
  label: string;
  start: number;
  end: number;
  /** When true (and ≥2 keys), keyframes override preset Ken Burns motion. */
  useKeyframes?: boolean;
  keyframes?: Keyframe[];
  /** Bound media filename (for resume / re-link). */
  mediaName?: string | null;
  /** Optional explicit asset filename from generator JSON (e.g. CODE-01 mp4). */
  assetFile?: string;
  /** Computed timed phrase chunks for karaoke/documentary captions (runtime-only, not serialized). */
  captionChunks?: CaptionChunk[];
  /** Optional free-form description from AI/preset generation. Not always persisted. */
  motionRaw?: string;
}

export interface SfxCue {
  id: string;
  file: string;
  clipId: string;
  time: number;
  offsetSec: number;
  volumeDb: number;
  enabled: boolean;
  reason: string;
}

export interface Overlay {
  id: string;
  type: OverlayType;
  title: string;
  subtitle: string;
  badge: string;
  position: OverlayPosition;
  accent: OverlayAccent;
  theme: OverlayTheme;
  clipId: string;
  start: number;
  duration: number;
  offsetSec: number;
  enabled: boolean;
  /** Card shape (visual chrome). */
  shape?: GfxCardShape;
  /** Theme id from gfxThemes (built-in or custom). */
  themeId?: string;
  /** Per-overlay color overrides. */
  colors?: {
    bg?: string;
    text?: string;
    accent?: string;
    border?: string;
  };
  /** Entry, exit, and staggered inner-element animation configuration. */
  anim?: OverlayAnimation;
  /** Normalized 0–1 free-transform geometry (overrides `position` when set). */
  x?: number;
  y?: number;
  w?: number;
  h?: number;
}

export interface StudioProject {
  studioVersion: string;
  episodeId: string;
  episodeTitle: string;
  aspectRatio: AspectRatio;
  totalDuration: number;
  captionOffsetSec: number;
  trailingSilenceSec: number;
  clips: Clip[];
  sfxCues: SfxCue[];
  overlays: Overlay[];
  /** Custom GFX themes embedded in the project (portable). */
  customThemes?: import('../engine/gfxThemes').GfxTheme[];
}

export class ProjectParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProjectParseError';
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function num(v: unknown, fallback: number): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

function bool(v: unknown, fallback = false): boolean {
  return typeof v === 'boolean' ? v : fallback;
}

function oneOf<T extends string>(v: unknown, allowed: readonly T[], fallback: T): T {
  return typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
}

export function normalizeClip(raw: unknown, fallbackIndex: number): Clip {
  if (!isRecord(raw)) throw new ProjectParseError(`clip[${fallbackIndex}] is not an object`);
  const index = num(raw.index, fallbackIndex);
  const isHybridVid = bool(raw.isHybridVid, String(raw.id ?? '').startsWith('VID-'));
  const id = str(raw.id, `${isHybridVid ? 'VID' : 'IMG'}-${String(index).padStart(3, '0')}`);
  const start = num(raw.start, 0);
  const end = num(raw.end, start + 1);
  return {
    index,
    id,
    isHybridVid,
    archetype: str(raw.archetype, 'SCENE'),
    text: str(raw.text),
    motion: oneOf(raw.motion, CLIP_MOTIONS, 'zoom-in'),
    transition: oneOf(raw.transition, CLIP_TRANSITIONS, 'cut'),
    transDur:
      raw.transDur === undefined || raw.transDur === null
        ? null
        : num(raw.transDur, 0),
    label: str(raw.label) || str(raw.section) || str(raw.chapter),
    start,
    end,
    useKeyframes: bool(raw.useKeyframes, false),
    keyframes: Array.isArray(raw.keyframes)
      ? (raw.keyframes as Keyframe[]).map((k, i) => ({
          id: str(k.id, `kf-${i}`),
          t: num(k.t, 0),
          easing: k.easing ?? 'ease-in-out',
          props: (k.props ?? {}) as Keyframe['props'],
        }))
      : [],
    mediaName: typeof raw.mediaName === 'string' ? raw.mediaName : null,
    ...(typeof raw.assetFile === 'string' && raw.assetFile.trim()
      ? { assetFile: raw.assetFile.trim() }
      : {}),
    ...(typeof raw.motionRaw === 'string' ? { motionRaw: raw.motionRaw } : {}),
  };
}

export function normalizeSfxCue(raw: unknown, fallbackIndex: number): SfxCue {
  if (!isRecord(raw)) throw new ProjectParseError(`sfxCues[${fallbackIndex}] is not an object`);
  return {
    id: str(raw.id, `SFX-${String(fallbackIndex + 1).padStart(3, '0')}`),
    file: str(raw.file),
    clipId: str(raw.clipId),
    time: num(raw.time, 0),
    offsetSec: num(raw.offsetSec, 0),
    volumeDb: num(raw.volumeDb, -18),
    enabled: bool(raw.enabled, true),
    reason: str(raw.reason),
  };
}

/** Legacy v3.6.1/generator `style` names mapped onto the canonical overlay types. */
const LEGACY_OVERLAY_STYLE_MAP: Record<string, OverlayType> = {
  location_stamp: 'dateline',
  location: 'dateline',
  date_line: 'dateline',
  lower_third: 'lower-third',
  stat_row: 'stat-row',
  logo_bug: 'logo-bug',
  timeline: 'timeline-pin',
  timeline_pin: 'timeline-pin',
};

function resolveOverlayType(raw: Record<string, unknown>): OverlayType {
  const declared = typeof raw.type === 'string' ? raw.type : typeof raw.style === 'string' ? raw.style : '';
  if ((OVERLAY_TYPES as readonly string[]).includes(declared)) return declared as OverlayType;
  const mapped = LEGACY_OVERLAY_STYLE_MAP[declared.replace(/-/g, '_')] ?? LEGACY_OVERLAY_STYLE_MAP[declared];
  return mapped ?? 'stat';
}

/** Natural anchor slot when switching card types in the UI. */
export function defaultPositionForOverlayType(type: OverlayType): OverlayPosition {
  if (type === 'source') return 'top-right';
  if (type === 'chapter') return 'center';
  if (type === 'dateline' || type === 'lower-third' || type === 'timeline-pin') return 'lower-left';
  return 'top-left';
}

function normalizeOverlayAnim(raw: unknown): OverlayAnimation | undefined {
  if (!isRecord(raw)) return undefined;
  const out: OverlayAnimation = {};
  if (typeof raw.entry === 'string' && (GFX_CARD_ANIMS as readonly string[]).includes(raw.entry)) {
    out.entry = raw.entry as GfxCardAnim;
  }
  if (typeof raw.exit === 'string' && (GFX_CARD_ANIMS as readonly string[]).includes(raw.exit)) {
    out.exit = raw.exit as GfxCardAnim;
  }
  if (typeof raw.inner === 'string' && (GFX_INNER_ANIMS as readonly string[]).includes(raw.inner)) {
    out.inner = raw.inner as GfxInnerAnim;
  }
  if (
    typeof raw.innerExit === 'string' &&
    (GFX_INNER_EXIT_MODES as readonly string[]).includes(raw.innerExit)
  ) {
    out.innerExit = raw.innerExit as GfxInnerExitMode;
  }
  if (raw.inDur != null && Number.isFinite(Number(raw.inDur))) {
    out.inDur = Math.max(0.05, Math.min(2.5, Number(raw.inDur)));
  }
  if (raw.outDur != null && Number.isFinite(Number(raw.outDur))) {
    out.outDur = Math.max(0.05, Math.min(2.5, Number(raw.outDur)));
  }
  if (raw.stagger != null && Number.isFinite(Number(raw.stagger))) {
    out.stagger = Math.max(0, Math.min(0.8, Number(raw.stagger)));
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function normalizeOverlay(raw: unknown, fallbackIndex: number): Overlay {
  if (!isRecord(raw)) throw new ProjectParseError(`overlays[${fallbackIndex}] is not an object`);
  const type = resolveOverlayType(raw);
  const defaultPosition: OverlayPosition =
    type === 'source' ? 'top-right' : type === 'chapter' ? 'center' : type === 'dateline' ? 'lower-left' : 'top-left';
  const anim = normalizeOverlayAnim(raw.anim);
  return {
    id: str(raw.id, `GFX-${String(fallbackIndex + 1).padStart(3, '0')}`),
    type,
    title: str(raw.title),
    subtitle: str(raw.subtitle),
    badge: str(raw.badge),
    position: oneOf(raw.position, OVERLAY_POSITIONS, defaultPosition),
    accent: oneOf(raw.accent, OVERLAY_ACCENTS, 'gold'),
    theme: oneOf(raw.theme, OVERLAY_THEMES, 'dark'),
    clipId: str(raw.clipId),
    start: num(raw.start, 0),
    // Legacy generator format carries `end` instead of `duration`.
    duration:
      raw.duration !== undefined && raw.duration !== null
        ? num(raw.duration, 3.5)
        : raw.end !== undefined && raw.end !== null
          ? Math.max(0, num(raw.end, 0) - num(raw.start, 0))
          : 3.5,
    offsetSec: num(raw.offsetSec, 0),
    enabled: bool(raw.enabled, true),
    shape: oneOf(raw.shape, GFX_CARD_SHAPES, 'rounded-rect'),
    ...(typeof raw.themeId === 'string' ? { themeId: raw.themeId } : {}),
    ...(raw.colors && typeof raw.colors === 'object'
      ? {
          colors: {
            ...(typeof (raw.colors as Record<string, unknown>).bg === 'string'
              ? { bg: String((raw.colors as Record<string, unknown>).bg) }
              : {}),
            ...(typeof (raw.colors as Record<string, unknown>).text === 'string'
              ? { text: String((raw.colors as Record<string, unknown>).text) }
              : {}),
            ...(typeof (raw.colors as Record<string, unknown>).accent === 'string'
              ? { accent: String((raw.colors as Record<string, unknown>).accent) }
              : {}),
            ...(typeof (raw.colors as Record<string, unknown>).border === 'string'
              ? { border: String((raw.colors as Record<string, unknown>).border) }
              : {}),
          },
        }
      : {}),
    ...(anim ? { anim } : {}),
    ...(raw.x != null ? { x: num(raw.x, 0) } : {}),
    ...(raw.y != null ? { y: num(raw.y, 0) } : {}),
    ...(raw.w != null ? { w: num(raw.w, 0.25) } : {}),
    ...(raw.h != null ? { h: num(raw.h, 0.12) } : {}),
  };
}

/**
 * Parse a studio project from unknown JSON.
 * Accepts either a full project object or a bare clips array (legacy loader path).
 */
export function parseStudioProject(data: unknown): StudioProject {
  const root = Array.isArray(data) ? { clips: data } : data;
  if (!isRecord(root)) {
    throw new ProjectParseError('project root must be an object or a clips array');
  }

  const clipsRaw = Array.isArray(root.clips)
    ? root.clips
    : Array.isArray(root.scenes)
      ? root.scenes
      : Array.isArray(root.timeline)
        ? root.timeline
        : Array.isArray(root.segments)
          ? root.segments
          : Array.isArray(root.storyboard)
            ? root.storyboard
            : null;
  if (!clipsRaw) {
    throw new ProjectParseError('project.clips (or project.scenes) must be an array');
  }

  const clips = clipsRaw.map((c, i) => normalizeClip(c, i + 1));
  for (let i = 0; i < clips.length; i++) {
    if (clips[i].end < clips[i].start) {
      throw new ProjectParseError(`clip ${clips[i].id} has end < start`);
    }
  }

  const sfxRaw = Array.isArray(root.sfxCues) ? root.sfxCues : [];
  const overlaysRaw = Array.isArray(root.overlays) ? root.overlays : [];

  const totalDuration = num(
    root.totalDuration,
    clips.length > 0 ? clips[clips.length - 1].end : 0,
  );

  return {
    studioVersion: str(root.studioVersion, STUDIO_VERSION),
    episodeId: str(root.episodeId) || str(root.reviewId) || str(root.channel),
    episodeTitle:
      str(root.episodeTitle) ||
      str(root.projectTitle) ||
      str(root.projectName) ||
      str(root.title),
    aspectRatio: oneOf(root.aspectRatio, ASPECT_RATIOS, '16:9'),
    totalDuration,
    captionOffsetSec: num(root.captionOffsetSec, 0),
    trailingSilenceSec: num(root.trailingSilenceSec, 0.25),
    clips,
    sfxCues: sfxRaw.map((s, i) => normalizeSfxCue(s, i)),
    overlays: overlaysRaw.map((o, i) => normalizeOverlay(o, i)),
    customThemes: Array.isArray(root.customThemes)
      ? (root.customThemes as StudioProject['customThemes']) ?? []
      : [],
  };
}

/** Serialize a project in the v3.6.1 on-disk shape (stable field order). */
export function serializeStudioProject(project: StudioProject): string {
  const exportObj = {
    studioVersion: project.studioVersion || STUDIO_VERSION,
    episodeId: project.episodeId || '',
    episodeTitle: project.episodeTitle || '',
    aspectRatio: project.aspectRatio,
    totalDuration: project.totalDuration,
    captionOffsetSec: project.captionOffsetSec,
    trailingSilenceSec: project.trailingSilenceSec,
    clips: project.clips.map((c) => ({
      index: c.index,
      id: c.id,
      isHybridVid: c.isHybridVid,
      archetype: c.archetype,
      text: c.text,
      motion: c.motion,
      transition: c.transition,
      transDur: c.transDur == null ? null : Number(c.transDur.toFixed(3)),
      label: c.label,
      start: c.start,
      end: c.end,
      ...(c.useKeyframes ? { useKeyframes: true } : {}),
      ...(c.keyframes && c.keyframes.length > 0
        ? {
            keyframes: c.keyframes.map((k) => ({
              id: k.id,
              t: Number(k.t.toFixed(3)),
              easing: k.easing,
              props: k.props,
            })),
          }
        : {}),
      ...(c.mediaName ? { mediaName: c.mediaName } : {}),
    })),
    sfxCues: project.sfxCues.map((s) => ({
      id: s.id,
      file: s.file,
      clipId: s.clipId || '',
      time: Number((Number(s.time) || 0).toFixed(2)),
      offsetSec: Number((Number(s.offsetSec) || 0).toFixed(2)),
      volumeDb: Number(s.volumeDb ?? -18.0),
      enabled: s.enabled !== false,
      reason: s.reason || '',
    })),
    overlays: project.overlays.map((o) => ({
      id: o.id,
      type: o.type || 'stat',
      title: o.title || '',
      subtitle: o.subtitle || '',
      badge: o.badge || '',
      position: o.position || 'top-left',
      accent: o.accent || 'gold',
      theme: o.theme || 'dark',
      shape: o.shape || 'rounded-rect',
      ...(o.themeId ? { themeId: o.themeId } : {}),
      ...(o.colors && Object.keys(o.colors).length > 0 ? { colors: o.colors } : {}),
      ...(o.anim && Object.keys(o.anim).length > 0
        ? {
            anim: {
              ...(o.anim.entry ? { entry: o.anim.entry } : {}),
              ...(o.anim.exit ? { exit: o.anim.exit } : {}),
              ...(o.anim.inner ? { inner: o.anim.inner } : {}),
              ...(o.anim.innerExit ? { innerExit: o.anim.innerExit } : {}),
              ...(o.anim.inDur != null ? { inDur: Number(o.anim.inDur.toFixed(2)) } : {}),
              ...(o.anim.outDur != null ? { outDur: Number(o.anim.outDur.toFixed(2)) } : {}),
              ...(o.anim.stagger != null ? { stagger: Number(o.anim.stagger.toFixed(2)) } : {}),
            },
          }
        : {}),
      clipId: o.clipId || '',
      start: Number((Number(o.start) || 0).toFixed(2)),
      duration: Number((Number(o.duration) || 3.5).toFixed(2)),
      offsetSec: Number((Number(o.offsetSec) || 0).toFixed(2)),
      enabled: o.enabled !== false,
      ...(o.x != null ? { x: Number(o.x.toFixed(4)) } : {}),
      ...(o.y != null ? { y: Number(o.y.toFixed(4)) } : {}),
      ...(o.w != null ? { w: Number(o.w.toFixed(4)) } : {}),
      ...(o.h != null ? { h: Number(o.h.toFixed(4)) } : {}),
    })),
    ...(project.customThemes && project.customThemes.length > 0
      ? { customThemes: project.customThemes }
      : {}),
  };
  return JSON.stringify(exportObj, null, 2);
}

/** Strip BOM + parse text as a studio project. */
export function parseStudioProjectText(text: string): StudioProject {
  const cleaned = String(text).replace(/^\uFEFF/, '').trim();
  let data: unknown;
  try {
    data = JSON.parse(cleaned);
  } catch (e) {
    throw new ProjectParseError(`invalid JSON: ${(e as Error).message}`);
  }
  return parseStudioProject(data);
}
