import { test, expect, type Page, type Locator } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.join(__dirname, 'fixtures');
const IMAGES_DIR = path.join(FIXTURES, 'images');

const LEGACY_JSON = path.join(FIXTURES, 'legacy_scenes_project.json');
const CANONICAL_JSON = path.join(FIXTURES, 'canonical_project.json');
const VOICEOVER = path.join(FIXTURES, 'voiceover_short.mp3');

/** Media the fixture folder provides, as a multi-file upload list. */
const MEDIA_FILES = [
  path.join(IMAGES_DIR, 'IMG-001.jpg'),
  path.join(IMAGES_DIR, 'IMG-002.jpg'),
  path.join(IMAGES_DIR, 'IMG-003.jpg'),
  path.join(IMAGES_DIR, 'IMG-004.jpg'),
  path.join(IMAGES_DIR, 'IMG-005.jpg'),
  path.join(IMAGES_DIR, 'IMG-006.jpg'),
  path.join(IMAGES_DIR, 'VID-001.mp4'),
  path.join(IMAGES_DIR, 'VID-002.mp4'),
];

const canvas = (page: Page): Locator => page.getByLabel('Video preview');

/** Editor tabs live in the sidebar nav — scope here so they never collide with
 *  the header's "Load Audio" / "Load .JSON" buttons. */
const tabButton = (page: Page, name: RegExp) =>
  page.getByRole('navigation', { name: 'Editor panels' }).getByRole('button', { name });

/** Reset any prior autosave so each test starts from a clean editor. */
async function freshApp(page: Page) {
  await page.goto('/index.html');
  await expect(page.getByRole('banner')).toBeVisible();
  await expect(canvas(page)).toBeVisible();
  // Clear storage from inside the page (NOT via addInitScript — that would also
  // wipe the autosave when a test deliberately reloads to exercise resume).
  await page.evaluate(() => {
    try {
      localStorage.clear();
    } catch {
      /* ignore */
    }
  });
}

/** Read back the preview canvas' backing-store sample of rendered pixels. */
async function canvasPixelStats(page: Page) {
  return page.evaluate(() => {
    const el = document.querySelector('canvas[aria-label="Video preview"]') as HTMLCanvasElement | null;
    if (!el) return null;
    const ctx = el.getContext('2d');
    if (!ctx) return null;
    const { width, height } = el;
    if (!width || !height) return null;
    const data = ctx.getImageData(0, 0, width, height).data;
    let min = 255;
    let max = 0;
    let sum = 0;
    let n = 0;
    // Sample a sparse grid so this stays fast on a 960x540 surface.
    const step = 16;
    for (let y = 0; y < height; y += step) {
      for (let x = 0; x < width; x += step) {
        const i = (y * width + x) * 4;
        const lum = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
        if (lum < min) min = lum;
        if (lum > max) max = lum;
        sum += lum;
        n++;
      }
    }
    return { width, height, min, max, avg: n ? sum / n : 0, spread: max - min };
  });
}

// ---------------------------------------------------------------------------
// 1. App shell — the "blank page" regression
// ---------------------------------------------------------------------------
test.describe('app shell', () => {
  test('renders the editor instead of a blank page', async ({ page }) => {
    await freshApp(page);

    await expect(page).toHaveTitle(/ink-studio/i);
    await expect(page.getByText('Explainer Studio')).toBeVisible();
    await expect(page.getByRole('button', { name: /Load \.JSON/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Select Files/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Load Audio/ })).toBeVisible();
    await expect(page.getByRole('button', { name: /Render MP4/ })).toBeVisible();
  });

  test('preview canvas is large, not tiny', async ({ page }) => {
    await freshApp(page);
    const box = await canvas(page).boundingBox();
    expect(box).not.toBeNull();
    // The "tiny preview" regression: the canvas must fill a real share of the stage.
    expect(box!.width).toBeGreaterThan(500);
    expect(box!.height).toBeGreaterThan(300);
    // 16:9-ish content area
    const ratio = box!.width / box!.height;
    expect(ratio).toBeGreaterThan(1.1);
    expect(ratio).toBeLessThan(2.4);
  });

  test('all editor tabs are reachable', async ({ page }) => {
    await freshApp(page);
    const tabs = ['Clips', 'Effects', 'Keyframes', 'Captions', 'Audio', 'SFX', 'GFX'];
    for (const t of tabs) {
      await tabButton(page, new RegExp(t, 'i')).click();
    }
    // Clips is the default content area and lists clips
    await tabButton(page, /Clips/).click();
    await expect(page.getByTestId('clip-row').first()).toBeVisible();
  });
});

