import { useEffect, useRef, useState } from 'react';
import { useEditorStore } from '../state/store';
import {
  buildWorkspaceSnapshot,
  clearWorkspace,
  createAutosaveWriter,
  defaultSession,
  hasSavedWorkspace,
  loadWorkspace,
  serializeProjectWithSession,
  type EditorSession,
} from '../engine/persistence';
import { parseStudioProjectText, serializeStudioProject, type StudioProject } from '../types/project';
import { triggerBlobDownload } from '../engine/export';
import { getDesktopApi } from '../desktop/bridge';

function projectFromStore(): StudioProject {
  const s = useEditorStore.getState();
  return {
    studioVersion: s.studioVersion,
    episodeId: s.episodeId,
    episodeTitle: s.episodeTitle,
    aspectRatio: s.aspectRatio,
    totalDuration: s.totalDuration,
    captionOffsetSec: s.captionOffsetSec,
    trailingSilenceSec: s.trailingSilenceSec,
    clips: s.clips,
    sfxCues: s.sfxCues,
    overlays: s.overlays,
    customThemes: s.customThemes,
  };
}

function snapshotFromStore(): ReturnType<typeof buildWorkspaceSnapshot> {
  const s = useEditorStore.getState();
  const project = projectFromStore();
  const session: EditorSession = {
    playhead: s.currentTime,
    activeTab: s.activeTab,
    selectedOverlayId: s.selectedOverlayId,
    selectedSfxId: s.selectedSfxId,
    aspectRatio: s.aspectRatio,
    isPlaying: s.isPlaying,
    playbackRate: s.playbackRate,
  };
  return buildWorkspaceSnapshot({
    project,
    session,
    mediaNames: s.collectMediaNames(),
  });
}

/**
 * Invisible autosave engine + optional resume prompt.
 * Never overwrites a saved workspace with the untouched startup preset seed.
 */
export function WorkspacePersistence({ onDismissResume }: { onDismissResume?: () => void }) {
  const [showResume, setShowResume] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [missingMedia, setMissingMedia] = useState<string[]>([]);
  const writerRef = useRef<ReturnType<typeof createAutosaveWriter> | null>(null);

  useEffect(() => {
    if (hasSavedWorkspace()) {
      const ws = loadWorkspace();
      if (ws) {
        setShowResume(true);
        setSavedAt(ws.savedAt);
      }
    }

    const persistDesktopSession = () => {
      const api = getDesktopApi();
      const epPath = useEditorStore.getState().episodeFolderPath;
      if (!api || !epPath) return;
      const snap = snapshotFromStore();
      const text = serializeProjectWithSession(snap.project, snap.session, snap.mediaNames);
      void api.saveSession(epPath, text).catch(() => {});
    };

    const writer = createAutosaveWriter(() => {
      persistDesktopSession();
      return snapshotFromStore();
    }, 800);
    writerRef.current = writer;

    const unsub = useEditorStore.subscribe((s, prev) => {
      // Never clobber an existing autosave with the untouched default preset seed
      if (s.isInitialSeed) return;

      const projectChanged =
        s.clips !== prev.clips ||
        s.overlays !== prev.overlays ||
        s.sfxCues !== prev.sfxCues ||
        s.customThemes !== prev.customThemes ||
        s.totalDuration !== prev.totalDuration ||
        s.aspectRatio !== prev.aspectRatio ||
        s.transDuration !== prev.transDuration ||
        s.captionStyle !== prev.captionStyle;
      const sessionChanged =
        s.currentTime !== prev.currentTime ||
        s.activeTab !== prev.activeTab ||
        s.selectedOverlayId !== prev.selectedOverlayId ||
        s.episodeFolderPath !== prev.episodeFolderPath;
      if (projectChanged || sessionChanged) writer.schedule();
    });

    const onUnload = () => {
      if (!useEditorStore.getState().isInitialSeed) {
        writer.flush();
        persistDesktopSession();
      }
    };
    window.addEventListener('beforeunload', onUnload);

    return () => {
      unsub();
      window.removeEventListener('beforeunload', onUnload);
      writer.cancel();
    };
  }, []);

  function onResume() {
    const ws = loadWorkspace();
    if (!ws) return;
    useEditorStore.getState().restoreWorkspace({
      project: ws.project,
      session: {
        playhead: ws.session.playhead,
        activeTab: ws.session.activeTab,
        selectedOverlayId: ws.session.selectedOverlayId,
        selectedSfxId: ws.session.selectedSfxId,
        aspectRatio: ws.session.aspectRatio,
        playbackRate: ws.session.playbackRate,
      },
    });
    useEditorStore.getState().hydrateThemesFromStorage();
    const names = ws.mediaNames.length
      ? ws.mediaNames
      : (ws.project.clips.map((c) => c.mediaName).filter(Boolean) as string[]);
    if (names.length > 0) setMissingMedia(names.slice(0, 8));
    setShowResume(false);
    onDismissResume?.();
  }

  function onStartFresh() {
    clearWorkspace();
    setShowResume(false);
    onDismissResume?.();
  }

  return (
    <>
      {showResume ? (
        <div className="resume-banner" data-testid="resume-banner" role="status">
          <div>
            <strong>Resume last session?</strong>{' '}
            <span className="meta">
              {savedAt ? new Date(savedAt).toLocaleString() : 'autosave found'} · playhead restored
            </span>
          </div>
          <div className="row">
            <button type="button" className="btn btn-primary btn-xs" onClick={onResume}>
              ▶ Resume
            </button>
            <button type="button" className="btn btn-xs" onClick={onStartFresh}>
              Start fresh
            </button>
          </div>
        </div>
      ) : null}

      {missingMedia.length > 0 ? (
        <div className="resume-banner media-banner" data-testid="media-relink">
          <div>
            <strong>Re-link media</strong>{' '}
            <span className="meta">
              Previously bound: {missingMedia.join(', ')}
              {missingMedia.length >= 8 ? '…' : ''}
            </span>
          </div>
          <button type="button" className="btn btn-xs" onClick={() => setMissingMedia([])}>
            Dismiss
          </button>
        </div>
      ) : null}
    </>
  );
}

