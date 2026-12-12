import { useEffect, useState } from 'react';
import {
  getDesktopApi,
  type HostRigAssetBundle,
  type RhubarbMouthCue,
  type ToolchainStatus,
} from '../desktop/bridge';
import { selectActiveClipIndex, useEditorStore } from '../state/store';
import { formatTime } from '../lib/format';
import { loadVoiceoverFromUrl, waveformBars } from '../engine/voiceover';
import { renderHostRigClipToDisk } from '../engine/hostRigRenderer';

export function AiToolsModal({
  open,
  onClose,
  onOpenSettings,
}: {
  open: boolean;
  onClose: () => void;
  onOpenSettings: () => void;
}) {
  const episodeFolderPath = useEditorStore((s) => s.episodeFolderPath);
  const voiceoverUrl = useEditorStore((s) => s.voiceoverUrl);
  const voiceoverName = useEditorStore((s) => s.voiceoverName);
  const clips = useEditorStore((s) => s.clips);
  const currentTime = useEditorStore((s) => s.currentTime);
  const hardwareAcceleration = useEditorStore((s) => s.hardwareAcceleration);
  const bindSingleClipMedia = useEditorStore((s) => s.bindSingleClipMedia);
  const importSrtText = useEditorStore((s) => s.importSrtText);
  const showToast = useEditorStore((s) => s.showToast);

  const [toolchain, setToolchain] = useState<ToolchainStatus | null>(null);
  const [rigAssets, setRigAssets] = useState<HostRigAssetBundle | null>(null);
  const [busyMsg, setBusyMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [silenceDb, setSilenceDb] = useState(-38);
  const [minSilenceSec, setMinSilenceSec] = useState(0.45);
  const [whisperModel, setWhisperModel] = useState('small.en');

  const activeIdx = selectActiveClipIndex({ clips, currentTime });
  const defaultHostIdx = clips.findIndex(
    (c) => c.id.toUpperCase().startsWith('HOST-') || c.archetype.toUpperCase().includes('HOST'),
  );
  const [targetClipIdx, setTargetClipIdx] = useState<number>(0);
  const [mouthCues, setMouthCues] = useState<RhubarbMouthCue[]>([]);
  const [rigOutfit, setRigOutfit] = useState('studio_default');
  const [rigPose, setRigPose] = useState('explaining');
  const [rigBg, setRigBg] = useState('warm_ink_studio');

  useEffect(() => {
    if (!open) return;
    const api = getDesktopApi();
    if (!api) return;
    void api.detectToolchain().then((tc) => {
      setErrorMsg(null);
      setToolchain(tc);
      if (tc.hostRig.available && tc.hostRig.dir) {
        void api.loadHostRigAssets(tc.hostRig.dir).then((bundle) => {
          setRigAssets(bundle);
          setRigOutfit(bundle.config.defaultOutfit || Object.keys(bundle.outfits)[0] || '');
          setRigPose(bundle.config.defaultPose || Object.keys(bundle.brows)[0] || '');
          setRigBg(bundle.config.defaultBackground || Object.keys(bundle.backgrounds)[0] || '');
        });
      } else {
        setRigAssets(null);
      }
    });
  }, [open]);

  if (!open) return null;

  const resolvedClipIdx =
    targetClipIdx >= 0 && targetClipIdx < clips.length
      ? targetClipIdx
      : defaultHostIdx >= 0
        ? defaultHostIdx
        : Math.max(0, activeIdx);
  const targetClip = clips[resolvedClipIdx] ?? null;

  async function onTrimSilence() {
    const api = getDesktopApi();
    if (!api || !episodeFolderPath || !voiceoverUrl) return;
    setErrorMsg(null);
    setBusyMsg('Trimming dead micro-silences via FFmpeg…');
    try {
      const res = await api.trimSilence({
        episodeFolderPath,
        audioUrl: voiceoverUrl,
        thresholdDb: silenceDb,
        minSilenceSec,
      });
      const decoded = await loadVoiceoverFromUrl(res.outputUrl);
      useEditorStore
        .getState()
        .setVoiceoverBuffer(
          decoded.buffer,
          res.outputName,
          decoded.durationSec,
          decoded.breathPauseCount,
          decoded.envelope,
          waveformBars(decoded.envelope, 48),
          decoded.blob,
          res.outputUrl,
        );
      showToast(
        `✂️ Saved ${res.outputName} (trimmed ${res.trimmedSec.toFixed(2)}s silence)`,
      );
    } catch (e) {
      setErrorMsg((e as Error).message);
    } finally {
      setBusyMsg(null);
    }
  }

  async function onWhisperAlign() {
    const api = getDesktopApi();
    if (!api || !episodeFolderPath || !voiceoverUrl) return;
    setErrorMsg(null);
    setBusyMsg(`Running local Whisper (${whisperModel}) word alignment…`);
    try {
      const res = await api.whisperAlign({
        episodeFolderPath,
        audioUrl: voiceoverUrl,
        modelSize: whisperModel,
      });
      importSrtText(res.srtText);
      showToast(
        `🎙️ Synced ${res.words.length} words & saved full_clean.srt / word_timestamps.json`,
      );
    } catch (e) {
      setErrorMsg((e as Error).message);
    } finally {
      setBusyMsg(null);
    }
  }

  async function onAnalyzeRhubarb() {
    const api = getDesktopApi();
    if (!api || !voiceoverUrl || !targetClip) return;
    setErrorMsg(null);
    setBusyMsg(`Running Rhubarb Lip Sync for ${targetClip.id}…`);
    try {
      const cues = await api.runRhubarb({
        audioUrl: voiceoverUrl,
        startSec: targetClip.start,
        endSec: targetClip.end,
        dialogText: targetClip.text,
      });
      setMouthCues(cues);
      showToast(`👄 Generated ${cues.length} mouth-shape cues for ${targetClip.id}`);
      return cues;
    } catch (e) {
      setErrorMsg((e as Error).message);
      return null;
    } finally {
      setBusyMsg(null);
    }
  }

  async function onRenderHostClip() {
    const api = getDesktopApi();
    if (!api || !episodeFolderPath || !voiceoverUrl || !targetClip || !rigAssets) return;
    setErrorMsg(null);
    try {
      let cues = mouthCues;
      if (cues.length === 0) {
        setBusyMsg(`Running Rhubarb Lip Sync for ${targetClip.id}…`);
        cues = await api.runRhubarb({
          audioUrl: voiceoverUrl,
          startSec: targetClip.start,
          endSec: targetClip.end,
          dialogText: targetClip.text,
        });
        setMouthCues(cues);
      }
      const sep = episodeFolderPath.includes('\\') ? '\\' : '/';
      const outPath = `${episodeFolderPath}${sep}merged${sep}${targetClip.id}.mp4`;
      const dur = Math.max(0.5, targetClip.end - targetClip.start);

      const fin = await renderHostRigClipToDisk({
        assets: rigAssets,
        mouthCues: cues,
        durationSec: dur,
        outputPath: outPath,
        outfit: rigOutfit,
        pose: rigPose,
        background: rigBg,
        hardwareAcceleration,
        onProgress: (_pct, lbl) => setBusyMsg(lbl),
      });

      const mediaUrl = await api.getMediaUrlForPath(fin.outputPath);
      bindSingleClipMedia(resolvedClipIdx, {
        name: `${targetClip.id}.mp4`,
        url: mediaUrl,
        absolutePath: fin.outputPath,
      });
      showToast(`🎬 Rendered & bound ${targetClip.id}.mp4 (${fin.frameCount} CFR frames)`);
    } catch (e) {
      setErrorMsg((e as Error).message);
    } finally {
      setBusyMsg(null);
    }
  }

  const readyForAudio = Boolean(episodeFolderPath && voiceoverUrl);

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Local AI & Host Tools">
      <div className="modal modal-wide">
        <div className="modal-head">
          <h2>🤖 Local AI Audio & 2D Host Rig Tools</h2>
          <div className="row" style={{ gap: '0.45rem' }}>
            <button
              type="button"
              className="btn btn-xs"
              onClick={() => {
                onClose();
                onOpenSettings();
              }}
            >
              ⚙️ Toolchain Paths
            </button>
            <button type="button" className="btn btn-xs" onClick={onClose} aria-label="Close">
              ✕
            </button>
          </div>
        </div>

        <div className="modal-body">
          {toolchain ? (
            <div className="toolchain-badges">
              <span className={`badge ${toolchain.ffmpeg.available ? 'badge-vid' : 'badge-danger'}`}>
                FFmpeg: {toolchain.ffmpeg.available ? 'Ready' : 'Missing'}
              </span>
              <span className={`badge ${toolchain.whisper.available ? 'badge-vid' : 'badge-muted'}`}>
                Whisper: {toolchain.whisper.available ? toolchain.whisper.mode : 'Not detected'}
              </span>
              <span className={`badge ${toolchain.rhubarb.available ? 'badge-vid' : 'badge-muted'}`}>
                Rhubarb: {toolchain.rhubarb.available ? 'Ready' : 'Not detected'}
              </span>
              <span className={`badge ${toolchain.hostRig.available ? 'badge-vid' : 'badge-muted'}`}>
                Host Rig: {toolchain.hostRig.available ? toolchain.hostRig.character : 'Optional'}
              </span>
            </div>
          ) : null}

          {!readyForAudio ? (
            <div className="empty-box">
              Open an episode folder with a voiceover via <strong>📁 Open Episode</strong> first to
              run local audio cleanup, Whisper word alignment, or Rhubarb lip-sync.
            </div>
          ) : (
            <div className="meta mono">
              Active voiceover: <strong>{voiceoverName}</strong> · Episode: {episodeFolderPath}
            </div>
          )}

          {busyMsg ? <div className="resume-banner">{busyMsg}</div> : null}
          {errorMsg ? <div className="error-box">{errorMsg}</div> : null}

          <div className="ai-tool-card">
            <div className="ai-tool-head">
              <strong>1. Trim Voiceover Micro-Silences (FFmpeg)</strong>
              <button
                type="button"
                className="btn btn-primary btn-xs"
                disabled={!readyForAudio || !toolchain?.ffmpeg.available || busyMsg !== null}
                onClick={() => void onTrimSilence()}
              >
                ✂️ Trim to full_clean.mp3
              </button>
            </div>
            <div className="grid-2">
              <label className="field">
                <span>Silence threshold · {silenceDb} dB</span>
                <input
                  type="range"
                  min={-55}
                  max={-24}
                  step={1}
                  value={silenceDb}
                  onChange={(e) => setSilenceDb(Number(e.target.value))}
                />
              </label>
              <label className="field">
                <span>Min silence duration · {minSilenceSec.toFixed(2)}s</span>
                <input
                  type="range"
                  min={0.2}
                  max={1.2}
                  step={0.05}
                  value={minSilenceSec}
                  onChange={(e) => setMinSilenceSec(Number(e.target.value))}
                />
              </label>
            </div>
          </div>

          <div className="ai-tool-card">
            <div className="ai-tool-head">
              <strong>2. Local Whisper Word-Level Alignment</strong>
              <div className="row" style={{ gap: '0.45rem' }}>
                <select
                  className="select select-xs"
                  value={whisperModel}
                  onChange={(e) => setWhisperModel(e.target.value)}
                >
                  <option value="tiny.en">tiny.en (fastest)</option>
                  <option value="base.en">base.en</option>
                  <option value="small.en">small.en (recommended)</option>
                  <option value="medium.en">medium.en</option>
                </select>
                <button
                  type="button"
                  className="btn btn-primary btn-xs"
                  disabled={!readyForAudio || !toolchain?.whisper.available || busyMsg !== null}
                  onClick={() => void onWhisperAlign()}
                >
                  🎙️ Align & Sync Timeline
                </button>
              </div>
            </div>
            <p className="empty-body">
              Generates <code>word_timestamps.json</code> + <code>full_clean.srt</code> locally via{' '}
              <code>faster-whisper</code> or <code>whisper-cli</code> and snaps scene/caption timings.
            </p>
          </div>

          <div className="ai-tool-card">
            <div className="ai-tool-head">
              <strong>3. Rhubarb Lip Sync & 2D Host Clip Generator</strong>
              <div className="row" style={{ gap: '0.45rem' }}>
                <button
                  type="button"
                  className="btn btn-xs"
                  disabled={!readyForAudio || !targetClip || !toolchain?.rhubarb.available || busyMsg !== null}
                  onClick={() => void onAnalyzeRhubarb()}
                >
                  👄 Analyze Mouth Cues
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-xs"
                  disabled={
                    !readyForAudio ||
                    !targetClip ||
                    !toolchain?.rhubarb.available ||
                    !rigAssets ||
                    busyMsg !== null
                  }
                  onClick={() => void onRenderHostClip()}
                >
                  🎬 Render & Bind Host MP4
                </button>
              </div>
            </div>

            <div className="grid-2">
              <label className="field">
                <span>Target Clip ({clips.length} total)</span>
                <select
                  className="select select-xs"
                  value={resolvedClipIdx}
                  onChange={(e) => {
                    setTargetClipIdx(Number(e.target.value));
                    setMouthCues([]);
                  }}
                >
                  {clips.map((c, i) => (
                    <option key={`${c.id}-${i}`} value={i}>
                      {c.id} ({formatTime(c.start, false)}–{formatTime(c.end, false)}) ·{' '}
                      {c.label || c.archetype}
                    </option>
                  ))}
                </select>
              </label>

              {rigAssets ? (
                <div className="row" style={{ gap: '0.45rem', alignItems: 'end' }}>
                  <label className="field" style={{ flex: 1 }}>
                    <span>Outfit</span>
                    <select
                      className="select select-xs"
                      value={rigOutfit}
                      onChange={(e) => setRigOutfit(e.target.value)}
                    >
                      {Object.keys(rigAssets.outfits).map((o) => (
                        <option key={o} value={o}>
                          {o}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field" style={{ flex: 1 }}>
                    <span>Pose</span>
                    <select
                      className="select select-xs"
                      value={rigPose}
                      onChange={(e) => setRigPose(e.target.value)}
                    >
                      {Object.keys(rigAssets.brows).map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="field" style={{ flex: 1 }}>
                    <span>Background</span>
                    <select
                      className="select select-xs"
                      value={rigBg}
                      onChange={(e) => setRigBg(e.target.value)}
                    >
                      {Object.keys(rigAssets.backgrounds).map((b) => (
                        <option key={b} value={b}>
                          {b}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              ) : (
                <div className="empty-body" style={{ alignSelf: 'center' }}>
                  Configure a <strong>Host Rig Folder</strong> in ⚙️ Settings to render 1080p MP4
                  clips directly from Rhubarb cues.
                </div>
              )}
            </div>

            {mouthCues.length > 0 ? (
              <div className="mouth-strip mono" aria-label="Rhubarb mouth cues">
                {mouthCues.slice(0, 40).map((mc, i) => (
                  <span key={i} className="mouth-pill" title={`${mc.start.toFixed(2)}s–${mc.end.toFixed(2)}s`}>
                    {mc.value}
                  </span>
                ))}
                {mouthCues.length > 40 ? <span className="meta">+{mouthCues.length - 40} more</span> : null}
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