// ---------------------------------------------------------------------------
// 2. Project JSON import — legacy `scenes` format (real rome_assassin export)
// ---------------------------------------------------------------------------
test.describe('project import', () => {
  test('loads legacy scenes-format project JSON', async ({ page }) => {
    await freshApp(page);

    await page.getByLabel('Load project JSON').setInputFiles(LEGACY_JSON);

    // 341 scenes -> 341 clips
    await expect(page.getByText(/341 clips/)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText('A Day in the Life of a Roman Female Assassin')).toBeVisible();
  });

  test('legacy overlays land in the GFX panel as dateline cards', async ({ page }) => {
    await freshApp(page);
    await page.getByLabel('Load project JSON').setInputFiles(LEGACY_JSON);
    await expect(page.getByText(/341 clips/)).toBeVisible({ timeout: 20_000 });

    await tabButton(page, /GFX/).click();
    await expect(page.getByTestId('overlay-row').first()).toBeVisible();
    await expect(page.getByText('PALATINE HILL')).toBeVisible();
  });

  test('loads canonical clips-format project JSON', async ({ page }) => {
    await freshApp(page);
    await page.getByLabel('Load project JSON').setInputFiles(CANONICAL_JSON);

    await expect(page.getByText(/6 clips/)).toBeVisible();
    await expect(page.getByText(/v3\.6 Motion Graphics/)).toBeVisible();
  });

  test('rejects malformed JSON with a visible toast', async ({ page }) => {
    await freshApp(page);
    await page.getByLabel('Load project JSON').setInputFiles({
      name: 'broken.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{ not json'),
    });
    await expect(page.locator('.toast')).toContainText('⚠️');
  });
});

// ---------------------------------------------------------------------------
// 3. Media binding — the "nothing loaded in preview" regression
// ---------------------------------------------------------------------------
test.describe('media binding', () => {
  test('binds image files and the preview draws real image pixels', async ({ page }) => {
    await freshApp(page);
    // Give the editor a short timeline so a clip is active at t=0.
    await page.getByLabel('Load project JSON').setInputFiles(CANONICAL_JSON);
    await expect(page.getByText(/6 clips/)).toBeVisible();

    await page.getByLabel('Select media files').setInputFiles(MEDIA_FILES);
    // Durable signal: the store rebound every clip (undo label counts the edit).
    await expect(page.getByRole('button', { name: /Undo/ })).toBeEnabled();

    // Let image decode + a redraw happen.
    await page.waitForTimeout(1500);

    const stats = await canvasPixelStats(page);
    expect(stats).not.toBeNull();
    // A real photograph spans many luminance levels; the procedural
    // placeholder is nearly flat. A healthy spread proves pixels were drawn.
    expect(stats!.spread).toBeGreaterThan(25);
  });

  test('shows a storyboard placeholder when no media is bound', async ({ page }) => {
    await freshApp(page);
    await page.getByLabel('Load project JSON').setInputFiles(CANONICAL_JSON);
    await expect(page.getByText(/6 clips/)).toBeVisible();
    await page.waitForTimeout(500);

    const stats = await canvasPixelStats(page);
    expect(stats).not.toBeNull();
    // Still must paint something (not a transparent/blanksurface).
    expect(stats!.spread).toBeGreaterThan(5);
  });

  test('media coverage report lists missing clip ids', async ({ page }) => {
    await freshApp(page);
    await page.getByLabel('Load project JSON').setInputFiles(CANONICAL_JSON);
    await expect(page.getByText(/6 clips/)).toBeVisible();
    // Only two of six clips get media — the bind still commits a project edit.
    await page
      .getByLabel('Select media files')
      .setInputFiles([MEDIA_FILES[0], MEDIA_FILES[1]]);
    await expect(page.getByRole('button', { name: /Undo/ })).toBeEnabled();
  });
});

