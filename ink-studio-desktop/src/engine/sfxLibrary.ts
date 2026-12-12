/**
 * SFX library — known cue files, persistent decoded AudioBuffer registry,
 * and auto-load from ./sfx/. Matches v3.6.1 MASTER_SFX_FILES list.
 */

export const MASTER_SFX_FILES = [
  'whoosh_soft_1.wav',
  'whoosh_soft_2.wav',
  'whoosh_heavy.wav',
  'rewind_tape.wav',
  'sub_drop.wav',
  'boom_impact.wav',
  'riser_short.wav',
  'stamp_thump.wav',
  'paper_flip_1.wav',
  'paper_flip_2.wav',
  'marker_sweep.wav',
  'camera_shutter.wav',
  'cash_cha_ching.wav',
  'tick_counter_1.wav',
  'tick_counter_2.wav',
  'ui_pop_1.wav',
  'ui_pop_2.wav',
  'alert_low.wav',
] as const;

export type MasterSfxFile = (typeof MASTER_SFX_FILES)[number];

export interface SfxLoadResult {
  file: string;
  ok: boolean;
  buffer?: AudioBuffer;
  error?: string;
}

export type FetchLike = (url: string) => Promise<{
  ok: boolean;
  arrayBuffer(): Promise<ArrayBuffer>;
}>;

/** Persistent decoded SFX AudioBuffers shared by live playback and offline MP4 export. */
const sfxBufferRegistry = new Map<string, AudioBuffer>();
const registryListeners = new Set<() => void>();

function notifySfxListeners(): void {
  for (const fn of registryListeners) {
    try {
      fn();
    } catch {
      /* ignore listener errors */
    }
  }
}

export function subscribeSfxRegistry(listener: () => void): () => void {
  registryListeners.add(listener);
  return () => {
    registryListeners.delete(listener);
  };
}

export function registerSfxBuffer(fileName: string, buffer: AudioBuffer): void {
  if (!fileName || !buffer) return;
  sfxBufferRegistry.set(fileName, buffer);
  notifySfxListeners();
}

export function getSfxBuffersMap(): Map<string, AudioBuffer> {
  return sfxBufferRegistry;
}

export function sfxLoadedCount(): number {
  return sfxBufferRegistry.size;
}

export function listLoadedSfxNames(): string[] {
  return Array.from(sfxBufferRegistry.keys());
}

export function clearSfxBuffers(): void {
  sfxBufferRegistry.clear();
  notifySfxListeners();
}

function stripAudioExt(name: string): string {
  return String(name).toLowerCase().replace(/\.(wav|mp3|ogg|m4a|aac|flac)$/i, '');
}

/**
 * Look up a decoded SFX buffer by exact filename or case-insensitive stem
 * (matches v3.6.1 `getDecodedSfxBuffer` so `.wav` / `.mp3` interchangeable cues work).
 */
export function resolveSfxBuffer(
  fileName: string | null | undefined,
  sourceMap: ReadonlyMap<string, AudioBuffer> = sfxBufferRegistry,
): AudioBuffer | null {
  if (!fileName) return null;
  const direct = sourceMap.get(fileName);
  if (direct) return direct;
  const stem = stripAudioExt(fileName);
  for (const [k, v] of sourceMap.entries()) {
    if (stripAudioExt(k) === stem) return v;
  }
  return null;
}

/** Decode user-selected local `.wav`/`.mp3` files into the SFX registry. */
export async function decodeAndRegisterSfxFiles(
  files: File[],
  AudioCtor?: typeof AudioContext,
): Promise<{ loaded: number; failed: string[] }> {
  if (files.length === 0) return { loaded: 0, failed: [] };
  const Ctor =
    AudioCtor ??
    ((globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext })
      .AudioContext ??
      (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext);
  if (!Ctor) throw new Error('AudioContext unavailable');

  const actx = new Ctor();
  let loaded = 0;
  const failed: string[] = [];
  try {
    for (const f of files) {
      try {
        const arr = await f.arrayBuffer();
        const decoded = await actx.decodeAudioData(arr.slice(0));
        sfxBufferRegistry.set(f.name, decoded);
        loaded += 1;
      } catch {
        failed.push(f.name);
      }
    }
  } finally {
    await actx.close().catch(() => {});
  }
  if (loaded > 0) notifySfxListeners();
  return { loaded, failed };
}

