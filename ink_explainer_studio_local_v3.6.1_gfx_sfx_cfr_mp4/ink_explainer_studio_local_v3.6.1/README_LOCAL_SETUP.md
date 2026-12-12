# Ink Explainer Studio v3.2 — Local Setup & ID-Sync Guide

## What Was Fixed in v3.2
1. **Smart Clip-ID Matching (`IMG-001`..`IMG-096` & `VID-001`..`VID-014`)**:
   - Selecting a mixed folder of `IMG-XXX.jpg` and `VID-XXX.mp4` files in **Box 1 (`+ Select Files`)** now matches every file directly to its exact **`clip.id`** (`VID-001.mp4` -> `VID-001` at `00:00.0`, `IMG-001.jpg` -> `IMG-001` at `00:05.8`, `IMG-002.jpg` -> `IMG-002`, `VID-002.mp4` -> `VID-002`, etc.) instead of sorting alphabetically and placing all `VID-XXX` files at the end.
   - Works in **any order**: you can load your `.JSON` first and select files second, OR select files first and load `.JSON` second, OR upload images and videos in separate batches.
2. **Preserved `VID-XXX` & `IMG-XXX` Clip IDs**:
   - Binding an `.mp4` video to a clip no longer overwrites `clip.id` with the sequential row index (`clip.index`).
3. **Instant Video Frame Decoding & Clean Clip Cuts**:
   - Opening scenes that start with a video (`VID-001.mp4` at `00:00.0`) immediately decode and display their first frame on the canvas even while paused, and automatically pause when transitioning to the next `[IMG-XXX]` frame.
4. **Global Cumulative Voiced-Energy Audio Sync**:
   - Loading your voiceover audio (`+ Load Audio`) maps every clip cut to the global cumulative voiced speech envelope and snaps cleanly inside each breath pause without sequential drift.

## Quick Start (3 Steps)
1. Double-click **`START_WINDOWS.bat`** (Windows) or **`index.html`**.
2. Click **`📂 Load .JSON`** in the top header bar and select **`ie0007_studio_project.json`** (or your episode's `.json` file).
3. Click **`+ Select Files`** in Box 1 to select all files inside your `merged\` folder (`IMG-001.jpg`..`IMG-096.jpg` + `VID-001.mp4`..`VID-014.mp4`), then click **`+ Load Audio`** in Box 2 to load **`full.mp3`**.


## v3.3 Dual-Format Update (16:9 Long-Form + 9:16 YouTube Shorts)
- Use the **16:9 / 9:16** toggle in the top bar to switch between landscape (`1920×1080` / `1280×720`) and vertical Shorts (`1080×1920` / `720×1280`) preview and video export.
- In `9:16` mode, toggle **Safe Zone** to preview YouTube Shorts UI boundaries (never burned into the exported video).
- Loading any Short project JSON (`aspectRatio: "9:16"` or `IE-S*` episode IDs) automatically switches the editor to `9:16` mode.

## v3.4 CFR MP4 Engine Update (Zero-Lag Rendering)
- **Offline Frame-Exact CFR MP4 Renderer (`WebCodecs` + local `mp4_muxer.js`)**: Exports a locked **30fps or 60fps Constant Frame Rate `.mp4` (H.264 + AAC, faststart)** directly in Chrome/Edge when launched via `START_WINDOWS.bat` (`http://localhost:8081`). Eliminates Variable Frame Rate stutter, dropped frames, `[VID-XXX]` cold-start freezes, and the need to convert WebM to MP4 with FFmpeg.
- **Offline Audio Mixing**: Mixes both voiceover (`full.mp3`) and looping background music (`audioBgm`) via `OfflineAudioContext` for sample-accurate A/V sync.
- **Smooth Previews & Swaps**: Pre-decodes upcoming images, pre-warms upcoming video clips ~1.8s before their cut, keeps outgoing videos playing through `dissolve`/`whip` transitions, caches the vignette overlay, and suspends UI/waveform/blur overhead during export.


## v3.5 Editable SFX Cue Layer Update
- **Zero-Upload `./sfx/` Auto-Load:** Drop your 18 renamed `.wav` files into the included `sfx/` folder next to `index.html`. When launched via `START_WINDOWS.bat` (`http://localhost:8081`), Studio v3.5 automatically pre-loads all 18 `.wav` files on startup (or use **+ Load SFX** in the **🔊 SFX** tab).
- **Full Timeline SFX Editor:** Open the new **🔊 SFX** tab to nudge any cue backward/forward (`-0.5s`, `-0.1s`, `+0.1s`, `+0.5s`), snap to playhead (`📍 Here`), swap sounds, audition (`▶ Test`), adjust per-cue volume (`-30 dB` to `0 dB`), mute, delete, or add new SFX cues at the playhead—with full Undo/Redo and cyan waveform markers.
- **Baked Into CFR MP4 Export:** All enabled SFX cues are mixed sample-accurately into the 48kHz `OfflineAudioContext` master alongside voiceover and BGM before AAC encoding.


## v3.6 Native Motion Graphics Overlays Update
- **6 Built-In Documentary Overlay Designs (`✨ GFX` tab):** `stat` (Kinetic Stat Plate), `dateline` (Location & Year Stamp), `chapter` (Editorial Act Banner), `source` (Filing Citation Pill), `callout` (Highlighter Quote), and `compare` (Before/After Delta Pill).
- **100% Live Editable & Single-Pass Baked:** Nudge timing (`-0.5s`/`+0.5s`/`📍 Here`), edit text, swap design/position/accent live on canvas, and export directly into your 30fps/60fps CFR MP4 with zero double-encoding.
- **Demo File Included:** Load `demo_v36_overlays_project.json` via `📂 Load .JSON` to preview all 6 overlay styles immediately.