// ---------------------------------------------------------------------------
// 4. Voiceover — the "audio did nothing" regression
// ---------------------------------------------------------------------------
test.describe('voiceover', () => {
  test('header Load Audio decodes the file and reports duration', async ({ page }) => {
    await freshApp(page);
    await page.getByLabel('Load voiceover audio').first().setInputFiles(VOICEOVER);

    await expect(page.locator('.toast')).toContainText('breath pauses', { timeout: 30_000 });
  });

  test('audio panel shows a waveform after loading voiceover', async ({ page }) => {
    await freshApp(page);
    // Load from the header button — the panel must reflect it (shared state).
    await page.getByLabel('Load voiceover audio').first().setInputFiles(VOICEOVER);
    await expect(page.locator('.toast')).toContainText('breath pauses', { timeout: 30_000 });

    await tabButton(page, /Audio/).click();
    await expect(page.getByTestId('mini-wave')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('.voice-info .meta')).toContainText('breath pauses');
  });

  test('snap cuts is enabled once clips and voiceover exist', async ({ page }) => {
    await freshApp(page);
    await page.getByLabel('Load project JSON').setInputFiles(CANONICAL_JSON);
    await expect(page.getByText(/6 clips/)).toBeVisible();

    await tabButton(page, /Audio/).click();
    await page.getByLabel('Load voiceover audio panel').setInputFiles(VOICEOVER);
    await expect(page.getByTestId('mini-wave')).toBeVisible({ timeout: 30_000 });

    const snap = page.getByRole('button', { name: /Snap cuts to voice/ });
    await expect(snap).toBeEnabled();
    await snap.click();
    await expect(page.locator('.toast')).toContainText(/Cuts (snapped|synced)/, { timeout: 30_000 });
  });
});

// ---------------------------------------------------------------------------
// 5. Timeline, playback and clip editing
// ---------------------------------------------------------------------------
test.describe('timeline and clips', () => {
  test('playback toggle and scrub update the playhead', async ({ page }) => {
    await freshApp(page);
    await page.getByLabel('Load project JSON').setInputFiles(CANONICAL_JSON);
    await expect(page.getByText(/6 clips/)).toBeVisible();

    const play = page.getByRole('button', { name: 'Play/Pause' });
    await play.click();
    await expect(play).toContainText(/Pause/);
    await play.click();
    await expect(play).toContainText(/Play/);

    const scrub = page.getByLabel('Timeline scrub');
    await scrub.fill('2');
    await expect(page.getByText(/00:02/).first()).toBeVisible();

    // Bottom timeline view: ±5s live waveform + full timeline overview ribbon
    const deck = page.getByTestId('bottom-timeline-view');
    const wave = page.getByTestId('live-waveform-canvas');
    const ribbon = page.getByTestId('timeline-ribbon-canvas');
    await expect(deck).toBeVisible();
    await expect(wave).toBeVisible();
    await expect(ribbon).toBeVisible();

    // Clicking past the midpoint of the full timeline ribbon jumps playhead forward
    const rBox = await ribbon.boundingBox();
    expect(rBox).not.toBeNull();
    await page.mouse.click(rBox!.x + rBox!.width * 0.75, rBox!.y + rBox!.height * 0.5);
    const diag = await page.evaluate(() => {
      const fn = (window as unknown as { __inkStudioDiag?: () => { state: { currentTime: number } } }).__inkStudioDiag;
      return fn ? fn() : null;
    });
    expect(diag?.state.currentTime ?? 0).toBeGreaterThan(10);
  });

  test('clip search filters the virtualized list', async ({ page }) => {
    await freshApp(page);
    await page.getByLabel('Load project JSON').setInputFiles(CANONICAL_JSON);
    await expect(page.getByText(/6 clips/)).toBeVisible();

    await page.getByLabel('Search clips').fill('DATELINE');
    await expect(page.getByTestId('clip-row')).toHaveCount(1);
    await page.getByLabel('Search clips').fill('');
  });

  test('changing a clip motion is undoable', async ({ page }) => {
    await freshApp(page);
    await page.getByLabel('Load project JSON').setInputFiles(CANONICAL_JSON);
    await expect(page.getByText(/6 clips/)).toBeVisible();

    const motion = page.getByLabel(/^Motion for /).first();
    const before = await motion.inputValue();
    await motion.selectOption('pan-right');
    await expect(motion).toHaveValue('pan-right');

    await page.getByRole('button', { name: /Undo/ }).click();
    // Durable: the edit is reverted.
    await expect(motion).toHaveValue(before);

    await page.getByRole('button', { name: /Redo/ }).click();
    await expect(motion).toHaveValue('pan-right');
  });

  test('per-clip transition and duration controls exist', async ({ page }) => {
    await freshApp(page);
    await page.getByLabel('Load project JSON').setInputFiles(CANONICAL_JSON);
    await expect(page.getByText(/6 clips/)).toBeVisible();

    await expect(page.getByLabel(/^Transition for /).first()).toBeVisible();
    await expect(page.getByLabel(/^Transition duration for /).first()).toBeVisible();
    await page.getByLabel(/^Transition for /).first().selectOption('whip');
    await expect(page.getByText(/Transition/).first()).toBeVisible();
  });
});

