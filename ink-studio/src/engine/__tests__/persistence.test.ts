// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  buildWorkspaceSnapshot,
  clearWorkspace,
  createAutosaveWriter,
  defaultSession,
  hasSavedWorkspace,
  loadWorkspace,
  parseWorkspace,
  saveWorkspace,
  serializeProjectWithSession,
  serializeWorkspace,
} from '../persistence';
import type { StudioProject } from '../../types/project';

function sampleProject(): StudioProject {
  return {
    studioVersion: '3.6.1',
    episodeId: 'IE-T',
    episodeTitle: 'Persist me',
    aspectRatio: '9:16',
    totalDuration: 12,
    captionOffsetSec: 0,
    trailingSilenceSec: 0.25,
    clips: [
      {
        index: 1,
        id: 'IMG-001',
        isHybridVid: false,
        archetype: 'SCENE',
        text: 'hello',
        motion: 'zoom-in',
        transition: 'dissolve',
        label: 'A',
        start: 0,
        end: 6,
        mediaName: 'IMG-001.jpg',
        useKeyframes: true,
        keyframes: [{ id: 'k1', t: 0, easing: 'linear', props: { scale: 1 } }],
      },
    ],
    sfxCues: [{ id: 'SFX-001', file: 'a.wav', clipId: '', time: 1, offsetSec: 0, volumeDb: -12, enabled: true, reason: '' }],
    overlays: [
      {
        id: 'GFX-001',
        type: 'stat',
        title: 'T',
        subtitle: '',
        badge: '',
        position: 'top-left',
        accent: 'gold',
        theme: 'dark',
        clipId: '',
        start: 0,
        duration: 3,
        offsetSec: 0,
        enabled: true,
        x: 0.1,
        y: 0.2,
        w: 0.3,
        h: 0.12,
      },
    ],
    customThemes: [
      {
        id: 'theme-1',
        name: 'My pack',
        builtIn: false,
        palette: {
          bg: '#000',
          text: '#fff',
          accent: '#0f0',
          border: '#333',
          muted: '#999',
          font: 'Inter',
          radius: 8,
        },
      },
    ],
  };
}

describe('workspace snapshot', () => {
  beforeEach(() => {
    clearWorkspace();
  });

  it('builds a deep-ish copy with session + media names', () => {
    const snap = buildWorkspaceSnapshot({
      project: sampleProject(),
      session: { ...defaultSession(), playhead: 4.5, activeTab: 'keyframes', aspectRatio: '9:16' },
      mediaNames: ['IMG-001.jpg'],
    });
    expect(snap.version).toBe(1);
    expect(snap.session.playhead).toBe(4.5);
    expect(snap.session.activeTab).toBe('keyframes');
    expect(snap.mediaNames).toEqual(['IMG-001.jpg']);
    expect(snap.project.clips[0].keyframes).toHaveLength(1);
    expect(snap.project.customThemes?.[0].id).toBe('theme-1');
    // mutating snapshot project should not alias original array items
    snap.project.clips[0].text = 'mutated';
    expect(sampleProject().clips[0].text).toBe('hello');
  });

  it('round-trips through serialize/parse', () => {
    const snap = buildWorkspaceSnapshot({
      project: sampleProject(),
      session: { ...defaultSession(), playhead: 3, selectedOverlayId: 'GFX-001' },
    });
    const parsed = parseWorkspace(serializeWorkspace(snap));
    expect(parsed.session.playhead).toBe(3);
    expect(parsed.session.selectedOverlayId).toBe('GFX-001');
    expect(parsed.project.clips[0].id).toBe('IMG-001');
    expect(parsed.project.clips[0].useKeyframes).toBe(true);
    expect(parsed.project.overlays[0].x).toBeCloseTo(0.1);
    expect(parsed.project.customThemes).toHaveLength(1);
  });

  it('parses a bare project file as a workspace', () => {
    const projectJson = JSON.stringify(sampleProject());
    const ws = parseWorkspace(projectJson);
    expect(ws.project.clips).toHaveLength(1);
    expect(ws.session.playhead).toBe(0);
  });

  it('serializeProjectWithSession embeds session', () => {
    const text = serializeProjectWithSession(sampleProject(), {
      ...defaultSession(),
      playhead: 7.25,
    });
    const data = JSON.parse(text) as { session: { playhead: number } };
    expect(data.session.playhead).toBe(7.25);
  });
});

describe('localStorage autosave', () => {
  beforeEach(() => {
    clearWorkspace();
  });

  it('saves and loads workspace', () => {
    expect(hasSavedWorkspace()).toBe(false);
    const snap = buildWorkspaceSnapshot({
      project: sampleProject(),
      session: { ...defaultSession(), playhead: 9 },
    });
    expect(saveWorkspace(snap)).toBe(true);
    expect(hasSavedWorkspace()).toBe(true);
    const loaded = loadWorkspace();
    expect(loaded?.session.playhead).toBe(9);
    clearWorkspace();
    expect(loadWorkspace()).toBeNull();
  });

  it('createAutosaveWriter debounces and flushes', async () => {
    let n = 0;
    const writer = createAutosaveWriter(() => {
      n += 1;
      return buildWorkspaceSnapshot({ project: sampleProject(), session: defaultSession() });
    }, 30);

    writer.schedule();
    writer.schedule();
    writer.schedule();
    expect(n).toBe(0);
    await new Promise((r) => setTimeout(r, 50));
    expect(n).toBe(1);
    expect(hasSavedWorkspace()).toBe(true);

    writer.schedule();
    writer.flush();
    expect(n).toBe(2);
    writer.cancel();
  });
});
