import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { SESSION_FILENAME, scanEpisodeFolder } from '../episodeScanner.ts';

const tmpDirs: string[] = [];

function makeTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ink-scan-test-'));
  tmpDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('scanEpisodeFolder', () => {
  it('discovers synced project JSON, mastered voiceover, merged/ media priority, session, and SFX', async () => {
    const dir = makeTmpDir();
    const sfxDir = makeTmpDir();

    const sampleProject = {
      studioVersion: '3.6.1',
      episodeId: 'IE-0025',
      episodeTitle: 'Test Episode',
      aspectRatio: '16:9',
      totalDuration: 10,
      clips: [
        {
          index: 0,
          id: 'IMG-001',
          isHybridVid: false,
          archetype: 'SCENE',
          text: 'First line',
          motion: 'zoom-in',
          transition: 'cut',
          label: 'HOOK',
          start: 0,
          end: 5,
        },
        {
          index: 1,
          id: 'VID-002',
          isHybridVid: true,
          archetype: 'CODE_CARD',
          text: 'Second line',
          motion: 'static-pop',
          transition: 'dissolve',
          label: 'CARD',
          start: 5,
          end: 10,
        },
      ],
      sfxCues: [],
      overlays: [],
    };

    // Auxiliary JSON should be ignored; _studio_project_synced.json should beat _studio_project.json
    fs.writeFileSync(path.join(dir, 'IE-0025_antigravity_manifest.json'), JSON.stringify({ clips: [] }));
    fs.writeFileSync(path.join(dir, 'IE-0025_studio_project.json'), JSON.stringify({ ...sampleProject, episodeTitle: 'Old' }));
    fs.writeFileSync(path.join(dir, 'IE-0025_studio_project_synced.json'), JSON.stringify(sampleProject));
    fs.writeFileSync(path.join(dir, SESSION_FILENAME), JSON.stringify({ version: 1, project: sampleProject }));

    // Audio priority: full_master.mp3 > voiceover.mp3
    fs.writeFileSync(path.join(dir, 'voiceover.mp3'), 'raw');
    fs.writeFileSync(path.join(dir, 'full_master.mp3'), 'master');
    fs.writeFileSync(path.join(dir, 'bgm.mp3'), 'music');

    // Visuals + ignored directories
    fs.mkdirSync(path.join(dir, 'merged'));
    fs.mkdirSync(path.join(dir, 'qa'));
    fs.writeFileSync(path.join(dir, 'IMG-001.jpg'), 'img');
    fs.writeFileSync(path.join(dir, 'merged', 'VID-002.mp4'), 'vid');
    fs.writeFileSync(path.join(dir, 'qa', 'VID-002_click_preview.png'), 'ignore');
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'ignore');

    fs.writeFileSync(path.join(sfxDir, 'whoosh_soft_1.wav'), 'wav');

    const res = await scanEpisodeFolder(dir, sfxDir);

    expect(path.basename(res.projectJsonPath!)).toBe('IE-0025_studio_project_synced.json');
    expect(res.sessionJsonText).toContain('Test Episode');
    expect(res.voiceoverName).toBe('full_master.mp3');
    expect(res.voiceoverUrl).toMatch(/^ink-media:\/\/local\?path=/);
    expect(res.bgmName).toBe('bgm.mp3');

    // merged/VID-002.mp4 should appear ahead of root IMG-001.jpg, and qa/ must be excluded
    expect(res.mediaFiles.map((m) => m.relativePath)).toEqual(['merged/VID-002.mp4', 'IMG-001.jpg']);
    expect(res.mediaFiles[0].mediaUrl).toContain(encodeURIComponent(path.join(dir, 'merged', 'VID-002.mp4')));

    expect(res.sfxFiles.map((s) => s.name)).toEqual(['whoosh_soft_1.wav']);
  });
});
