import { describe, expect, it } from 'vitest';
import {
  ProjectParseError,
  normalizeClip,
  normalizeOverlay,
  parseStudioProject,
  parseStudioProjectText,
  serializeStudioProject,
} from '../project';
import preset from '../../data/ie0002_preset.json';

describe('normalizeClip', () => {
  it('fills defaults from a partial clip', () => {
    const c = normalizeClip({ id: 'VID-007', start: 2, end: 5 }, 7);
    expect(c.index).toBe(7);
    expect(c.id).toBe('VID-007');
    expect(c.isHybridVid).toBe(true);
    expect(c.motion).toBe('zoom-in');
    expect(c.transition).toBe('cut');
    expect(c.start).toBe(2);
    expect(c.end).toBe(5);
  });

  it('preserves motionRaw when present', () => {
    const c = normalizeClip({ index: 1, id: 'IMG-001', start: 0, end: 1, motionRaw: 'raw' }, 1);
    expect(c.motionRaw).toBe('raw');
  });

  it('rejects non-objects', () => {
    expect(() => normalizeClip('nope', 1)).toThrow(ProjectParseError);
  });
});

describe('normalizeOverlay', () => {
  it('defaults position by overlay type', () => {
    expect(normalizeOverlay({ type: 'source' }, 0).position).toBe('top-right');
    expect(normalizeOverlay({ type: 'chapter' }, 0).position).toBe('center');
    expect(normalizeOverlay({ type: 'dateline' }, 0).position).toBe('lower-left');
    expect(normalizeOverlay({ type: 'stat' }, 0).position).toBe('top-left');
  });

  it('clamps unknown enum values to defaults', () => {
    const o = normalizeOverlay({ type: 'stat', accent: 'neon', theme: 'chrome', position: 'moon' }, 0);
    expect(o.accent).toBe('gold');
    expect(o.theme).toBe('dark');
    expect(o.position).toBe('top-left');
  });
});

describe('parseStudioProject', () => {
  it('parses a bare clips array (legacy loader path)', () => {
    const p = parseStudioProject([
      { index: 1, id: 'IMG-001', start: 0, end: 4, text: 'hi' },
      { index: 2, id: 'IMG-002', start: 4, end: 8, text: 'yo' },
    ]);
    expect(p.clips).toHaveLength(2);
    expect(p.totalDuration).toBe(8);
    expect(p.sfxCues).toEqual([]);
    expect(p.overlays).toEqual([]);
    expect(p.aspectRatio).toBe('16:9');
  });

  it('parses a full project with sfx and overlays', () => {
    const p = parseStudioProject({
      episodeId: 'IE-TEST',
      episodeTitle: 'Test',
      totalDuration: 12,
      clips: [{ index: 1, id: 'IMG-001', start: 0, end: 12 }],
      sfxCues: [{ id: 'SFX-001', file: 'tick.wav', time: 1, volumeDb: -12 }],
      overlays: [{ id: 'GFX-001', type: 'stat', title: '$1', start: 0.5, duration: 2 }],
    });
    expect(p.episodeId).toBe('IE-TEST');
    expect(p.sfxCues[0].volumeDb).toBe(-12);
    expect(p.sfxCues[0].enabled).toBe(true);
    expect(p.overlays[0].type).toBe('stat');
    expect(p.overlays[0].accent).toBe('gold');
    expect(p.totalDuration).toBe(12);
  });

  it('rejects end < start', () => {
    expect(() =>
      parseStudioProject({ clips: [{ index: 1, id: 'IMG-001', start: 5, end: 1 }] }),
    ).toThrow(ProjectParseError);
  });

  it('rejects missing clips', () => {
    expect(() => parseStudioProject({ totalDuration: 1 })).toThrow(ProjectParseError);
  });

  it('strips BOM in text parser', () => {
    const p = parseStudioProjectText('\uFEFF{"clips":[{"id":"IMG-001","start":0,"end":1}]}');
    expect(p.clips).toHaveLength(1);
  });

  it('throws on invalid JSON text', () => {
    expect(() => parseStudioProjectText('{not json')).toThrow(ProjectParseError);
  });

  it('maps generator projectName, reviewId, and chapter fields', () => {
    const p = parseStudioProject({
      projectName: 'IE-0024 — The Bizarre Reason Your Brain Dreams',
      reviewId: 'IE-0024',
      clips: [{ id: 'VID-001', chapter: 'Chapter 1: THE NIGHT TRAP', start: 0, end: 6.4 }],
    });
    expect(p.episodeId).toBe('IE-0024');
    expect(p.episodeTitle).toBe('IE-0024 — The Bizarre Reason Your Brain Dreams');
    expect(p.clips[0].label).toBe('Chapter 1: THE NIGHT TRAP');
  });
});

