# Ink Explainer Studio Desktop

Offline CFR MP4 desktop editor built with **Electron**, **React 19**, **TypeScript**, **WebCodecs**, and a **Node.js streaming faststart MP4 muxer** (`StreamingFaststartMp4Muxer`), designed for long-form 30–60+ minute (4–10+ GB) episodes with smooth 300+ clip timelines.

## Key Capabilities

### Milestone 1 — Core Desktop Studio
- **Unlimited Direct-to-Disk MP4 Exports (4–10+ GB):** WebCodecs H.264 + AAC packets stream directly over Electron IPC into Node (`StreamingFaststartMp4Muxer`), spooling `mdat` sequentially on disk and finalizing faststart (`moov` before `mdat`) with 64-bit `co64` and `useLargeMdat` boxes — no browser `Blob` limits.
- **Smooth 300+ Clip Timeline Playback:** Local assets stream straight from disk via the `ink-media://` protocol with HTTP `206 Partial Content` byte-range seeking and a windowed LRU media element pool (`DEFAULT_MAX_LAZY_HYDRATED = 24`).
- **One-Click Episode Folder Auto-Load:** Automatically discovers `*_studio_project_synced.json` / `*_studio_project.json`, mastered voiceover (`full_master.mp3` / `full_clean.mp3` / `voiceover.mp3`), `IMG-XXX` / `VID-XXX` media (`merged/` prioritized), and optional custom SFX folders.
- **Portable Sessions & Recent Projects:** Edits autosave to `.inkstudio-session.json` inside each episode folder alongside a Recent Episodes launcher and Settings modal.

### Milestone 2 — Background Render Queue, `-14 LUFS` Mastering & 720p Scrub Proxies
- **Background Multi-Episode Render Queue:** Queue exports via **📋 Queue Export** to render sequentially in an isolated background Electron worker (`?renderWorker=1`) while editing other episodes in the main window.
- **ITU-R BS.1770-4 `-14 LUFS` Broadcast Mastering & BGM Ducking:** Built-in pure-TypeScript K-weighted loudness normalization (`-14 LUFS` target, `-1.5 dBFS` peak ceiling limiter), speech-triggered BGM auto-ducking, and **📊 Analyze Loudness** inspection in the Audio panel.
- **720p Scrub Proxies (`FFmpeg`):** Auto-detects working hardware/software H.264 encoders (`h264_nvenc` / `h264_qsv` / `h264_amf` / `h264_mf` / `libopenh264` / `libx264`), transcodes keyframe-dense `720p` proxies into `<episode>/.inkstudio-proxies/` for instant scrubbing, and automatically swaps back to full-resolution originals on MP4 export.

### Milestone 3 — Integrated Local AI, SFX Auto-Planner & 2D Host Rig Studio
- **✨ Smart SFX Auto-Planner (`autoPlanSfxCues`):** One-click **✨ Auto-Plan** in the SFX panel generates spaced, editable SFX cues from GFX card entrances, scene archetypes/transitions, and spoken emphasis keywords (preserving ±1.0s subscribe/bell/endscreen zones).
- **Zero-Hardcode Local Toolchain Auto-Detection:** **Settings** (`detectToolchain`) automatically detects `ffmpeg`/`ffprobe`, local Whisper (`whisper-cli` or Python `faster-whisper`), Rhubarb Lip Sync (`rhubarb.exe`), and any optional PNG Host Rig folder (`rig_config.json`). Features gracefully stay optional if external tools aren't installed.
- **Voiceover Silence Trim & Whisper Word Alignment:** **🤖 AI & Host** runs non-destructive FFmpeg `silenceremove` (`full_clean.mp3`) and local Whisper word-level alignment (`full_clean.srt` + `word_timestamps.json`) with one-click timeline load & snap.
- **Rhubarb Lip Sync + 1080p Host Rig Renderer:** Generates Rhubarb `A–H, X` mouth cues per scene and composites layered PNG rigs via Canvas 2D + WebCodecs CFR directly into `merged/<clipId>.mp4`, auto-binding onto the timeline.

## Development & Packaging

```bash
npm install
npm run dev        # Launch Vite + Electron dev window
npm test           # Run Vitest unit & Electron module suites
npm run lint       # Run oxlint
npm run build      # Typecheck + Vite renderer + Electron main/preload bundles
npm run dist:win   # Build Windows x64 NSIS installer + portable .exe in release/
```
