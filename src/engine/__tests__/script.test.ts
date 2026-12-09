import { describe, expect, it } from 'vitest';
import {
  formatClipPresetLine,
  formatClipsAsPreset,
  parseScriptPreset,
  parsedLinesToClips,
} from '../script';

const SAMPLE = `[VID-001 | VID-HOOK | zoom-in | dip-black | WAKE UP: 6:00 AM] Your phone alarm screams at six.
[IMG-001 | SPLIT | zoom-in | whip | 1492: MYTH] Movies claim North America had zero schedules.
[IMG-002 | DIAGRAM] Plain defaults apply here.
random line without a header
[IMG-003 | SCENE | static-pop | pop | LABEL] Text with [SRC-1] and (SRC-2) and [pause 0.5s] noise.`;

describe('parseScriptPreset', () => {
  it('parses headed lines with full metadata', () => {
    const lines = parseScriptPreset(SAMPLE);
    expect(lines.length).toBeGreaterThanOrEqual(4);

    expect(lines[0]).toMatchObject({
      id: 'VID-001',
      isHybridVid: true,
      archetype: 'VID-HOOK',
      motion: 'zoom-in',
      transition: 'dip-black',
      label: 'WAKE UP: 6:00 AM',
      text: 'Your phone alarm screams at six.',
    });

    expect(lines[1].id).toBe('IMG-001');
    expect(lines[1].isHybridVid).toBe(false);
    expect(lines[1].transition).toBe('whip');
  });

  it('fills defaults when header fields are missing', () => {
    const lines = parseScriptPreset('[IMG-002 | DIAGRAM] Plain defaults apply here.');
    expect(lines[0].motion).toBe('zoom-out'); // parsed.length === 0 → zoom-out
    expect(lines[0].transition).toBe('pop'); // DIAGRAM → pop
    expect(lines[0].label).toBe('IMG-002');
    expect(lines[0].archetype).toBe('DIAGRAM');
  });

  it('auto-ids headerless lines', () => {
    const lines = parseScriptPreset('Just a plain narration sentence.');
    expect(lines).toHaveLength(1);
    expect(lines[0].id).toBe('IMG-001');
    expect(lines[0].archetype).toBe('SCENE');
    expect(lines[0].text).toBe('Just a plain narration sentence.');
  });

  it('strips SRC markers and pause notes from body text', () => {
    const lines = parseScriptPreset(
      '[IMG-003 | SCENE | static-pop | pop | LABEL] Text with [SRC-1] and (SRC-2) and [pause 0.5s] noise.',
    );
    expect(lines[0].text).toBe('Text with and and noise.');
    expect(lines[0].text).not.toMatch(/SRC|pause/i);
  });

  it('clamps unknown motion/transition values', () => {
    const lines = parseScriptPreset('[IMG-001 | SCENE | not-a-motion | not-a-trans | L] body text here');
    expect(['zoom-in', 'zoom-out', 'pan-right', 'pan-left', 'static-pop']).toContain(lines[0].motion);
    expect(['dissolve', 'whip', 'pop', 'dip-black', 'cut']).toContain(lines[0].transition);
  });

  it('round-trips through formatClipPresetLine', () => {
    const lines = parseScriptPreset(
      '[VID-007 | VID-DATA | static-pop | pop | STATS] Numbers matter in documentaries.',
    );
    const clips = parsedLinesToClips(lines);
    const text = formatClipPresetLine(clips[0]);
    const again = parseScriptPreset(text);
    expect(again[0].id).toBe('VID-007');
    expect(again[0].text).toBe('Numbers matter in documentaries.');
    expect(formatClipsAsPreset(clips).split('\n')).toHaveLength(1);
  });

  it('parses the IE-0007 sample header lines', () => {
    const lines = parseScriptPreset(
      [
        '[VID-001 | VID-HOOK | zoom-in | dip-black | WAKE UP: 6:00 AM] Your phone alarm screams at six in the morning.',
        '[IMG-001 | SPLIT | zoom-in | whip | 1492: MYTH VS REALITY] Movies claim North America before fourteen ninety-two.',
        '[VID-002 | VID-HOOK | zoom-in | dissolve | 24-HOUR DAILY CLOCK] But archaeology reveals a different routine.',
      ].join('\n'),
    );
    expect(lines).toHaveLength(3);
    expect(lines.filter((l) => l.isHybridVid)).toHaveLength(2);
    expect(lines[1].label).toBe('1492: MYTH VS REALITY');
  });
});

describe('parsedLinesToClips', () => {
  it('assigns sequential indices and placeholder timings', () => {
    const clips = parsedLinesToClips(parseScriptPreset('[IMG-001 | SCENE] a\n[IMG-002 | SCENE] b'));
    expect(clips[0].index).toBe(1);
    expect(clips[1].index).toBe(2);
    expect(clips[0].start).toBe(0);
    expect(clips[0].end).toBe(5);
  });
});
