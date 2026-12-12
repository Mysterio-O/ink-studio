import { _electron as electron } from '@playwright/test';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const exePath = path.join(rootDir, 'release', 'win-unpacked', 'Ink Explainer Studio.exe');

const electronApp = await electron.launch({
  executablePath: exePath,
});

const page = await electronApp.firstWindow();
await page.waitForLoadState('domcontentloaded');
await page.waitForSelector('button:has-text("Open Episode")', { timeout: 15000 });
await page.waitForTimeout(800);

const result = await page.evaluate(async () => {
  const api = window.desktopApi;
  const caps = await api.getCapabilities();
  return {
    title: document.title,
    isDesktop: caps.isDesktop,
    appVersion: caps.appVersion,
    hasOpenEpisode: Boolean(
      Array.from(document.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Open Episode'),
      ),
    ),
    tabsCount: document.querySelectorAll('.tab').length,
  };
});

console.log('Packaged EXE verification:', result);
if (!result.isDesktop || !result.hasOpenEpisode) {
  throw new Error('Packaged EXE failed verification');
}

await electronApp.close();
console.log('PACKAGED EXE VERIFIED OK');
