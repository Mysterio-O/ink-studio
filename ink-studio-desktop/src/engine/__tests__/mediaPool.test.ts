import { describe, expect, it } from 'vitest';
import { bindMediaToClips, buildMediaPool, mediaCoverage } from '../mediaPool';
import type { Clip } from '../../types/project';

function clip(id: string, isHybridVid = false): Clip {
  return {
    index: 1,
    id,
    isHybridVid,
    archetype: isHybridVid ? 'VID-ACTION' : 'SCENE',
    text: 'x',
    motion: 'zoom-in',
    transition: 'cut',
    label: id,
    start: 0,
    end: 5,
  };
}

describe('buildMediaPool', () => {
  it('buckets files by canonical id', () => {
    const pool = buildMediaPool([
      { name: 'IMG-001.jpg' },
      { name: 'vid_002.mp4' },
      { name: 'IMG-001_dup.png' },
      { name: 'random.jpg' },
    ]);
    expect(pool.byId.get('IMG-001')?.name).toBe('IMG-001.jpg');
    expect(pool.byId.get('VID-002')?.name).toBe('vid_002.mp4');
    expect(pool.unmatched.map((f) => f.name).sort()).toEqual(['IMG-001_dup.png', 'random.jpg']);
  });
});

describe('bindMediaToClips', () => {
  it('prefers exact id matches over sequential order', () => {
    const bound = bindMediaToClips(
      [clip('VID-001', true), clip('IMG-001'), clip('IMG-002')],
      [{ name: 'IMG-002.png' }, { name: 'VID-001.mp4' }, { name: 'IMG-001.jpg' }],
      { allowSequential: false },
    );
    expect(bound[0].mediaName).toBe('VID-001.mp4');
    expect(bound[0].mediaKind).toBe('video');
    expect(bound[1].mediaName).toBe('IMG-001.jpg');
    expect(bound[1].mediaKind).toBe('image');
    expect(bound[2].mediaName).toBe('IMG-002.png');
  });

  it('fills unmatched clips sequentially when allowed', () => {
    const bound = bindMediaToClips(
      [clip('IMG-001'), clip('IMG-002'), clip('IMG-003')],
      [{ name: 'IMG-001.jpg' }, { name: 'extra_1.png' }, { name: 'extra_2.png' }],
    );
    expect(bound[0].mediaName).toBe('IMG-001.jpg');
    expect(bound[1].mediaName).toBe('extra_1.png');
    expect(bound[2].mediaName).toBe('extra_2.png');
  });

  it('reports coverage and missing ids', () => {
    const bound = bindMediaToClips(
      [clip('IMG-001'), clip('IMG-002')],
      [{ name: 'IMG-001.jpg' }],
      { allowSequential: false },
    );
    const cov = mediaCoverage(bound);
    expect(cov).toEqual({ bound: 1, total: 2, missingIds: ['IMG-002'] });
  });

  it('marks video vs image from extension', () => {
    const bound = bindMediaToClips([clip('VID-001', true)], [{ name: 'VID-001.webm' }], {
      allowSequential: false,
    });
    expect(bound[0].mediaKind).toBe('video');
  });

  it('matches CODE-## ids and explicit assetFile names and preserves prior bindings across batches', () => {
    const c1: Clip = { ...clip('IMG-001'), mediaName: 'IMG-001.jpg' };
    const c2: Clip = {
      ...clip('CODE-01', true),
      assetFile: 'rome_assassin_code_01_rewind.mp4',
    };
    const bound = bindMediaToClips([c1, c2], [{ name: 'rome_assassin_code_01_rewind.mp4' }], {
      allowSequential: false,
    });
    expect(bound[0].mediaName).toBe('IMG-001.jpg');
    expect(bound[1].mediaName).toBe('rome_assassin_code_01_rewind.mp4');
    expect(bound[1].mediaKind).toBe('video');
  });
});
