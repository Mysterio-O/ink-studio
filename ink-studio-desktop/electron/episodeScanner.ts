import fs from 'node:fs';
import path from 'node:path';
import type {
  DiscoveredMediaFile,
  DiscoveredSfxFile,
  EpisodeScanResult,
} from './desktopTypes.ts';
import { attachExistingProxies } from './proxyManager.ts';

export const SESSION_FILENAME = '.inkstudio-session.json';

const MEDIA_EXT_RE = /\.(png|jpe?g|webp|gif|avif|bmp|mp4|webm|mov|m4v|mkv|avi)$/i;
const AUDIO_EXT_RE = /\.(mp3|wav|m4a|aac|ogg|flac)$/i;
const SKIP_DIRS = new Set(['node_modules', '.git', 'qa', 'exports', 'dist', 'release']);

export function buildMediaUrl(absolutePath: string): string {
  return `ink-media://local?path=${encodeURIComponent(path.resolve(absolutePath))}`;
}

async function walkFiles(
  rootDir: string,
  maxDepth = 3,
  depth = 0,
): Promise<Array<{ absPath: string; relPath: string; size: number; mtimeMs: number }>> {
  const out: Array<{ absPath: string; relPath: string; size: number; mtimeMs: number }> = [];
  let entries: fs.Dirent[];
  try {
    entries = await fs.promises.readdir(rootDir, { withFileTypes: true });
  } catch {
    return out;
  }

  const walkRecursive = async (dir: string, relPrefix: string, currentDepth: number) => {
    let dirEntries: fs.Dirent[];
    try {
      dirEntries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of dirEntries) {
      const lower = ent.name.toLowerCase();
      if (ent.isDirectory()) {
        if (currentDepth < maxDepth && !SKIP_DIRS.has(lower) && !lower.startsWith('.')) {
          await walkRecursive(
            path.join(dir, ent.name),
            relPrefix ? `${relPrefix}/${ent.name}` : ent.name,
            currentDepth + 1,
          );
        }
        continue;
      }
      if (!ent.isFile()) continue;
      const absPath = path.join(dir, ent.name);
      const relPath = relPrefix ? `${relPrefix}/${ent.name}` : ent.name;
      try {
        const st = await fs.promises.stat(absPath);
        out.push({ absPath, relPath, size: st.size, mtimeMs: st.mtimeMs });
      } catch {
        /* unreadable entry */
      }
    }
  };

  for (const ent of entries) {
    const lower = ent.name.toLowerCase();
    if (ent.isDirectory()) {
      if (depth < maxDepth && !SKIP_DIRS.has(lower) && !lower.startsWith('.')) {
        await walkRecursive(path.join(rootDir, ent.name), ent.name, depth + 1);
      }
    } else if (ent.isFile()) {
      const absPath = path.join(rootDir, ent.name);
      try {
        const st = await fs.promises.stat(absPath);
        out.push({ absPath, relPath: ent.name, size: st.size, mtimeMs: st.mtimeMs });
      } catch {
        /* ignore */
      }
    }
  }

  return out;
}

function isAuxiliaryJson(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    lower === SESSION_FILENAME ||
    lower === 'word_timestamps.json' ||
    lower === 'ui_beats.json' ||
    lower === 'sfx_mix_plan.json' ||
    lower === 'drive_sync_payload.json' ||
    lower === 'rig_config.json' ||
    lower === 'package.json' ||
    lower.endsWith('_antigravity_manifest.json')
  );
}

async function looksLikeProjectJson(absPath: string): Promise<string | null> {
  try {
    const raw = await fs.promises.readFile(absPath, 'utf8');
    const clean = raw.replace(/^\uFEFF/, '').trim();
    if (!clean.startsWith('{')) return null;
    const parsed = JSON.parse(clean) as { clips?: unknown };
    return Array.isArray(parsed?.clips) ? raw : null;
  } catch {
    return null;
  }
}

function scoreProjectFilename(name: string): number {
  const lower = name.toLowerCase();
  if (lower.endsWith('_studio_project_synced.json')) return 0;
  if (lower.endsWith('_studio_project.json')) return 1;
  if (lower.includes('studio_project')) return 2;
  return 3;
}

function scoreVoiceoverFilename(relPath: string): number {
  const lower = path.basename(relPath).toLowerCase();
  if (/^full_master\./.test(lower)) return 0;
  if (/^full_clean\./.test(lower)) return 1;
  if (/^voiceover\./.test(lower)) return 2;
  if (/^full\./.test(lower)) return 3;
  if (/^(bgm|music|ambience|ambient)/.test(lower)) return 99;
  return 10;
}

function sortMediaPriority(relPath: string): number {
  const lower = relPath.toLowerCase().replace(/\\/g, '/');
  if (lower.startsWith('merged/')) return 0;
  if (!lower.includes('/')) return 1;
  return 2;
}