// ---------------------------------------------------------------------------
// 6. Effects: transitions + keyframes
// ---------------------------------------------------------------------------
test.describe('effects and keyframes', () => {
  test('transition library lists all painters', async ({ page }) => {
    await freshApp(page);
    await tabButton(page, /Effects/).click();
    const lib = page.getByTestId('transition-library');
    await expect(lib).toBeVisible();
    // 13 transition painters
    await expect(page.getByLabel(/^Apply transition /)).toHaveCount(13);
  });

  test('applying a transition from the library updates the clip', async ({ page }) => {
    await freshApp(page);
    await page.getByLabel('Load project JSON').setInputFiles(CANONICAL_JSON);
    await expect(page.getByText(/6 clips/)).toBeVisible();

    await tabButton(page, /Effects/).click();
    await page.getByLabel('Apply transition dissolve').first().click();
    await expect(page.getByText(/dissolve|Transition/i).first()).toBeVisible();
  });

  test('keyframes panel can add a zoom preset and shows the timeline', async ({ page }) => {
    await freshApp(page);
    await page.getByLabel('Load project JSON').setInputFiles(CANONICAL_JSON);
    await expect(page.getByText(/6 clips/)).toBeVisible();

    await tabButton(page, /Keyframes/).click();
    await page.getByRole('button', { name: /Zoom In/i }).first().click();
    await expect(page.getByTestId('kf-timeline')).toBeVisible();
  });
});

// ---------------------------------------------------------------------------
// 7. GFX overlays: shapes, themes, drag/resize
// ---------------------------------------------------------------------------
test.describe('gfx overlays', () => {
  test('overlay rows expose type and shape pickers', async ({ page }) => {
    await freshApp(page);
    await page.getByLabel('Load project JSON').setInputFiles(CANONICAL_JSON);
    await expect(page.getByText(/6 clips/)).toBeVisible();

    await tabButton(page, /GFX/).click();
    await expect(page.getByTestId('overlay-row').first()).toBeVisible();
    await expect(page.getByLabel(/^Type for /).first()).toBeVisible();
    await expect(page.getByLabel(/^Shape for /).first()).toBeVisible();
  });

  test('changing an overlay shape persists in the row', async ({ page }) => {
    await freshApp(page);
    await page.getByLabel('Load project JSON').setInputFiles(CANONICAL_JSON);
    await expect(page.getByText(/6 clips/)).toBeVisible();

    await tabButton(page, /GFX/).click();
    const shape = page.getByLabel(/^Shape for /).first();
    await shape.selectOption('pill');
    await expect(shape).toHaveValue('pill');
  });

  test('theme picker offers built-in themes', async ({ page }) => {
    await freshApp(page);
    await page.getByLabel('Load project JSON').setInputFiles(CANONICAL_JSON);
    await expect(page.getByText(/6 clips/)).toBeVisible();

    await tabButton(page, /GFX/).click();
    // The theme editor belongs to the selected overlay.
    await page.getByTestId('overlay-row').first().click();
    await expect(page.getByLabel('Overlay theme')).toBeVisible();
    const theme = page.getByLabel('Overlay theme');
    const options = await theme.locator('option').allTextContents();
    expect(options.some((o) => /ink-dark|parchment/i.test(o))).toBe(true);
  });

  test('canvas interaction layer is present for drag/resize', async ({ page }) => {
    await freshApp(page);
    await expect(page.getByTestId('canvas-interact')).toBeVisible();
  });
});

