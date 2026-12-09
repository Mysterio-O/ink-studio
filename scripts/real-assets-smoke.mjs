/**
 * Real-asset smoke test: load the actual ancient-female-assasin project
 * (341 legacy-format scenes), bind real images, decode the real voiceover,
 * and verify the preview paints real pixels at a sane size.
 * Run: node scripts/real-assets-smoke.mjs
 */
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const ASSETS = 'E:/youtube/ink explaining/doc/ancient-female-assasin';
const BASE = process.env.SMOKE_BASE ?? 'http://localhost:8081';

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
await page.addInitScript(() => {
  try {
    localStorage.clear();
  } catch {
    /* ignore */
  }
});

const results = {};
const consoleErrors = [];
page.on('console', (m) => {
  if (m.type() === 'error') consoleErrors.push(m.text());
});

try {
  await page.goto(`${BASE}/index.html`);
  await page.waitForTimeout(1200);

  // 1. Load the REAL legacy-format project JSON (341 scenes).
  await page
    .getByLabel('Load project JSON')
    .setInputFiles(path.join(ASSETS, 'rome_assassin_studio_project.json'));
  await page.waitForTimeout(2500);
  const body = await page.locator('body').innerText();
  results.legacyLoaded341Clips = /341 clips/.test(body);
  results.legacyTitleShown = body.includes('A Day in the Life of a Roman Female Assassin');

  // 2. Bind a batch of REAL images.
  const imgs = fs
    .readdirSync(path.join(ASSETS, 'images'))
    .filter((f) => /\.jpe?g$/i.test(f))
    .slice(0, 40)
    .map((f) => path.join(ASSETS, 'images', f));
  await page.getByLabel('Select media files').setInputFiles(imgs);
  await page.waitForTimeout(5000);
  const afterMedia = await page.locator('body').innerText();
  results.mediaBindToast = /Bound \d+ media files/.test(afterMedia);

  // 3. Load the REAL voiceover (15 MB mp3).
  await page
    .getByLabel('Load voiceover audio')
    .first()
    .setInputFiles(path.join(ASSETS, 'voiceover.mp3'));
  await page
    .locator('.toast')
    .filter({ hasText: 'breath pauses' })
    .waitFor({ timeout: 60_000 })
    .then(() => (results.voiceoverDecoded = true))
    .catch(() => (results.voiceoverDecoded = false));

  // 4. Preview geometry + painted pixels.
  const box = await page.getByLabel('Video preview').boundingBox();
  results.previewBox = box;
  results.previewNotTiny = !!box && box.width > 500 && box.height > 300;

  results.canvasPixels = await page.evaluate(() => {
    const el = document.querySelector('canvas[aria-label="Video preview"]');
    if (!el) return null;
    const ctx = el.getContext('2d');
    const { width, height } = el;
    const d = ctx.getImageData(0, 0, width, height).data;
    let mn = 255;
    let mx = 0;
    for (let i = 0; i < d.length; i += 64) {
      const l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
      if (l < mn) mn = l;
      if (l > mx) mx = l;
    }
    return { width, height, spread: mx - mn };
  });

  // 5. Scrub to a mid-timeline clip so we can confirm a different frame paints.
  await page.getByLabel('Timeline scrub').fill('120');
  await page.waitForTimeout(2500);
  results.scrubbedPixels = await page.evaluate(() => {
    const el = document.querySelector('canvas[aria-label="Video preview"]');
    const ctx = el.getContext('2d');
    const { width, height } = el;
    const d = ctx.getImageData(0, 0, width, height).data;
    let mn = 255;
    let mx = 0;
    for (let i = 0; i < d.length; i += 64) {
      const l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
      if (l < mn) mn = l;
      if (l > mx) mx = l;
    }
    return { spread: mx - mn };
  });

  await page.screenshot({ path: 'output/real-assets-smoke.png', fullPage: false });
} finally {
  results.consoleErrors = consoleErrors;
  await browser.close();
}

console.log(JSON.stringify(results, null, 2));

const ok =
  results.legacyLoaded341Clips &&
  results.legacyTitleShown &&
  results.mediaBindToast &&
  results.voiceoverDecoded &&
  results.previewNotTiny &&
  (results.canvasPixels?.spread ?? 0) > 25 &&
  (results.scrubbedPixels?.spread ?? 0) > 25;

console.log(ok ? '\nSMOKE PASS' : '\nSMOKE FAIL');
process.exit(ok ? 0 : 1);
