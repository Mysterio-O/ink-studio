import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  SilenceTrimResult,
  ToolchainStatus,
  WhisperAlignResult,
  WhisperWordTiming,
} from './desktopTypes.ts';
import { buildMediaUrl } from './episodeScanner.ts';

const execFileAsync = promisify(execFile);

export async function probeAudioDurationSec(
  ffmpegPath: string,
  audioPath: string,
): Promise<number> {
  const ffprobeCandidate = path.join(
    path.dirname(ffmpegPath),
    process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe',
  );
  const ffprobeBin = fs.existsSync(ffprobeCandidate) ? ffprobeCandidate : 'ffprobe';
  try {
    const { stdout } = await execFileAsync(
      ffprobeBin,
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        audioPath,
      ],
      { timeout: 10000, windowsHide: true },
    );
    const parsed = Number.parseFloat(stdout.trim());
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

/**
 * Trim dead micro-silences from a voiceover track using FFmpeg `silenceremove`
 * into `<episodeFolder>/full_clean.mp3` (never overwriting the raw input file).
 */
export async function trimVoiceoverSilence(input: {
  ffmpegPath: string;
  inputAudioPath: string;
  episodeFolderPath: string;
  thresholdDb?: number;
  minSilenceSec?: number;
}): Promise<SilenceTrimResult> {
  const { ffmpegPath, inputAudioPath, episodeFolderPath } = input;
  const thresholdDb = input.thresholdDb ?? -38;
  const minSilenceSec = input.minSilenceSec ?? 0.45;

  let outPath = path.join(path.resolve(episodeFolderPath), 'full_clean.mp3');
  let tmpOut = path.join(path.resolve(episodeFolderPath), 'full_clean.tmp.mp3');
  const inputDur = await probeAudioDurationSec(ffmpegPath, inputAudioPath);

  const filter = `silenceremove=stop_periods=-1:stop_duration=${minSilenceSec}:stop_threshold=${thresholdDb}dB`;

  try {
    try {
      await execFileAsync(
        ffmpegPath,
        ['-y', '-i', inputAudioPath, '-af', filter, '-ar', '48000', '-ac', '2', '-c:a', 'libmp3lame', '-q:a', '2', tmpOut],
        { timeout: 120000, windowsHide: true },
      );
    } catch {
      await fs.promises.rm(tmpOut, { force: true }).catch(() => {});
      outPath = path.join(path.resolve(episodeFolderPath), 'full_clean.m4a');
      tmpOut = path.join(path.resolve(episodeFolderPath), 'full_clean.tmp.m4a');
      await execFileAsync(
        ffmpegPath,
        ['-y', '-i', inputAudioPath, '-af', filter, '-ar', '48000', '-ac', '2', '-c:a', 'aac', '-b:a', '192k', tmpOut],
        { timeout: 120000, windowsHide: true },
      );
    }
    await fs.promises.rm(outPath, { force: true }).catch(() => {});
    await fs.promises.rename(tmpOut, outPath);
  } catch (err) {
    await fs.promises.rm(tmpOut, { force: true }).catch(() => {});
    throw err;
  }

  const outputDur = await probeAudioDurationSec(ffmpegPath, outPath);
  return {
    outputPath: outPath,
    outputName: path.basename(outPath),
    outputUrl: buildMediaUrl(outPath),
    inputDurationSec: inputDur,
    outputDurationSec: outputDur,
    trimmedSec: Math.max(0, inputDur - outputDur),
  };
}

function formatSrtTimestamp(sec: number): string {
  const s = Math.max(0, sec);
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const whole = Math.floor(s % 60);
  const ms = Math.round((s - Math.floor(s)) * 1000);
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(whole).padStart(2, '0')},${String(Math.min(999, ms)).padStart(3, '0')}`;
}

export function buildSrtFromSegments(
  segments: Array<{ start: number; end: number; text: string }>,
): string {
  const lines: string[] = [];
  let idx = 1;
  for (const seg of segments) {
    const text = seg.text.trim();
    if (!text) continue;
    lines.push(String(idx++));
    lines.push(`${formatSrtTimestamp(seg.start)} --> ${formatSrtTimestamp(Math.max(seg.start + 0.1, seg.end))}`);
    lines.push(text);
    lines.push('');
  }
  return lines.join('\n');
}

const FASTER_WHISPER_RUNNER = `
import json, sys
from faster_whisper import WhisperModel

audio_path, model_size, words_out, srt_out = sys.argv[1:5]
model = WhisperModel(model_size, device="cpu", compute_type="int8")
segments_iter, _ = model.transcribe(audio_path, word_timestamps=True, vad_filter=True)

words = []
segments = []
for seg in segments_iter:
    segments.append({"start": round(seg.start, 3), "end": round(seg.end, 3), "text": seg.text.strip()})
    for w in (seg.words or []):
        tok = (w.word or "").strip()
        if tok:
            words.append({"word": tok, "start": round(w.start, 3), "end": round(w.end, 3)})

with open(words_out, "w", encoding="utf-8") as f:
    json.dump({"words": words, "segments": segments}, f, ensure_ascii=False, indent=2)
with open(srt_out, "w", encoding="utf-8") as f:
    for i, s in enumerate(segments, 1):
        def fmt(sec):
            sec = max(0.0, sec)
            h = int(sec // 3600)
            m = int((sec % 3600) // 60)
            sc = int(sec % 60)
            ms = min(999, int(round((sec - int(sec)) * 1000)))
            return f"{h:02d}:{m:02d}:{sc:02d},{ms:03d}"
        f.write(f"{i}\\n{fmt(s['start'])} --> {fmt(s['end'])}\\n{s['text']}\\n\\n")
print(json.dumps({"wordCount": len(words), "segmentCount": len(segments)}))
`;

export async function runWhisperWordAlignment(input: {
  whisper: ToolchainStatus['whisper'];
  ffmpegPath: string | null;
  audioPath: string;
  episodeFolderPath: string;
  modelSize?: string;
}): Promise<WhisperAlignResult> {
  const { whisper, audioPath, episodeFolderPath } = input;
  if (!whisper.available || !whisper.path) {
    throw new Error(
      'No local Whisper runner found. Install Python faster-whisper or configure a whisper-cli executable in Settings.',
    );
  }

  const resolvedEp = path.resolve(episodeFolderPath);
  const wordsPath = path.join(resolvedEp, 'word_timestamps.json');
  const srtPath = path.join(resolvedEp, 'full_clean.srt');

  if (whisper.mode === 'faster-whisper') {
    const pyBin = /\.py$/i.test(whisper.path)
      ? process.platform === 'win32'
        ? 'python'
        : 'python3'
      : whisper.path;
    const modelSize = input.modelSize || 'small.en';

    await new Promise<void>((resolve, reject) => {
      const child = spawn(
        pyBin,
        ['-c', FASTER_WHISPER_RUNNER, audioPath, modelSize, wordsPath, srtPath],
        { windowsHide: true },
      );
      let stderr = '';
      child.stderr?.on('data', (d) => {
        stderr = (stderr + String(d)).slice(-2000);
      });
      child.once('error', reject);
      child.once('exit', (code) => {
        if (code === 0) resolve();
        else reject(new Error(stderr.trim() || `Whisper exited with code ${code}`));
      });
    });

    const parsed = JSON.parse(await fs.promises.readFile(wordsPath, 'utf8')) as {
      words?: WhisperWordTiming[];
    };
    const srtText = await fs.promises.readFile(srtPath, 'utf8');
    return {
      srtText,
      srtPath,
      wordsPath,
      words: parsed.words ?? [],
    };
  }

  // Generic whisper-cli.exe mode (converts non-WAV to 16kHz mono WAV temporarily if ffmpeg available)
  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'ink-whisper-'));
  let wavInput = audioPath;
  try {
    if (!/\.wav$/i.test(audioPath) && input.ffmpegPath) {
      wavInput = path.join(tmpDir, 'input_16k.wav');
      await execFileAsync(
        input.ffmpegPath,
        ['-y', '-i', audioPath, '-ar', '16000', '-ac', '1', wavInput],
        { timeout: 60000, windowsHide: true },
      );
    }
    const outPrefix = path.join(resolvedEp, 'full_clean');
    await execFileAsync(
      whisper.path,
      ['-f', wavInput, '-osrt', '-ojf', '-of', outPrefix],
      { timeout: 600000, windowsHide: true },
    );

    const srtText = await fs.promises.readFile(srtPath, 'utf8');
    // Normalize whisper.cpp JSON output into word_timestamps.json if present
    const rawJsonPath = `${outPrefix}.json`;
    const words: WhisperWordTiming[] = [];
    if (fs.existsSync(rawJsonPath)) {
      const rawJson = JSON.parse(await fs.promises.readFile(rawJsonPath, 'utf8')) as {
        transcription?: Array<{
          tokens?: Array<{ text?: string; offsets?: { from?: number; to?: number } }>;
        }>;
      };
      for (const seg of rawJson.transcription ?? []) {
        for (const tok of seg.tokens ?? []) {
          const text = (tok.text || '').trim();
          if (!text || text.startsWith('[')) continue;
          const from = Number(tok.offsets?.from ?? 0) / 1000;
          const to = Number(tok.offsets?.to ?? 0) / 1000;
          words.push({ word: text, start: from, end: Math.max(from + 0.05, to) });
        }
      }
      await fs.promises.writeFile(wordsPath, JSON.stringify({ words }, null, 2), 'utf8');
    }
    return { srtText, srtPath, wordsPath, words };
  } finally {
    await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}