/** Save canonical v3.6.1 StudioProject JSON compatible with IE producer scripts & legacy HTML studio. */
export async function downloadProjectJsonFile(filename?: string): Promise<void> {
  const project = projectFromStore();
  const safeId = project.episodeId
    ? project.episodeId.toLowerCase().replace(/[^a-z0-9_-]+/g, '_')
    : 'ink_explainer';
  const targetName = filename || `${safeId}_studio_project.json`;
  const text = serializeStudioProject(project);
  const api = getDesktopApi();
  if (api) {
    await api.saveProjectJson(targetName, text);
    return;
  }
  triggerBlobDownload(new Blob([text], { type: 'application/json' }), targetName);
}

/** Save full workspace (project + session) as a portable JSON file. */
export function downloadWorkspaceFile(filename = 'ink_explainer_workspace.json'): void {
  const snap = snapshotFromStore();
  const text = serializeProjectWithSession(snap.project, snap.session, snap.mediaNames);
  triggerBlobDownload(new Blob([text], { type: 'application/json' }), filename);
}

/** Restore from a workspace or bare project file text. */
export function restoreFromText(text: string): void {
  const cleaned = String(text).replace(/^\uFEFF/, '').trim();
  const parsed = JSON.parse(cleaned) as { project?: unknown; session?: unknown };
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && parsed.project) {
    useEditorStore.getState().restoreWorkspace({
      project: parseStudioProjectText(JSON.stringify(parsed.project)),
      session: {
        playhead: Number((parsed.session as { playhead?: number })?.playhead ?? 0),
        activeTab: String((parsed.session as { activeTab?: string })?.activeTab ?? 'clips'),
        selectedOverlayId:
          (parsed.session as { selectedOverlayId?: string | null })?.selectedOverlayId ?? null,
        selectedSfxId:
          (parsed.session as { selectedSfxId?: string | null })?.selectedSfxId ?? null,
        aspectRatio:
          (parsed.session as { aspectRatio?: '16:9' | '9:16' })?.aspectRatio ?? '16:9',
        playbackRate: Number((parsed.session as { playbackRate?: number })?.playbackRate ?? 1),
      },
    });
    return;
  }
  const project = parseStudioProjectText(cleaned);
  useEditorStore.getState().loadProject(project);
}

export { defaultSession, serializeStudioProject, snapshotFromStore };
