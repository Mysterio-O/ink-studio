import { beforeEach, describe, expect, it } from 'vitest';
import {
  __clearHistory,
  loadProjectFromUnknown,
  selectActiveClipIndex,
  selectFilteredClips,
  useEditorStore,
} from '../store';
import { parseStudioProject } from '../../types/project';

function seed() {
  loadProjectFromUnknown({
    episodeId: 'IE-T',
    episodeTitle: 'Store Test',
    totalDuration: 30,
    clips: [
      { index: 1, id: 'IMG-001', text: 'alpha scene', label: 'A', start: 0, end: 10 },
      { index: 2, id: 'VID-002', isHybridVid: true, text: 'beta video', label: 'B', start: 10, end: 20 },
      { index: 3, id: 'IMG-003', text: 'gamma map', label: 'C', start: 20, end: 30 },
    ],
    sfxCues: [{ id: 'SFX-001', file: 'tick.wav', time: 1, volumeDb: -12 }],
    overlays: [{ id: 'GFX-001', type: 'stat', title: 'T', start: 2, duration: 3 }],
  });
}

describe('editor store', () => {
  beforeEach(() => {
    __clearHistory();
    useEditorStore.setState({
      clips: [],
      sfxCues: [],
      overlays: [],
      episodeId: '',
      episodeTitle: '',
      totalDuration: 0,
      currentTime: 0,
      isPlaying: false,
      playbackRate: 1,
      clipSearch: '',
      clipFilter: 'all',
      selectedSfxId: null,
      selectedOverlayId: null,
      toast: null,
      undoCount: 0,
      redoCount: 0,
    });
  });

  it('loads a project and records undo', () => {
    seed();
    const s = useEditorStore.getState();
    expect(s.clips).toHaveLength(3);
    expect(s.episodeTitle).toBe('Store Test');
    expect(s.sfxCues).toHaveLength(1);
    expect(s.overlays).toHaveLength(1);
    expect(s.undoCount).toBe(1);
  });

  it('edits clip motion/transition with undo and redo', () => {
    seed();
    const before = useEditorStore.getState().clips[0].motion;
    useEditorStore.getState().setClipMotion(0, 'pan-left');
    expect(useEditorStore.getState().clips[0].motion).toBe('pan-left');

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().clips[0].motion).toBe(before);
    expect(useEditorStore.getState().redoCount).toBe(1);

    useEditorStore.getState().redo();
    expect(useEditorStore.getState().clips[0].motion).toBe('pan-left');
  });

  it('toggles hybrid id prefix', () => {
    seed();
    useEditorStore.getState().toggleClipHybrid(0);
    const c = useEditorStore.getState().clips[0];
    expect(c.isHybridVid).toBe(true);
    expect(c.id).toBe('VID-001');
  });

  it('nudges clip boundary and shifts the next start', () => {
    seed();
    useEditorStore.getState().nudgeClipBoundary(0, 1);
    const [a, b] = useEditorStore.getState().clips;
    expect(a.end).toBe(11);
    expect(b.start).toBe(11);
  });

  it('does not let nudge invert clip order', () => {
    seed();
    useEditorStore.getState().nudgeClipBoundary(0, -100);
    const [a, b] = useEditorStore.getState().clips;
    // Clip A collapses to its 0.5s floor and shares the boundary with B
    expect(a.end).toBe(0.5);
    expect(b.start).toBe(0.5);
    expect(a.end).toBeGreaterThan(a.start);
    expect(b.end).toBeGreaterThan(b.start);
  });

  it('snaps clip start to playhead when neighbors allow', () => {
    seed();
    useEditorStore.getState().setCurrentTime(5);
    useEditorStore.getState().snapClipStartToPlayhead(0);
    const a = useEditorStore.getState().clips[0];
    expect(a.start).toBe(5);
    expect(a.end).toBe(15); // duration preserved (10s)
  });

  it('snaps clip start but clamps to avoid overlapping the next clip', () => {
    seed();
    // Clip 1 starts at 10 — clip 0 cannot start at 15
    useEditorStore.getState().setCurrentTime(15);
    useEditorStore.getState().snapClipStartToPlayhead(0);
    const a = useEditorStore.getState().clips[0];
    expect(a.start).toBe(9.75); // next.start - 0.25
    expect(a.end).toBe(19.75);
  });

  it('clamps playback time to total duration', () => {
    seed();
    useEditorStore.getState().setCurrentTime(999);
    expect(useEditorStore.getState().currentTime).toBe(30);
    useEditorStore.getState().setCurrentTime(-5);
    expect(useEditorStore.getState().currentTime).toBe(0);
  });

  it('toggles play and rate', () => {
    seed();
    useEditorStore.getState().togglePlay();
    expect(useEditorStore.getState().isPlaying).toBe(true);
    useEditorStore.getState().setPlaybackRate(2);
    expect(useEditorStore.getState().playbackRate).toBe(2);
    useEditorStore.getState().setPlaybackRate(99);
    expect(useEditorStore.getState().playbackRate).toBe(2); // clamped
  });

  it('manages sfx and overlay cues', () => {
    seed();
    useEditorStore.getState().nudgeSfxCue('SFX-001', 1);
    expect(useEditorStore.getState().sfxCues[0].time).toBe(2);

    useEditorStore.getState().addOverlay({
      id: 'GFX-002',
      type: 'chapter',
      title: 'ACT',
      subtitle: '',
      badge: '',
      position: 'center',
      accent: 'gold',
      theme: 'dark',
      clipId: '',
      start: 5,
      duration: 2,
      offsetSec: 0,
      enabled: true,
    });
    expect(useEditorStore.getState().overlays).toHaveLength(2);

    useEditorStore.getState().removeSfxCue('SFX-001');
    expect(useEditorStore.getState().sfxCues).toHaveLength(0);
    useEditorStore.getState().removeOverlay('GFX-001');
    expect(useEditorStore.getState().overlays).toHaveLength(1);
  });

  it('selectFilteredClips filters by type and search', () => {
    seed();
    const all = selectFilteredClips(useEditorStore.getState());
    expect(all).toHaveLength(3);

    const vids = selectFilteredClips({ ...useEditorStore.getState(), clipFilter: 'vid' });
    expect(vids.map((r) => r.clip.id)).toEqual(['VID-002']);

    const imgs = selectFilteredClips({ ...useEditorStore.getState(), clipFilter: 'img' });
    expect(imgs).toHaveLength(2);

    const search = selectFilteredClips({ ...useEditorStore.getState(), clipSearch: 'gamma' });
    expect(search).toHaveLength(1);
    expect(search[0].clip.id).toBe('IMG-003');
  });

  it('selectActiveClipIndex follows the playhead', () => {
    seed();
    expect(selectActiveClipIndex({ clips: useEditorStore.getState().clips, currentTime: 0 })).toBe(0);
    expect(selectActiveClipIndex({ clips: useEditorStore.getState().clips, currentTime: 15 })).toBe(1);
    expect(selectActiveClipIndex({ clips: useEditorStore.getState().clips, currentTime: 29 })).toBe(2);
  });

  it('undo history is capped and independent of unrelated UI state', () => {
    seed();
    for (let i = 0; i < 60; i++) {
      useEditorStore.getState().setClipMotion(0, i % 2 === 0 ? 'zoom-out' : 'zoom-in');
    }
    expect(useEditorStore.getState().undoCount).toBe(50);

    useEditorStore.getState().setActiveTab('sfx');
    expect(useEditorStore.getState().activeTab).toBe('sfx');
    // UI-only action should not push undo
    expect(useEditorStore.getState().undoCount).toBe(50);
  });

  it('parses and loads the IE0002-shaped projects via parseStudioProject', () => {
    const p = parseStudioProject([
      { index: 1, id: 'IMG-001', start: 0, end: 5 },
      { index: 2, id: 'IMG-002', start: 5, end: 12 },
    ]);
    useEditorStore.getState().loadProject(p);
    expect(useEditorStore.getState().totalDuration).toBe(12);
  });

  it('applyParsedScript times clips by syllable weight', () => {
    useEditorStore.getState().applyParsedScript([
      {
        index: 1,
        id: 'IMG-001',
        isHybridVid: false,
        archetype: 'SCENE',
        text: 'one',
        motion: 'zoom-in',
        transition: 'cut',
        label: 'A',
        start: 0,
        end: 5,
      },
      {
        index: 2,
        id: 'IMG-002',
        isHybridVid: false,
        archetype: 'SCENE',
        text: 'two three four five six seven',
        motion: 'zoom-in',
        transition: 'cut',
        label: 'B',
        start: 0,
        end: 5,
      },
    ]);
    const clips = useEditorStore.getState().clips;
    expect(clips).toHaveLength(2);
    expect(clips[0].start).toBe(0);
    expect(clips[1].end).toBeGreaterThan(clips[0].end);
    expect((clips[0] as { captionChunks?: unknown[] }).captionChunks?.length ?? 0).toBeGreaterThan(0);
  });

  it('updates caption style and typography settings', () => {
    useEditorStore.getState().setCaptionStyle('doc-box');
    expect(useEditorStore.getState().captionStyle).toBe('doc-box');
    useEditorStore.getState().setCapFontSize(64);
    expect(useEditorStore.getState().capFontSize).toBe(64);
    useEditorStore.getState().setCapYPos(0.5);
    expect(useEditorStore.getState().capYPos).toBe(0.5);
    useEditorStore.getState().setCapHighlightColor('#FF0000');
    expect(useEditorStore.getState().capHighlightColor).toBe('#FF0000');
    useEditorStore.getState().setCapFontFamily('Roboto');
    expect(useEditorStore.getState().capFontFamily).toBe('Roboto');
  });

  it('bindMediaFiles matches IMG/VID ids onto clips and preserves captionChunks/keyframes and additive batches', () => {
    seed();
    useEditorStore.getState().applyZoomToClip(0, 'in');
    useEditorStore.getState().bindMediaFiles([{ name: 'IMG-001.png' }], false);
    // Second batch from a separate videos folder must NOT wipe IMG-001.png
    useEditorStore.getState().bindMediaFiles([{ name: 'VID-002.mp4' }], false);
    const clips = useEditorStore.getState().clips;
    expect(clips[0].mediaName).toBe('IMG-001.png');
    expect(clips[1].mediaName).toBe('VID-002.mp4');
    expect(clips[0].useKeyframes).toBe(true);
    expect((clips[0].captionChunks?.length ?? 0)).toBeGreaterThan(0);
    expect(useEditorStore.getState().undoCount).toBeGreaterThan(1);
  });

  it('loadProject builds captionChunks immediately and applyVoiceSnapClips preserves them', () => {
    seed();
    const loaded = useEditorStore.getState().clips;
    expect((loaded[0].captionChunks?.length ?? 0)).toBeGreaterThan(0);
    useEditorStore.getState().applyZoomToClip(0, 'in');
    const snappedInput = loaded.map((c) => ({
      ...useEditorStore.getState().clips[c.index - 1],
      captionChunks: [{ start: c.start, end: c.end, words: [{ word: 'test', start: c.start, end: c.end }] }],
    }));
    useEditorStore.getState().applyVoiceSnapClips(snappedInput, 30, 'voice-energy');
    const after = useEditorStore.getState().clips;
    expect(after[0].captionChunks?.[0].words[0].word).toBe('test');
    expect(after[0].useKeyframes).toBe(true);
  });

  it('sets per-clip transition duration and resets to global', () => {
    seed();
    useEditorStore.getState().setClipTransition(0, 'wipe');
    useEditorStore.getState().setClipTransDur(0, 0.55);
    expect(useEditorStore.getState().clips[0].transDur).toBe(0.55);
    useEditorStore.getState().setClipTransDur(0, null);
    expect(useEditorStore.getState().clips[0].transDur).toBeNull();
  });

  it('clamps transition duration to 0–3s', () => {
    seed();
    useEditorStore.getState().setClipTransDur(1, 9);
    expect(useEditorStore.getState().clips[1].transDur).toBe(3);
    useEditorStore.getState().setClipTransDur(1, 0);
    expect(useEditorStore.getState().clips[1].transDur).toBe(0);
  });

  it('upserts keyframes and enables override', () => {
    seed();
    useEditorStore.getState().upsertClipKeyframe(0, 0, { scale: 1 });
    useEditorStore.getState().upsertClipKeyframe(0, 2, { scale: 1.2 });
    const c = useEditorStore.getState().clips[0];
    expect(c.keyframes).toHaveLength(2);
    expect(c.useKeyframes).toBe(true);
  });

  it('applyZoomToClip inserts scale keys', () => {
    seed();
    useEditorStore.getState().applyZoomToClip(0, 'in');
    const c = useEditorStore.getState().clips[0];
    expect(c.keyframes?.length).toBeGreaterThanOrEqual(2);
    expect(c.useKeyframes).toBe(true);
    const scales = c.keyframes!.map((k) => k.props.scale).filter((s) => s != null);
    expect(Math.min(...scales)).toBeCloseTo(1);
    expect(Math.max(...scales)).toBeCloseTo(1.15);
  });

  it('clearClipKeyframes disables override', () => {
    seed();
    useEditorStore.getState().applyZoomToClip(0, 'out');
    useEditorStore.getState().clearClipKeyframes(0);
    const c = useEditorStore.getState().clips[0];
    expect(c.keyframes).toHaveLength(0);
    expect(c.useKeyframes).toBe(false);
  });

  it('removeClipKeyframe disables override when fewer than 2 remain', () => {
    seed();
    useEditorStore.getState().upsertClipKeyframe(0, 0, { opacity: 1 });
    useEditorStore.getState().upsertClipKeyframe(0, 1, { opacity: 0.5 });
    const id = useEditorStore.getState().clips[0].keyframes![0].id;
    useEditorStore.getState().removeClipKeyframe(0, id);
    expect(useEditorStore.getState().clips[0].useKeyframes).toBe(false);
  });

  it('setOverlayGeometry updates position and is undoable when not transient', () => {
    seed();
    const before = useEditorStore.getState().undoCount;
    useEditorStore.getState().setOverlayGeometry('GFX-001', { x: 0.25, y: 0.4, w: 0.3, h: 0.12 });
    const o = useEditorStore.getState().overlays[0];
    expect(o.x).toBeCloseTo(0.25);
    expect(o.w).toBeCloseTo(0.3);
    expect(useEditorStore.getState().undoCount).toBe(before + 1);

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().overlays[0].x).toBeUndefined();
  });

  it('setOverlayGeometry transient skips undo', () => {
    seed();
    const before = useEditorStore.getState().undoCount;
    useEditorStore.getState().setOverlayGeometry('GFX-001', { x: 0.5, y: 0.5, w: 0.2, h: 0.1 }, { transient: true });
    expect(useEditorStore.getState().overlays[0].x).toBeCloseTo(0.5);
    expect(useEditorStore.getState().undoCount).toBe(before);
  });

  it('sets overlay shape, theme, and colors, and clears stale color overrides when theme changes', () => {
    seed();
    useEditorStore.getState().setOverlayShape('GFX-001', 'pill');
    useEditorStore.getState().setOverlayTheme('GFX-001', 'neon-cyber');
    useEditorStore.getState().setOverlayColors('GFX-001', { accent: '#FF00FF' });
    let o = useEditorStore.getState().overlays[0];
    expect(o.shape).toBe('pill');
    expect(o.themeId).toBe('neon-cyber');
    expect(o.colors?.accent).toBe('#FF00FF');

    // Selecting another theme clears custom color overrides so the new theme applies cleanly
    useEditorStore.getState().setOverlayTheme('GFX-001', 'parchment');
    o = useEditorStore.getState().overlays[0];
    expect(o.themeId).toBe('parchment');
    expect(o.theme).toBe('parchment');
    expect(o.colors).toBeUndefined();
  });

  it('setOverlayType auto-adapts default anchor unless custom box exists, and resetOverlayBox restores defaults', () => {
    seed();
    useEditorStore.getState().setOverlayType('GFX-001', 'chapter');
    expect(useEditorStore.getState().overlays[0].type).toBe('chapter');
    expect(useEditorStore.getState().overlays[0].position).toBe('center');

    // Manually dragged box stays preserved when switching type until resetOverlayBox
    useEditorStore.getState().setOverlayGeometry('GFX-001', { x: 0.2, y: 0.3, w: 0.4, h: 0.15 });
    useEditorStore.getState().setOverlayType('GFX-001', 'source');
    expect(useEditorStore.getState().overlays[0].type).toBe('source');
    expect(useEditorStore.getState().overlays[0].x).toBeCloseTo(0.2);

    useEditorStore.getState().resetOverlayBox('GFX-001');
    const reset = useEditorStore.getState().overlays[0];
    expect(reset.x).toBeUndefined();
    expect(reset.w).toBeUndefined();
    expect(reset.position).toBe('top-right');
  });

  it('sets and resets overlay entry/exit/inner animations with undo support', () => {
    seed();
    useEditorStore.getState().setOverlayAnim('GFX-001', {
      entry: 'flip-x',
      exit: 'glitch-snap',
      inner: 'typewriter',
      innerExit: 'with-card',
      inDur: 0.5,
    });
    expect(useEditorStore.getState().overlays[0].anim?.entry).toBe('flip-x');
    expect(useEditorStore.getState().overlays[0].anim?.innerExit).toBe('with-card');

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().overlays[0].anim).toBeUndefined();

    useEditorStore.getState().redo();
    expect(useEditorStore.getState().overlays[0].anim?.exit).toBe('glitch-snap');

    useEditorStore.getState().setOverlayAnim('GFX-001', undefined);
    expect(useEditorStore.getState().overlays[0].anim).toBeUndefined();
  });

  it('adds and removes custom themes', () => {
    const theme = useEditorStore.getState().addCustomTheme('Test pack', { accent: '#00FF00' });
    expect(theme.builtIn).toBe(false);
    expect(useEditorStore.getState().customThemes.some((t) => t.id === theme.id)).toBe(true);
    useEditorStore.getState().removeCustomTheme(theme.id);
    expect(useEditorStore.getState().customThemes.some((t) => t.id === theme.id)).toBe(false);
  });

  it('restoreWorkspace restores playhead, tab, and media names', () => {
    useEditorStore.getState().restoreWorkspace({
      project: {
        studioVersion: '3.6.1',
        episodeId: 'IE-R',
        episodeTitle: 'Resumed',
        aspectRatio: '9:16',
        totalDuration: 20,
        captionOffsetSec: 0,
        trailingSilenceSec: 0.25,
        clips: [
          {
            index: 1,
            id: 'IMG-001',
            isHybridVid: false,
            archetype: 'SCENE',
            text: 'x',
            motion: 'zoom-in',
            transition: 'cut',
            label: 'A',
            start: 0,
            end: 20,
            mediaName: 'IMG-001.png',
          },
        ],
        sfxCues: [],
        overlays: [],
        customThemes: [],
      },
      session: {
        playhead: 12.5,
        activeTab: 'gfx',
        selectedOverlayId: 'GFX-009',
        selectedSfxId: null,
        aspectRatio: '9:16',
        playbackRate: 1.5,
      },
    });
    const s = useEditorStore.getState();
    expect(s.currentTime).toBe(12.5);
    expect(s.activeTab).toBe('gfx');
    expect(s.selectedOverlayId).toBe('GFX-009');
    expect(s.playbackRate).toBe(1.5);
    expect(s.collectMediaNames()).toEqual(['IMG-001.png']);
    expect(s.clips[0].mediaName).toBe('IMG-001.png');
  });
});