/**
 * Try to fetch + decode each SFX file from `baseUrl` (default `./sfx/`).
 * Silently skips missing files (404 is normal when folder is empty).
 * Automatically registers decoded buffers into the shared SFX registry.
 */
export async function autoLoadSfxFolder(
  baseUrl = './sfx/',
  files: readonly string[] = MASTER_SFX_FILES,
  deps: {
    fetchImpl?: FetchLike;
    decode?: (data: ArrayBuffer, sampleRate: number) => Promise<AudioBuffer>;
    AudioCtor?: typeof AudioContext;
  } = {},
): Promise<SfxLoadResult[]> {
  const useFallbackExts = !deps.fetchImpl;
  const fetchImpl =
    deps.fetchImpl ??
    ((url: string) =>
      fetch(url) as unknown as Promise<{ ok: boolean; arrayBuffer(): Promise<ArrayBuffer> }>);
  const results: SfxLoadResult[] = [];

  let actx: AudioContext | null | undefined;
  const decode =
    deps.decode ??
    (async (data: ArrayBuffer) => {
      if (!actx) {
        const Ctor =
          deps.AudioCtor ??
          ((globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext })
            .AudioContext ??
            (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext);
        if (!Ctor) throw new Error('AudioContext unavailable');
        actx = new Ctor();
      }
      return actx.decodeAudioData(data.slice(0));
    });

  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  let addedAny = false;

  for (const file of files) {
    const candidates =
      useFallbackExts && /\.wav$/i.test(file)
        ? [file, file.replace(/\.wav$/i, '.mp3')]
        : [file];

    let loadedBuf: AudioBuffer | null = null;
    let lastErr = 'HTTP 404';

    for (const cand of candidates) {
      try {
        const res = await fetchImpl(`${base}${cand}`);
        if (!res.ok) {
          lastErr = `HTTP ${res.ok ? 200 : 404}`;
          continue;
        }
        const data = await res.arrayBuffer();
        loadedBuf = await decode(data, 48000);
        break;
      } catch (e) {
        lastErr = (e as Error).message;
      }
    }

    if (loadedBuf) {
      sfxBufferRegistry.set(file, loadedBuf);
      addedAny = true;
      results.push({ file, ok: true, buffer: loadedBuf });
    } else {
      results.push({ file, ok: false, error: lastErr });
    }
  }

  if (actx) {
    await actx.close().catch(() => {});
    actx = null;
  }
  if (addedAny) notifySfxListeners();
  return results;
}

/** Decode discovered desktop SFX files (`ink-media://...`) into the persistent SFX registry. */
export async function loadSfxFromUrls(
  items: Array<{ name: string; mediaUrl: string }>,
  AudioCtor?: typeof AudioContext,
): Promise<{ loaded: number; failed: string[] }> {
  if (items.length === 0) return { loaded: 0, failed: [] };
  const Ctor =
    AudioCtor ??
    ((globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext })
      .AudioContext ??
      (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext);
  if (!Ctor) throw new Error('AudioContext unavailable');

  const actx = new Ctor();
  let loaded = 0;
  const failed: string[] = [];
  try {
    for (const item of items) {
      try {
        const res = await fetch(item.mediaUrl);
        if (!res.ok) {
          failed.push(item.name);
          continue;
        }
        const arr = await res.arrayBuffer();
        const decoded = await actx.decodeAudioData(arr.slice(0));
        sfxBufferRegistry.set(item.name, decoded);
        loaded += 1;
      } catch {
        failed.push(item.name);
      }
    }
  } finally {
    await actx.close().catch(() => {});
  }
  if (loaded > 0) notifySfxListeners();
  return { loaded, failed };
}

export function sfxDbToGain(volumeDb: number, master = 1): number {
  const db = Number.isFinite(Number(volumeDb)) ? Number(volumeDb) : -18;
  return Math.min(2, Math.pow(10, db / 20) * master);
}

/** Build a default SFX cue at a time. */
export function makeSfxCue(
  id: string,
  file: string,
  time: number,
  opts: { clipId?: string; volumeDb?: number; reason?: string } = {},
) {
  return {
    id,
    file,
    clipId: opts.clipId ?? '',
    time: Number(time.toFixed(2)),
    offsetSec: 0,
    volumeDb: opts.volumeDb ?? -18,
    enabled: true,
    reason: opts.reason ?? '',
  };
}
