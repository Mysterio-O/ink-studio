import { useEffect, useRef, useState } from 'react';
import { Header, TransportBar } from './components/Header';
import { PreviewCanvas } from './components/PreviewCanvas';
import { TimelineView } from './components/TimelineView';
import { ClipsPanel } from './components/ClipsPanel';
import {
  AudioPanel,
  CaptionsPanel,
  EffectsPanel,
  OverlaysPanel,
  SfxPanel,
} from './components/Panels';
import { ScriptModal } from './components/ScriptModal';
import { ExportPanel, ProjectFileMenu } from './components/ProjectIo';
import { KeyframePanel } from './components/KeyframePanel';
import { WorkspacePersistence } from './components/WorkspacePersistence';
import { useGfxKeyboardShortcuts } from './hooks/useGfxKeyboardShortcuts';
import { ensureAudioUnlockListeners } from './engine/liveAudio';
import { TAB_IDS, useEditorStore, type TabId } from './state/store';
import preset from './data/ie0002_preset.json';
import { parseStudioProject } from './types/project';

const TAB_LABELS: Record<TabId, string> = {
  clips: '🎬 Clips',
  effects: '✨ Effects',
  keyframes: '◆ Keyframes',
  captions: '💬 Captions',
  audio: '🎵 Audio',
  sfx: '🔊 SFX',
  gfx: '🅒 GFX',
};

export default function App() {
  const activeTab = useEditorStore((s) => s.activeTab);
  const aspectRatio = useEditorStore((s) => s.aspectRatio);
  const setActiveTab = useEditorStore((s) => s.setActiveTab);
  const seedInitialProject = useEditorStore((s) => s.seedInitialProject);
  const [scriptOpen, setScriptOpen] = useState(false);
  const seededOnceRef = useRef(false);

  // GFX keyboard shortcuts: arrows nudge, Alt+arrows resize, Delete removes, Esc deselects
  useGfxKeyboardShortcuts({
    frameW: aspectRatio === '9:16' ? 1080 : 1920,
    frameH: aspectRatio === '9:16' ? 1920 : 1080,
    enabled: !scriptOpen,
  });

  // Seed default preset once on initial mount without pushing undo or clobbering user autosaves
  useEffect(() => {
    ensureAudioUnlockListeners();
    if (!seededOnceRef.current && useEditorStore.getState().clips.length === 0) {
      seededOnceRef.current = true;
      seedInitialProject(parseStudioProject(preset));
    }
  }, [seedInitialProject]);

  // Global editor transport & history shortcuts (Space, [, ], W, Ctrl+Z, Ctrl+Y)
  useEffect(() => {
    if (scriptOpen) return undefined;
    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      if (target) {
        const tag = target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) {
          return;
        }
      }
      const s = useEditorStore.getState();
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) s.redo();
        else s.undo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        s.redo();
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        s.togglePlay();
      } else if (e.key === '[') {
        e.preventDefault();
        s.jumpPrevClip();
      } else if (e.key === ']') {
        e.preventDefault();
        s.jumpNextClip();
      } else if (e.code === 'KeyW' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        s.tapCutAtPlayhead();
      } else if (e.code === 'KeyS' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        const idx = s.clips.findIndex((c, i) =>
          s.currentTime >= c.start && (s.currentTime < c.end || i === s.clips.length - 1),
        );
        if (idx > 0) s.snapClipStartToPlayhead(idx);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [scriptOpen]);

  // Auto-load ./sfx/ WAVs into the persistent SFX registry when served over http(s).
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!/^https?:$/i.test(window.location.protocol)) return;
    void (async () => {
      try {
        const { autoLoadSfxFolder } = await import('./engine/sfxLibrary');
        await autoLoadSfxFolder('./sfx/');
      } catch {
        /* folder optional */
      }
    })();
  }, []);

  return (
    <div className="app">
      <Header />
      <WorkspacePersistence />

      <div className="file-menu-bar">
        <ProjectFileMenu onOpenScript={() => setScriptOpen(true)} />
      </div>

      <main className="main">
        <section className="stage">
          <PreviewCanvas />
          <TransportBar />
          <TimelineView />
          <ExportPanel />
        </section>

        <section className="sidebar">
          <nav className="tabs" aria-label="Editor panels">
            {TAB_IDS.map((id) => (
              <button
                key={id}
                type="button"
                className={`tab${activeTab === id ? ' is-on' : ''}`}
                onClick={() => setActiveTab(id)}
                aria-selected={activeTab === id}
              >
                {TAB_LABELS[id]}
              </button>
            ))}
          </nav>

          <div className="tab-body">
            {activeTab === 'clips' ? <ClipsPanel /> : null}
            {activeTab === 'effects' ? <EffectsPanel /> : null}
            {activeTab === 'keyframes' ? <KeyframePanel /> : null}
            {activeTab === 'captions' ? <CaptionsPanel /> : null}
            {activeTab === 'audio' ? <AudioPanel /> : null}
            {activeTab === 'sfx' ? <SfxPanel /> : null}
            {activeTab === 'gfx' ? <OverlaysPanel /> : null}
          </div>
        </section>
      </main>

      <ScriptModal open={scriptOpen} onClose={() => setScriptOpen(false)} />
    </div>
  );
}