describe('serializeStudioProject', () => {
  it('round-trips a parsed project with 2-decimal times and overlay animations', () => {
    const original = parseStudioProject({
      studioVersion: '3.6.1',
      episodeId: 'IE-RT',
      episodeTitle: 'Round Trip',
      aspectRatio: '9:16',
      totalDuration: 10,
      captionOffsetSec: 0.25,
      trailingSilenceSec: 0.5,
      clips: [{ index: 1, id: 'VID-001', isHybridVid: true, start: 0, end: 10, motion: 'pan-left', transition: 'whip' }],
      sfxCues: [{ id: 'SFX-001', file: 'a.wav', time: 1.23, volumeDb: -6 }],
      overlays: [
        {
          id: 'GFX-001',
          type: 'compare',
          title: 'X',
          start: 1.11,
          duration: 3.33,
          anim: {
            entry: 'pop-spring',
            exit: 'slide-down',
            inner: 'counter-roll',
            innerExit: 'reverse-stagger',
            inDur: 0.42,
            outDur: 0.28,
            stagger: 0.14,
          },
        },
      ],
    });
    const roundTripped = parseStudioProject(JSON.parse(serializeStudioProject(original)));
    expect(roundTripped).toEqual(original);
  });

  it('serialize is idempotent after rounding', () => {
    const parsed = parseStudioProject({
      clips: [{ index: 1, id: 'IMG-001', start: 0, end: 1 }],
      sfxCues: [{ id: 'SFX-001', file: 'a.wav', time: 1.23456, offsetSec: 0.999 }],
      overlays: [{ id: 'GFX-001', type: 'stat', start: 2.3456, duration: 3.999, offsetSec: 0.555 }],
    });
    const once = serializeStudioProject(parsed);
    const twice = serializeStudioProject(parseStudioProject(JSON.parse(once)));
    expect(twice).toBe(once);
  });

  it('rounds sfx/overlay times to 2 decimals like v3.6.1 save', () => {
    const json = serializeStudioProject(
      parseStudioProject({
        clips: [{ index: 1, id: 'IMG-001', start: 0, end: 1 }],
        sfxCues: [{ id: 'SFX-001', file: 'a.wav', time: 1.23456, offsetSec: 0.999 }],
        overlays: [{ id: 'GFX-001', type: 'stat', start: 2.3456, duration: 3.999, offsetSec: 0.555 }],
      }),
    );
    const data = JSON.parse(json);
    expect(data.sfxCues[0].time).toBe(1.23);
    expect(data.sfxCues[0].offsetSec).toBe(1.0);
    expect(data.overlays[0].start).toBe(2.35);
    expect(data.overlays[0].duration).toBe(4.0);
    expect(data.overlays[0].offsetSec).toBe(0.56);
  });
});

describe('IE0002 preset asset', () => {
  it('loads 110 clips and passes schema validation', () => {
    expect(Array.isArray(preset)).toBe(true);
    expect(preset).toHaveLength(110);
    const project = parseStudioProject(preset);
    expect(project.clips).toHaveLength(110);
    expect(project.totalDuration).toBe(640);
    // first clip is the VID-001 hook from the documentary episode
    expect(project.clips[0].id).toBe('VID-001');
    expect(project.clips[0].isHybridVid).toBe(true);
    expect(project.clips[109].id).toBe('IMG-096');
  });

  it('has contiguous non-decreasing clip times', () => {
    const project = parseStudioProject(preset);
    for (let i = 1; i < project.clips.length; i++) {
      expect(project.clips[i].start).toBeGreaterThanOrEqual(project.clips[i - 1].start);
      expect(project.clips[i].end).toBeGreaterThan(project.clips[i].start);
    }
    expect(project.clips[0].start).toBe(0);
    expect(project.clips[project.clips.length - 1].end).toBe(640);
  });
});