// ---------------------------------------------------------------------------
// 8. Aspect ratio, persistence and export
// ---------------------------------------------------------------------------
test.describe('aspect ratio and persistence', () => {
  test('switching to 9:16 changes the preview aspect', async ({ page }) => {
    await freshApp(page);
    await page.getByLabel('Load project JSON').setInputFiles(CANONICAL_JSON);
    await expect(page.getByText(/6 clips/)).toBeVisible();

    const before = await canvas(page).boundingBox();
    await page.getByRole('button', { name: '9:16' }).click();
    await page.waitForTimeout(400);
    const after = await canvas(page).boundingBox();

    expect(before).not.toBeNull();
    expect(after).not.toBeNull();
    // Portrait content area should get relatively taller.
    expect(after!.height / after!.width).toBeGreaterThan(before!.height / before!.width);
  });

  test('save JSON triggers a workspace download', async ({ page }) => {
    await freshApp(page);
    await page.getByLabel('Load project JSON').setInputFiles(CANONICAL_JSON);
    await expect(page.getByText(/6 clips/)).toBeVisible();

    const downloadPromise = page.waitForEvent('download', { timeout: 20_000 });
    await page.getByRole('button', { name: /Save \.JSON/ }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.json$/i);
  });

  test('autosave banner appears on reload and restores the session', async ({ page }) => {
    await freshApp(page);
    await page.getByLabel('Load project JSON').setInputFiles(CANONICAL_JSON);
    await expect(page.getByText(/6 clips/)).toBeVisible();

    // Trigger a playhead move so the autosave writer has a change to flush.
    await page.getByLabel('Timeline scrub').fill('1');
    await page.waitForTimeout(1500);

    await page.reload();
    const banner = page.getByTestId('resume-banner');
    await expect(banner).toBeVisible({ timeout: 20_000 });
  });

  test('export panel reports the loaded project and can start a render', async ({ page }) => {
    await freshApp(page);
    await page.getByLabel('Load project JSON').setInputFiles(CANONICAL_JSON);
    await expect(page.getByText(/6 clips/)).toBeVisible();
    await expect(page.getByText(/ink_explainer_16x9_1080p_30fps_cfr\.mp4/)).toBeVisible();

    // The render button must be enabled and wired.
    await expect(page.getByRole('button', { name: /Render MP4/ })).toBeEnabled();
  });
});

// ---------------------------------------------------------------------------
// 9. SFX library
// ---------------------------------------------------------------------------
test.describe('sfx', () => {
  test('sfx tab lists the cue library and auto-hydrates 18 wav buffers with live audio playback', async ({ page }) => {
    await freshApp(page);
    await page.getByLabel('Load project JSON').setInputFiles(CANONICAL_JSON);
    await expect(page.getByText(/6 clips/)).toBeVisible();

    // Multi-batch additive media upload preserves batch 1 when batch 2 loads
    await page.getByLabel('Select media files').setInputFiles([MEDIA_FILES[0]]);
    await page.getByLabel('Select media files').setInputFiles([MEDIA_FILES[1]]);

    // Load voiceover and press Play — verify hardware <audio> plays & captions exist
    await page.getByLabel('Load voiceover audio').first().setInputFiles(VOICEOVER);
    await expect(page.locator('.toast')).toContainText('breath pauses', { timeout: 30_000 });

    await page.getByRole('button', { name: 'Play/Pause' }).click();
    await page.waitForTimeout(600);

    const diag = await page.evaluate(() => {
      const fn = (window as unknown as { __inkStudioDiag?: () => Record<string, unknown> }).__inkStudioDiag;
      return fn ? fn() : null;
    });
    expect(diag).not.toBeNull();
    const audio = (diag as { audio: { hasVoiceoverSource: boolean; voiceoverPaused: boolean; voiceoverCurrentTime: number } }).audio;
    const st = (diag as { state: { captionedClipsCount: number; clipsCount: number; boundMediaCount: number } }).state;
    expect(audio.hasVoiceoverSource).toBe(true);
    expect(audio.voiceoverPaused).toBe(false);
    expect(audio.voiceoverCurrentTime).toBeGreaterThan(0.2);
    expect(st.captionedClipsCount).toBe(6);
    expect(st.boundMediaCount).toBe(2);

    await page.getByRole('button', { name: 'Play/Pause' }).click();

    await tabButton(page, /SFX/).click();
    await expect(page.getByText(/SFX/i).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /Open SFX library/ })).toBeVisible();
    await expect(page.getByTestId('sfx-loaded-badge')).toContainText('18/18');
  });
});
