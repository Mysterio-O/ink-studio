import { useEffect, useState } from 'react';
import { formatTime } from '../lib/format';
import { useEditorStore } from '../state/store';
import {
  getDesktopApi,
  type DesktopSettings,
  type RecentProjectEntry,
  type ToolchainStatus,
} from '../desktop/bridge';
import { applyEpisodeScan } from '../desktop/episodeLoader';
import { loadSfxFromUrls } from '../engine/sfxLibrary';

export function HomeProjectsModal({
  open,
  onClose,
  onOpenScript,
}: {
  open: boolean;
  onClose: () => void;
  onOpenScript: () => void;
}) {
  const showToast = useEditorStore((s) => s.showToast);
  const [recent, setRecent] = useState<RecentProjectEntry[]>([]);
  const [loadingPath, setLoadingPath] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const api = getDesktopApi();
    if (!api) return;
    void api.getSettings().then((s) => {
      setErrorMsg(null);
      setRecent(s.recentProjects ?? []);
    });
  }, [open]);

  if (!open) return null;

  async function onPickFolder() {
    const api = getDesktopApi();
    if (!api) return;
    setErrorMsg(null);
    setLoadingPath('__picker__');
    try {
      const scan = await api.pickEpisodeFolder();
      if (!scan) return;
      await applyEpisodeScan(scan);
      onClose();
    } catch (e) {
      setErrorMsg((e as Error).message);
    } finally {
      setLoadingPath(null);
    }
  }

  async function onOpenRecent(folderPath: string, preferRawProject = false) {
    const api = getDesktopApi();
    if (!api) return;
    setErrorMsg(null);
    setLoadingPath(folderPath);
    try {
      const scan = await api.openEpisodeFolder(folderPath);
      await applyEpisodeScan(scan, { preferRawProject });
      onClose();
    } catch (e) {
      const msg = (e as Error).message || 'Could not open folder';
      setErrorMsg(msg);
      showToast(`⚠️ ${msg}`);
    } finally {
      setLoadingPath(null);
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Episodes & Recent Projects">
      <div className="modal modal-wide">
        <div className="modal-head">
          <h2>📁 Episode Workspace Hub</h2>
          <button type="button" className="btn btn-xs" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>

        <div className="modal-body">
          <div className="desktop-hub-actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={loadingPath !== null}
              onClick={() => void onPickFolder()}
            >
              {loadingPath === '__picker__' ? 'Scanning folder…' : '📁 Open Episode Folder…'}
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                onClose();
                onOpenScript();
              }}
            >
              📝 New From Script
            </button>
          </div>
          <p className="empty-body">
            Selecting an episode folder automatically loads its synced project JSON, voiceover audio,
            300+ visual clips via direct disk streaming, and custom SFX without browser file limits.
          </p>

          {errorMsg ? <div className="error-box">{errorMsg}</div> : null}

          <div className="desktop-section-label">Recent Episodes</div>
          {recent.length === 0 ? (
            <div className="empty-box">
              No recent episode folders yet. Click <strong>Open Episode Folder…</strong> to get started.
            </div>
          ) : (
            <div className="recent-list">
              {recent.map((rec) => (
                <div key={rec.folderPath} className="recent-card">
                  <div className="recent-card-main">
                    <div className="recent-card-title">
                      <span className="badge badge-arch">{rec.episodeId}</span>
                      <strong>{rec.episodeTitle}</strong>
                    </div>
                    <div className="recent-card-meta mono">
                      {rec.clipCount} clips · {formatTime(rec.durationSec, false)} ·{' '}
                      {new Date(rec.lastOpenedAt).toLocaleDateString()}
                    </div>
                    <div className="recent-card-path mono" title={rec.folderPath}>
                      {rec.folderPath}
                    </div>
                  </div>
                  <div className="row">
                    <button
                      type="button"
                      className="btn btn-primary btn-xs"
                      disabled={loadingPath !== null}
                      onClick={() => void onOpenRecent(rec.folderPath, false)}
                    >
                      {loadingPath === rec.folderPath ? 'Opening…' : 'Open'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-xs"
                      title="Reload original *_studio_project*.json instead of .inkstudio-session.json"
                      disabled={loadingPath !== null}
                      onClick={() => void onOpenRecent(rec.folderPath, true)}
                    >
                      Re-sync JSON
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function DesktopSettingsModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const showToast = useEditorStore((s) => s.showToast);
  const setHardwareAcceleration = useEditorStore((s) => s.setHardwareAcceleration);
  const [settings, setSettings] = useState<DesktopSettings>({
    workspaceRoot: '',
    customSfxDir: '',
    defaultExportDir: '',
    hardwareAcceleration: 'prefer-hardware',
    ffmpegPath: '',
    whisperCliPath: '',
    rhubarbPath: '',
    hostRigDir: '',
    recentProjects: [],
  });
  const [toolchain, setToolchain] = useState<ToolchainStatus | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    const api = getDesktopApi();
    if (!api) return;
    void api.getSettings().then(setSettings);
    void api.detectToolchain().then(setToolchain);
  }, [open]);

  if (!open) return null;

  async function browseDir(
    field: 'workspaceRoot' | 'customSfxDir' | 'defaultExportDir' | 'hostRigDir',
  ) {
    const api = getDesktopApi();
    if (!api) return;
    const picked = await api.pickDirectory(settings[field] || undefined);
    if (picked) {
      setSettings((prev) => ({ ...prev, [field]: picked }));
    }
  }

  async function onSave() {
    const api = getDesktopApi();
    if (!api) return;
    setSaving(true);
    try {
      const saved = await api.saveSettings(settings);
      setHardwareAcceleration(saved.hardwareAcceleration);

      // If user configured a custom SFX library and an episode folder is open, reload its SFX cues
      const epPath = useEditorStore.getState().episodeFolderPath;
      if (saved.customSfxDir && epPath) {
        const scan = await api.openEpisodeFolder(epPath);
        if (scan.sfxFiles.length > 0) {
          await loadSfxFromUrls(scan.sfxFiles);
        }
      }
      showToast('⚙️ Saved Desktop Studio preferences');
      onClose();
    } catch (e) {
      showToast(`⚠️ Failed to save settings: ${(e as Error).message}`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Desktop Settings">
      <div className="modal modal-wide">
        <div className="modal-head">
          <h2>⚙️ Desktop Studio Settings</h2>
          <button type="button" className="btn btn-xs" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>

        <div className="modal-body">
          <label className="field">
            <span>Default Episode Workspace Root</span>
            <div className="row">
              <input
                className="input"
                value={settings.workspaceRoot}
                onChange={(e) => setSettings((p) => ({ ...p, workspaceRoot: e.target.value }))}
                placeholder="e.g. E:\youtube\ink explaining\doc"
              />
              <button
                type="button"
                className="btn btn-xs"
                onClick={() => void browseDir('workspaceRoot')}
              >
                Browse…
              </button>
            </div>
          </label>

          <label className="field">
            <span>Custom SFX Library Folder (optional — built-in SFX are always bundled)</span>
            <div className="row">
              <input
                className="input"
                value={settings.customSfxDir}
                onChange={(e) => setSettings((p) => ({ ...p, customSfxDir: e.target.value }))}
                placeholder="e.g. E:\youtube\sfx"
              />
              <button
                type="button"
                className="btn btn-xs"
                onClick={() => void browseDir('customSfxDir')}
              >
                Browse…
              </button>
            </div>
          </label>

          <label className="field">
            <span>Default MP4 Export Directory (optional)</span>
            <div className="row">
              <input
                className="input"
                value={settings.defaultExportDir}
                onChange={(e) => setSettings((p) => ({ ...p, defaultExportDir: e.target.value }))}
                placeholder="Defaults to Windows Videos folder or Episode Folder"
              />
              <button
                type="button"
                className="btn btn-xs"
                onClick={() => void browseDir('defaultExportDir')}
              >
                Browse…
              </button>
            </div>
          </label>

          <label className="field">
            <span>H.264 Hardware Encoder Preference</span>
            <select
              className="select"
              value={settings.hardwareAcceleration}
              onChange={(e) =>
                setSettings((p) => ({
                  ...p,
                  hardwareAcceleration: e.target.value as DesktopSettings['hardwareAcceleration'],
                }))
              }
            >
              <option value="prefer-hardware">Prefer GPU Hardware (NVENC / QuickSync / AMF)</option>
              <option value="no-preference">Auto (Let Chromium decide)</option>
              <option value="prefer-software">Software Encoder (CPU fallback)</option>
            </select>
          </label>

          <div className="desktop-section-label">Optional Local Toolchain (Proxies & Future M3)</div>

          <label className="field">
            <span>FFmpeg Executable Path (optional — used for fast 720p scrub proxies & silence trim)</span>
            <div className="row">
              <input
                className="input"
                value={settings.ffmpegPath}
                onChange={(e) => setSettings((p) => ({ ...p, ffmpegPath: e.target.value }))}
                placeholder="Auto-detected from PATH if left blank (e.g. C:\ffmpeg\bin\ffmpeg.exe)"
              />
              <button
                type="button"
                className="btn btn-xs"
                onClick={() => void getDesktopApi()?.detectToolchain().then(setToolchain)}
              >
                Re-scan All
              </button>
            </div>
            {toolchain ? (
              <span className="meta mono">
                {toolchain.ffmpeg.available
                  ? `✅ Detected (${toolchain.ffmpeg.source}): ${toolchain.ffmpeg.path}${
                      toolchain.ffmpeg.preferredH264Encoder
                        ? ` · encoder ${toolchain.ffmpeg.preferredH264Encoder}`
                        : ''
                    }`
                  : '⚠️ Not found on PATH — configure path to enable 720p proxies & silence trim'}
              </span>
            ) : null}
          </label>

          <label className="field">
            <span>Whisper CLI / Script Path (optional — auto-detects faster-whisper or whisper-cli)</span>
            <input
              className="input"
              value={settings.whisperCliPath}
              onChange={(e) => setSettings((p) => ({ ...p, whisperCliPath: e.target.value }))}
              placeholder="Auto-detects Python faster-whisper or whisper-cli.exe if blank"
            />
            {toolchain ? (
              <span className="meta mono">
                {toolchain.whisper.available
                  ? `✅ Detected (${toolchain.whisper.mode}): ${toolchain.whisper.detail}`
                  : '⚠️ Not found — install Python faster-whisper or whisper-cli.exe'}
              </span>
            ) : null}
          </label>

          <label className="field">
            <span>Rhubarb Lip Sync Executable (optional — auto-detects rhubarb.exe on PATH)</span>
            <input
              className="input"
              value={settings.rhubarbPath}
              onChange={(e) => setSettings((p) => ({ ...p, rhubarbPath: e.target.value }))}
              placeholder="Auto-detected from PATH if left blank"
            />
            {toolchain ? (
              <span className="meta mono">
                {toolchain.rhubarb.available
                  ? `✅ Detected: ${toolchain.rhubarb.path}`
                  : '⚠️ Not found on PATH'}
              </span>
            ) : null}
          </label>

          <label className="field">
            <span>2D Host Character Rig Folder (optional — folder containing rig_config.json & mouths/)</span>
            <div className="row">
              <input
                className="input"
                value={settings.hostRigDir}
                onChange={(e) => setSettings((p) => ({ ...p, hostRigDir: e.target.value }))}
                placeholder="e.g. E:\youtube\host_rig\nib"
              />
              <button
                type="button"
                className="btn btn-xs"
                onClick={() => void browseDir('hostRigDir')}
              >
                Browse…
              </button>
            </div>
            {toolchain ? (
              <span className="meta mono">
                {toolchain.hostRig.available
                  ? `✅ Rig ready: ${toolchain.hostRig.character} (${toolchain.hostRig.outfits.length} outfits, ${toolchain.hostRig.poses.length} poses)`
                  : 'Optional — configure a rig_config.json folder to render lip-synced Host clips'}
              </span>
            ) : null}
          </label>

          <div className="modal-actions">
            <button type="button" className="btn" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={saving}
              onClick={() => void onSave()}
            >
              {saving ? 'Saving…' : 'Save Settings'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
