/**
 * Workspace persistence — autosave to localStorage + session snapshot.
 * Lets the user close the editor and resume at the same playhead / selection later.
 */

import type { StudioProject } from '../types/project';
import { parseStudioProjectText, serializeStudioProject } from '../types/project';
import type { GfxTheme } from './gfxThemes';

export interface EditorSession {
  playhead: number;
  activeTab: string;
  selectedOverlayId: string | null;
  selectedSfxId: string | null;
  aspectRatio: '16:9' | '9:16';
  isPlaying: boolean;
  playbackRate: number;
}

export interface WorkspaceSnapshot {
  version: 1;
  savedAt: string;
  project: StudioProject;
  session: EditorSession;
  /** Media file names previously bound (for re-link prompts). */
  mediaNames: string[];
}

const AUTOSAVE_KEY = 'ink-studio:autosave';
const LAST_PROJECT_KEY = 'ink-studio:last-project-name';

export function defaultSession(): EditorSession {
  return {
    playhead: 0,
    activeTab: 'clips',
    selectedOverlayId: null,
    selectedSfxId: null,
    aspectRatio: '16:9',
    isPlaying: false,
    playbackRate: 1,
  };
}

export function buildWorkspaceSnapshot(input: {
  project: StudioProject;
  session: EditorSession;
  mediaNames?: string[];
}): WorkspaceSnapshot {
  return {
    version: 1,
    savedAt: new Date().toISOString(),
    project: {
      ...input.project,
      clips: input.project.clips.map((c) => ({ ...c })),
      sfxCues: input.project.sfxCues.map((s) => ({ ...s })),
      overlays: input.project.overlays.map((o) => ({ ...o })),
      customThemes: (input.project.customThemes ?? []).map((t) => ({
        ...t,
        palette: { ...t.palette },
      })),
    },
    session: { ...input.session },
    mediaNames: [...(input.mediaNames ?? [])],
  };
}

export function serializeWorkspace(snapshot: WorkspaceSnapshot): string {
  return JSON.stringify(snapshot);
}

export function parseWorkspace(text: string): WorkspaceSnapshot {
  const raw = String(text ?? '').replace(/^\uFEFF/, '').trim();
  const data = JSON.parse(raw) as WorkspaceSnapshot;
  if (!data || typeof data !== 'object') {
    throw new Error('Invalid workspace snapshot');
  }
  // Accept both full snapshot and bare project JSON
  if (data.project && typeof data.project === 'object') {
    const project = parseStudioProjectText(JSON.stringify(data.project));
    return {
      version: 1,
      savedAt: typeof data.savedAt === 'string' ? data.savedAt : new Date().toISOString(),
      project,
      session: { ...defaultSession(), ...(data.session ?? {}) },
      mediaNames: Array.isArray(data.mediaNames) ? data.mediaNames.map(String) : [],
    };
  }
  // Bare project
  const project = parseStudioProjectText(raw);
  return {
    version: 1,
    savedAt: new Date().toISOString(),
    project,
    session: defaultSession(),
    mediaNames: [],
  };
}

export function saveWorkspace(snapshot: WorkspaceSnapshot): boolean {
  if (typeof localStorage === 'undefined') return false;
  try {
    localStorage.setItem(AUTOSAVE_KEY, serializeWorkspace(snapshot));
    return true;
  } catch {
    return false;
  }
}

export function loadWorkspace(): WorkspaceSnapshot | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(AUTOSAVE_KEY);
    if (!raw) return null;
    return parseWorkspace(raw);
  } catch {
    return null;
  }
}

export function clearWorkspace(): void {
  if (typeof localStorage === 'undefined') return;
  localStorage.removeItem(AUTOSAVE_KEY);
  localStorage.removeItem(LAST_PROJECT_KEY);
}

export function hasSavedWorkspace(): boolean {
  if (typeof localStorage === 'undefined') return false;
  return Boolean(localStorage.getItem(AUTOSAVE_KEY));
}

export function setLastProjectName(name: string): void {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(LAST_PROJECT_KEY, name);
}

export function getLastProjectName(): string {
  if (typeof localStorage === 'undefined') return '';
  return localStorage.getItem(LAST_PROJECT_KEY) || '';
}

/**
 * Debounced autosave writer. Call `flush()` on important events / unload.
 */
export function createAutosaveWriter(
  buildSnapshot: () => WorkspaceSnapshot,
  delayMs = 800,
): { schedule: () => void; flush: () => void; cancel: () => void } {
  let timer: ReturnType<typeof setTimeout> | null = null;

  const flush = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    saveWorkspace(buildSnapshot());
  };

  return {
    schedule() {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        saveWorkspace(buildSnapshot());
      }, delayMs);
    },
    flush,
    cancel() {
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}

/** Project file download helper content (project + session for full resume). */
export function serializeProjectWithSession(
  project: StudioProject,
  session: EditorSession,
  mediaNames: string[] = [],
): string {
  return serializeWorkspace(buildWorkspaceSnapshot({ project, session, mediaNames }));
}

export type { GfxTheme };
export { serializeStudioProject };