describe('legacy generator format (scenes + style overlays)', () => {
  const legacy = {
    projectTitle: 'A Day in the Life of a Roman Female Assassin',
    channel: 'IE',
    aspectRatio: '16:9',
    fps: 30,
    totalWords: 2556,
    totalDuration: 1236.48,
    characters: ['@Veria', '@Varo'],
    overlays: [
      {
        id: 'GFX-01',
        style: 'location_stamp',
        start: 0.0,
        end: 4.0,
        position: 'top-left',
        title: 'PALATINE HILL',
        subtitle: 'DUSK — ROME, 62 AD',
      },
    ],
    scenes: [
      {
        id: 'VID-001',
        isHybridVid: true,
        isCodeRender: false,
        section: 'BEAT 1 | COLD OPEN — IN MEDIA RES | 0:00–1:45',
        text: 'Dusk settles over the Palatine Hill.',
        words: 6,
        start: 0.0,
        end: 2.88,
        motion: 'zoom-in',
        transition: 'dissolve',
      },
      {
        id: 'IMG-001',
        isHybridVid: false,
        isCodeRender: false,
        section: 'BEAT 1 | COLD OPEN',
        text: 'Inside a torchlit marble courtyard,',
        words: 5,
        start: 2.88,
        end: 5.28,
        motion: 'pan-right',
        transition: 'cut',
      },
    ],
  };

  it('accepts `scenes` in place of `clips`', () => {
    const project = parseStudioProject(legacy);
    expect(project.clips).toHaveLength(2);
    expect(project.clips[0].id).toBe('VID-001');
    expect(project.clips[0].isHybridVid).toBe(true);
    expect(project.clips[1].id).toBe('IMG-001');
    expect(project.clips[0].start).toBe(0);
    expect(project.clips[1].end).toBe(5.28);
  });

  it('maps projectTitle to episodeTitle and channel to episodeId', () => {
    const project = parseStudioProject(legacy);
    expect(project.episodeTitle).toBe('A Day in the Life of a Roman Female Assassin');
    expect(project.episodeId).toBe('IE');
  });

  it('uses scene `section` as the clip label', () => {
    const project = parseStudioProject(legacy);
    expect(project.clips[0].label).toBe('BEAT 1 | COLD OPEN — IN MEDIA RES | 0:00–1:45');
    expect(project.clips[1].label).toBe('BEAT 1 | COLD OPEN');
  });

  it('maps legacy overlay `style: location_stamp` to type `dateline`', () => {
    const project = parseStudioProject(legacy);
    expect(project.overlays).toHaveLength(1);
    expect(project.overlays[0].type).toBe('dateline');
    expect(project.overlays[0].title).toBe('PALATINE HILL');
    expect(project.overlays[0].subtitle).toBe('DUSK — ROME, 62 AD');
    expect(project.overlays[0].position).toBe('top-left');
  });

  it('derives overlay duration from end - start', () => {
    const project = parseStudioProject(legacy);
    expect(project.overlays[0].start).toBe(0);
    expect(project.overlays[0].duration).toBe(4);
  });

  it('takes totalDuration from the root when present', () => {
    const project = parseStudioProject(legacy);
    expect(project.totalDuration).toBe(1236.48);
  });

  it('accepts explicit canonical `type`/`duration` unchanged', () => {
    const project = parseStudioProject({
      clips: [{ id: 'IMG-001', start: 0, end: 2 }],
      overlays: [{ id: 'GFX-1', type: 'stat', title: '$5', start: 0.2, duration: 3.5 }],
    });
    expect(project.overlays[0].type).toBe('stat');
    expect(project.overlays[0].duration).toBe(3.5);
  });

  it('maps legacy snake_case style aliases', () => {
    const project = parseStudioProject({
      clips: [{ id: 'IMG-001', start: 0, end: 2 }],
      overlays: [
        { id: 'A', style: 'lower_third', start: 0, end: 1 },
        { id: 'B', style: 'stat_row', start: 0, end: 1 },
        { id: 'C', style: 'unknown_style', start: 0, end: 1 },
      ],
    });
    expect(project.overlays[0].type).toBe('lower-third');
    expect(project.overlays[1].type).toBe('stat-row');
    expect(project.overlays[2].type).toBe('stat');
  });

  it('still rejects a root with neither clips nor scenes', () => {
    expect(() => parseStudioProject({ projectTitle: 'x' })).toThrow(ProjectParseError);
  });
});
