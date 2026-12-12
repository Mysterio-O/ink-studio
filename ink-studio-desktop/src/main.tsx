import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.tsx';
import { RenderWorkerHost } from './desktop/renderWorker.ts';
import { getEditorState } from './state/store';
import { getLiveAudioDiagnostics } from './engine/liveAudio';
import { sfxLoadedCount } from './engine/sfxLibrary';

if (typeof window !== 'undefined') {
  (window as unknown as { __inkStudioDiag?: () => unknown }).__inkStudioDiag = () => {
    const s = getEditorState();
    return {
      audio: getLiveAudioDiagnostics(),
      sfxLoadedCount: sfxLoadedCount(),
      state: {
        isPlaying: s.isPlaying,
        currentTime: s.currentTime,
        totalDuration: s.totalDuration,
        voiceoverName: s.voiceoverName,
        voiceoverDurationSec: s.voiceoverDurationSec,
        clipsCount: s.clips.length,
        captionedClipsCount: s.clips.filter((c) => (c.captionChunks?.length ?? 0) > 0).length,
        boundMediaCount: s.clips.filter((c) => Boolean(c.mediaName)).length,
        captionStyle: s.captionStyle,
        aspectRatio: s.aspectRatio,
      },
    };
  };
}

const isRenderWorker =
  typeof window !== 'undefined' &&
  new URLSearchParams(window.location.search).get('renderWorker') === '1';

createRoot(document.getElementById('root')!).render(
  <StrictMode>{isRenderWorker ? <RenderWorkerHost /> : <App />}</StrictMode>,
);