export async function scanEpisodeFolder(
  folderPath: string,
  customSfxDir?: string,
): Promise<EpisodeScanResult> {
  const resolvedFolder = path.resolve(folderPath);
  const allFiles = await walkFiles(resolvedFolder, 3);

  // 1. Portable session file
  let sessionJsonText: string | null = null;
  const sessionPath = path.join(resolvedFolder, SESSION_FILENAME);
  try {
    sessionJsonText = await fs.promises.readFile(sessionPath, 'utf8');
  } catch {
    sessionJsonText = null;
  }

  // 2. Best studio project JSON in root (or 1 level deep)
  const jsonCandidates = allFiles
    .filter((f) => {
      const lower = f.relPath.toLowerCase();
      return lower.endsWith('.json') && !lower.includes('/') && !isAuxiliaryJson(path.basename(f.relPath));
    })
    .sort((a, b) => {
      const diff = scoreProjectFilename(a.relPath) - scoreProjectFilename(b.relPath);
      return diff !== 0 ? diff : b.mtimeMs - a.mtimeMs;
    });

  let projectJsonPath: string | null = null;
  let projectJsonText: string | null = null;
  for (const cand of jsonCandidates) {
    const content = await looksLikeProjectJson(cand.absPath);
    if (content !== null) {
      projectJsonPath = cand.absPath;
      projectJsonText = content;
      break;
    }
  }

  // 3. Voiceover + optional BGM audio discovery (ignore sfx/ subfolder)
  const audioCandidates = allFiles
    .filter((f) => {
      const lower = f.relPath.toLowerCase().replace(/\\/g, '/');
      return AUDIO_EXT_RE.test(lower) && !lower.startsWith('sfx/');
    })
    .sort((a, b) => {
      const sa = scoreVoiceoverFilename(a.relPath);
      const sb = scoreVoiceoverFilename(b.relPath);
      return sa !== sb ? sa - sb : a.relPath.localeCompare(b.relPath);
    });

  const vo = audioCandidates.find((a) => scoreVoiceoverFilename(a.relPath) < 99) ?? null;
  const bgm = audioCandidates.find((a) => /^(bgm|music)\./i.test(path.basename(a.relPath))) ?? null;

  // 4. Visual media files (prefer merged/ pre-renders first, then root, then nested folders)
  const rawMediaFiles: DiscoveredMediaFile[] = allFiles
    .filter((f) => {
      const lower = f.relPath.toLowerCase().replace(/\\/g, '/');
      return MEDIA_EXT_RE.test(lower) && !lower.startsWith('sfx/');
    })
    .sort((a, b) => {
      const pa = sortMediaPriority(a.relPath);
      const pb = sortMediaPriority(b.relPath);
      if (pa !== pb) return pa - pb;
      return a.relPath.localeCompare(b.relPath, undefined, { numeric: true, sensitivity: 'base' });
    })
    .map((f) => ({
      name: path.basename(f.absPath),
      relativePath: f.relPath.replace(/\\/g, '/'),
      absolutePath: f.absPath,
      mediaUrl: buildMediaUrl(f.absPath),
      size: f.size,
      lastModified: Math.round(f.mtimeMs),
    }));

  const mediaFiles = await attachExistingProxies(resolvedFolder, rawMediaFiles);

  // 5. Optional custom SFX folder + <episode>/sfx
  const sfxFiles: DiscoveredSfxFile[] = [];
  const seenSfx = new Set<string>();
  const sfxDirs = [
    path.join(resolvedFolder, 'sfx'),
    ...(customSfxDir && customSfxDir.trim() ? [path.resolve(customSfxDir.trim())] : []),
  ];
  for (const dir of sfxDirs) {
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (!ent.isFile() || !AUDIO_EXT_RE.test(ent.name)) continue;
      const lower = ent.name.toLowerCase();
      if (seenSfx.has(lower)) continue;
      seenSfx.add(lower);
      const absPath = path.join(dir, ent.name);
      sfxFiles.push({
        name: ent.name,
        absolutePath: absPath,
        mediaUrl: buildMediaUrl(absPath),
      });
    }
  }

  return {
    folderPath: resolvedFolder,
    sessionJsonText,
    projectJsonPath,
    projectJsonText,
    voiceoverPath: vo ? vo.absPath : null,
    voiceoverName: vo ? path.basename(vo.absPath) : null,
    voiceoverUrl: vo ? buildMediaUrl(vo.absPath) : null,
    bgmPath: bgm ? bgm.absPath : null,
    bgmName: bgm ? path.basename(bgm.absPath) : null,
    bgmUrl: bgm ? buildMediaUrl(bgm.absPath) : null,
    mediaFiles,
    sfxFiles,
  };
}
