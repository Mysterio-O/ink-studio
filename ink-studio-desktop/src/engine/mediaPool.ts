/**
 * Media pool — match uploaded files to clips by canonical IMG-### / VID-### / CODE-## / HOST-## id,
 * explicit `assetFile` filename, or type-aware sequential fallback.
 * Ported from `applyMediaPoolToLoadedClips` / `extractCanonicalMediaId` (v3.6.1),
 * with additive multi-batch preservation so uploading images then videos never wipes prior bindings.
 */

import type { Clip } from '../types/project';
import { extractCanonicalMediaId } from './audio';

export interface MediaFileInfo {
  name: string;
  /** Optional File/File-like object kept for preview binding. */
  file?: File | Blob | null;
  /** Optional desktop streaming URL (e.g. ink-media://local?path=...). */
  url?: string | null;
  /** Optional 720p intra-friendly proxy URL for instant timeline scrubbing. */
  proxyUrl?: string | null;
  relativePath?: string | null;
  absolutePath?: string | null;
  lastModified?: number;
}

export interface MediaPool {
  byId: Map<string, MediaFileInfo>;
  byLowerName: Map<string, MediaFileInfo>;
  unmatched: MediaFileInfo[];
}

function baseNameLower(pathOrName: string): string {
  const parts = String(pathOrName).split(/[\\/]/);
  return (parts[parts.length - 1] || '').trim().toLowerCase();
}

export function buildMediaPool(files: MediaFileInfo[]): MediaPool {
  const byId = new Map<string, MediaFileInfo>();
  const byLowerName = new Map<string, MediaFileInfo>();
  const unmatched: MediaFileInfo[] = [];

  for (const f of files) {
    const lower = baseNameLower(f.name);
    if (lower && !byLowerName.has(lower)) {
      byLowerName.set(lower, f);
    }
    const id = extractCanonicalMediaId(f.name);
    if (id && !byId.has(id)) byId.set(id, f);
    else unmatched.push(f);
  }
  return { byId, byLowerName, unmatched };
}

export interface BoundClip extends Clip {
  mediaName: string | null;
  mediaKind: 'image' | 'video' | 'placeholder';
}

function isVideoName(name: string): boolean {
  return /\.(mp4|webm|mov|m4v|mkv|avi)$/i.test(name);
}

function isImageName(name: string): boolean {
  return /\.(png|jpe?g|webp|gif|avif|bmp)$/i.test(name);
}

function kindForFileName(name: string, fallbackIsVid: boolean): 'image' | 'video' {
  if (isVideoName(name)) return 'video';
  if (isImageName(name)) return 'image';
  return fallbackIsVid ? 'video' : 'image';
}

/**
 * Bind media files onto clips.
 * 0) Exact `assetFile` / filename match wins first (e.g. `rome_assassin_code_01_rewind.mp4`).
 * 1) Exact IMG-### / VID-### / CODE-## / HOST-## canonical id match wins next.
 * 2) Existing `clip.mediaName` bindings from earlier folder uploads are preserved (additive).
 * 3) Remaining unbound clips take leftover files in order (video→video, image→image first).
 */
export function bindMediaToClips(
  clips: Clip[],
  files: MediaFileInfo[],
  options: { allowSequential?: boolean; preserveExisting?: boolean } = {},
): BoundClip[] {
  const preserveExisting = options.preserveExisting !== false;
  const { byId, byLowerName } = buildMediaPool(files);
  const used = new Set<string>();

  const out: BoundClip[] = clips.map((c) => {
    const existingName = preserveExisting && c.mediaName ? c.mediaName : null;
    return {
      ...c,
      mediaName: existingName,
      mediaKind: existingName ? kindForFileName(existingName, c.isHybridVid) : 'placeholder',
    };
  });

  // Pass 0: explicit `assetFile` match (common for CODE-01 / custom renders)
  for (let i = 0; i < out.length; i++) {
    const assetTarget = out[i].assetFile ? baseNameLower(out[i].assetFile!) : '';
    if (!assetTarget) continue;
    const hit = byLowerName.get(assetTarget);
    if (hit && !used.has(hit.name)) {
      used.add(hit.name);
      out[i].mediaName = hit.name;
      out[i].mediaKind = kindForFileName(hit.name, out[i].isHybridVid);
    }
  }

  // Pass 1: canonical ID match (overrides old binding if user re-uploads an updated asset for that ID)
  for (let i = 0; i < out.length; i++) {
    const canonicalClipId = extractCanonicalMediaId(out[i].id) || out[i].id.trim().toUpperCase();
    const hit = byId.get(canonicalClipId);
    if (hit && !used.has(hit.name)) {
      used.add(hit.name);
      out[i].mediaName = hit.name;
      out[i].mediaKind = kindForFileName(hit.name, out[i].isHybridVid);
    }
  }

  // Mark any preserved existing mediaName as used so sequential fill doesn't duplicate it
  for (const c of out) {
    if (c.mediaName) used.add(c.mediaName);
  }

  // Pass 2: type-aware sequential fill for remaining unbound clips / leftover media files
  if (options.allowSequential !== false) {
    const leftover = files.filter(
      (f) => !used.has(f.name) && (isVideoName(f.name) || isImageName(f.name)),
    );
    const leftoverVids = leftover.filter((f) => isVideoName(f.name));
    const leftoverImgs = leftover.filter((f) => !isVideoName(f.name));

    let vi = 0;
    for (let i = 0; i < out.length && vi < leftoverVids.length; i++) {
      if (out[i].mediaName || !out[i].isHybridVid) continue;
      const f = leftoverVids[vi++];
      used.add(f.name);
      out[i].mediaName = f.name;
      out[i].mediaKind = 'video';
    }

    let ii = 0;
    for (let i = 0; i < out.length && ii < leftoverImgs.length; i++) {
      if (out[i].mediaName || out[i].isHybridVid) continue;
      const f = leftoverImgs[ii++];
      used.add(f.name);
      out[i].mediaName = f.name;
      out[i].mediaKind = 'image';
    }

    // Any still-remaining leftover files fill any remaining unbound slots in natural order
    const anyRemaining = files.filter(
      (f) => !used.has(f.name) && (isVideoName(f.name) || isImageName(f.name)),
    );
    let ri = 0;
    for (let i = 0; i < out.length && ri < anyRemaining.length; i++) {
      if (out[i].mediaName) continue;
      const f = anyRemaining[ri++];
      used.add(f.name);
      out[i].mediaName = f.name;
      out[i].mediaKind = isVideoName(f.name) ? 'video' : 'image';
    }
  }

  return out;
}

/** Coverage stats for the UI. */
export function mediaCoverage(clips: Array<Pick<Clip, 'id' | 'mediaName'>>): {
  bound: number;
  total: number;
  missingIds: string[];
} {
  const missingIds = clips.filter((c) => !c.mediaName).map((c) => c.id);
  return {
    bound: clips.length - missingIds.length,
    total: clips.length,
    missingIds,
  };
}
