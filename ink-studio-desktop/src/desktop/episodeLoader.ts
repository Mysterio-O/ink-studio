import { useEditorStore } from '../state/store';
import { restoreFromText } from '../components/WorkspacePersistence';
import { clearMedia, setMediaProxyPreference, syncMediaWindow } from '../engine/mediaElements';
import { mediaCoverage, type MediaFileInfo } from '../engine/mediaPool';
import { loadSfxFromUrls } from '../engine/sfxLibrary';
import { loadBgmFromUrl, loadVoiceoverFromUrl, waveformBars } from '../engine/voiceover';
import { getDesktopApi, type EpisodeScanResult } from './bridge';

function folderBasename(p: string): string {
  const parts = String(p).split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || p;
}

/**
 * Load an entire discovered episode folder into the editor:
 * 1) Restore portable `.inkstudio-session.json` (or fall back to `*_studio_project*.json`)
 * 2) Register all visual media via `ink-media://` URLs into the lazy LRU pool
 * 3) Decode voiceover / optional BGM / custom SFX files asynchronously
 * 4) Record in Desktop Recent Projects
 */
export async function applyEpisodeScan(
  scan: EpisodeScanResult,
  opts: { preferRawProject?: boolean } = {},
): Promise<void> {
  const st = useEditorStore.getState();
  st.pause();
  clearMedia();

  const jsonText =
    (!opts.preferRawProject && scan.sessionJsonText) || scan.projectJsonText || null;

  if (!jsonText) {
    st.setEpisodeFolderPath(scan.folderPath);
    st.showToast(`⚠️ No Studio .JSON found in ${folderBasename(scan.folderPath)}`);
    return;
  }

  restoreFromText(jsonText);
  const afterRestore = useEditorStore.getState();
  afterRestore.hydrateThemesFromStorage();
  afterRestore.setEpisodeFolderPath(scan.folderPath);

  const mediaInfos: MediaFileInfo[] = scan.mediaFiles.map((f) => ({
    name: f.name,
    url: f.mediaUrl,
    proxyUrl: f.proxyUrl ?? null,
    relativePath: f.relativePath,
    absolutePath: f.absolutePath,
    lastModified: f.lastModified,
  }));

  setMediaProxyPreference(afterRestore.useProxiesForPreview);
  if (mediaInfos.length > 0) {
    afterRestore.bindMediaFiles(mediaInfos, true);
  }

  const afterMedia = useEditorStore.getState();
  afterMedia.setEpisodeSfxUrls(scan.sfxFiles.map((s) => ({ name: s.name, mediaUrl: s.mediaUrl })));
  syncMediaWindow(afterMedia.clips, afterMedia.currentTime);
  const cov = mediaCoverage(afterMedia.clips);

  const api = getDesktopApi();
  if (api) {
    void api.recordRecentProject({
      folderPath: scan.folderPath,
      episodeId: afterMedia.episodeId || folderBasename(scan.folderPath),
      episodeTitle: afterMedia.episodeTitle || folderBasename(scan.folderPath),
      clipCount: afterMedia.clips.length,
      durationSec: afterMedia.totalDuration,
      lastOpenedAt: new Date().toISOString(),
    });
  }

  const folderLabel = folderBasename(scan.folderPath);
  const sourceKind = !opts.preferRawProject && scan.sessionJsonText ? 'session' : 'project JSON';
  afterMedia.showToast(
    `📁 Opened ${folderLabel} (${sourceKind}) · ${cov.bound}/${cov.total} media bound`,
  );

  // Load SFX, voiceover, and optional BGM without blocking the UI
  if (scan.sfxFiles.length > 0) {
    void loadSfxFromUrls(scan.sfxFiles).catch(() => {});
  }

  if (scan.voiceoverUrl && scan.voiceoverName) {
    const voName = scan.voiceoverName;
    const voUrl = scan.voiceoverUrl;
    void (async () => {
      try {
        const result = await loadVoiceoverFromUrl(voUrl);
        useEditorStore
          .getState()
          .setVoiceoverBuffer(
            result.buffer,
            voName,
            result.durationSec,
            result.breathPauseCount,
            result.envelope,
            waveformBars(result.envelope, 48),
            result.blob,
            voUrl,
          );
      } catch (e) {
        useEditorStore
          .getState()
          .showToast(`⚠️ Voiceover load failed: ${(e as Error).message}`);
      }
    })();
  }

  if (scan.bgmUrl && scan.bgmName) {
    const bgmName = scan.bgmName;
    const bgmUrl = scan.bgmUrl;
    void (async () => {
      try {
        const res = await loadBgmFromUrl(bgmUrl);
        useEditorStore.getState().setBgmBuffer(res.buffer, bgmName, res.blob, bgmUrl);
      } catch {
        /* optional BGM */
      }
    })();
  }
}
