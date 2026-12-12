import { useEffect, useState } from 'react';
import { parseScriptPreset, parsedLinesToClips, formatClipsAsPreset } from '../engine/script';
import {
  AiScriptError,
  generateScript,
  loadAiCredentials,
  saveAiCredentials,
} from '../engine/aiScript';
import { useEditorStore } from '../state/store';

export function ScriptModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const applyParsedScript = useEditorStore((s) => s.applyParsedScript);
  const replaceClips = useEditorStore((s) => s.replaceClips);
  const clips = useEditorStore((s) => s.clips);
  const showToast = useEditorStore((s) => s.showToast);

  const [tab, setTab] = useState<'paste' | 'ai'>('paste');
  const [scriptText, setScriptText] = useState(() => (clips.length ? formatClipsAsPreset(clips) : ''));
  const [topic, setTopic] = useState('');
  const [clipCount, setClipCount] = useState(24);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const creds = loadAiCredentials();
  const [apiKey, setApiKey] = useState(creds.apiKey);
  const [baseUrl, setBaseUrl] = useState(creds.baseUrl || 'https://api.openai.com/v1');
  const [model, setModel] = useState(creds.model || 'gpt-4o-mini');

  // Refresh textarea with current project scenes whenever the modal opens
  useEffect(() => {
    if (open) {
      const currentClips = useEditorStore.getState().clips;
      setScriptText(currentClips.length ? formatClipsAsPreset(currentClips) : '');
      setError(null);
    }
  }, [open]);

  if (!open) return null;

  function applyText(text: string, source: string) {
    const parsed = parseScriptPreset(text);
    if (parsed.length === 0) {
      setError('No parseable scenes found. Expected `[ID | ARCH | MOTION | TRANS | LABEL] text` lines.');
      return;
    }
    applyParsedScript(parsedLinesToClips(parsed));
    setScriptText(text);
    setError(null);
    showToast(`⚡ ${source}: ${parsed.length} scenes loaded`);
    onClose();
  }

  async function onGenerate() {
    setBusy(true);
    setError(null);
    try {
      saveAiCredentials({ apiKey, baseUrl, model });
      const result = await generateScript({
        topic,
        clipCount,
        apiKey,
        baseUrl,
        model,
      });
      applyText(result.rawText, `AI ${result.model}`);
    } catch (e) {
      const msg = e instanceof AiScriptError ? e.message : (e as Error).message || 'AI request failed';
      setError(msg);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Script / Preset">
      <div className="modal">
        <div className="modal-head">
          <h2>📝 Script / Preset</h2>
          <button type="button" className="btn btn-xs" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>

        <div className="tabs" style={{ borderBottom: '1px solid var(--line)' }}>
          <button type="button" className={`tab${tab === 'paste' ? ' is-on' : ''}`} onClick={() => setTab('paste')}>
            Paste preset
          </button>
          <button type="button" className={`tab${tab === 'ai' ? ' is-on' : ''}`} onClick={() => setTab('ai')}>
            ✨ Generate with AI
          </button>
        </div>

        {tab === 'paste' ? (
          <div className="modal-body">
            <p className="empty-body">
              One scene per line: <code>[ID | ARCHETYPE | MOTION | TRANSITION | LABEL] narration</code>
            </p>
            <textarea
              className="textarea"
              rows={14}
              value={scriptText}
              onChange={(e) => setScriptText(e.target.value)}
              placeholder="[IMG-001 | SCENE | zoom-in | dissolve | HOOK] Opening narration…"
              aria-label="Script preset text"
            />
            {error ? <div className="error-box">{error}</div> : null}
            <div className="modal-actions">
              <button
                type="button"
                className="btn btn-danger"
                style={{ marginRight: 'auto' }}
                onClick={() => {
                  replaceClips([]);
                  setScriptText('');
                  showToast('🗑️ Cleared workspace to 0 clips');
                }}
              >
                🗑️ Clear Workspace
              </button>
              <button type="button" className="btn" onClick={onClose}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => applyText(scriptText, 'Pasted script')}
              >
                Apply {parseScriptPreset(scriptText).length || ''} scenes
              </button>
            </div>
          </div>
        ) : (
          <div className="modal-body">
            <label className="field">
              <span>Topic / episode idea</span>
              <input
                className="input"
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder="e.g. How Native Americans engineered a continent"
              />
            </label>
            <label className="field">
              <span>Scene count · {clipCount}</span>
              <input
                type="range"
                min={8}
                max={60}
                value={clipCount}
                onChange={(e) => setClipCount(Number(e.target.value))}
              />
            </label>
            <details className="details">
              <summary>API settings (OpenAI-compatible)</summary>
              <label className="field">
                <span>API key</span>
                <input
                  className="input"
                  type="password"
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="sk-…"
                  autoComplete="off"
                />
              </label>
              <label className="field">
                <span>Base URL</span>
                <input className="input" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} />
              </label>
              <label className="field">
                <span>Model</span>
                <input className="input" value={model} onChange={(e) => setModel(e.target.value)} />
              </label>
            </details>
            {error ? <div className="error-box">{error}</div> : null}
            <div className="modal-actions">
              <button type="button" className="btn" onClick={onClose} disabled={busy}>
                Cancel
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={onGenerate}
                disabled={busy || !topic.trim() || !apiKey.trim()}
              >
                {busy ? 'Generating…' : '✨ Generate script'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
