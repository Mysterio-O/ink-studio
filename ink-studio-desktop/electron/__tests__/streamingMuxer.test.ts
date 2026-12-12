import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FaststartMp4Muxer, concatBytes } from '../../src/engine/muxer.ts';
import { detectFfmpeg } from '../ffmpegBridge.ts';
import { StreamingFaststartMp4Muxer } from '../streamingMuxer.ts';

const tmpDirs: string[] = [];

function makeTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ink-muxer-test-'));
  tmpDirs.push(dir);
  return dir;
}

function listTopLevelMp4Boxes(
  bytes: Uint8Array,
): Array<{ type: string; offset: number; size: number; headerSize: number }> {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: Array<{ type: string; offset: number; size: number; headerSize: number }> = [];
  let pos = 0;
  while (pos + 8 <= bytes.byteLength) {
    const size32 = dv.getUint32(pos, false);
    const type = String.fromCharCode(bytes[pos + 4], bytes[pos + 5], bytes[pos + 6], bytes[pos + 7]);
    let headerSize = 8;
    let size = size32;
    if (size32 === 1 && pos + 16 <= bytes.byteLength) {
      headerSize = 16;
      const hi = dv.getUint32(pos + 8, false);
      const lo = dv.getUint32(pos + 12, false);
      size = hi * 4294967296 + lo;
    }
    if (size < headerSize || pos + size > bytes.byteLength) break;
    out.push({ type, offset: pos, size, headerSize });
    pos += size;
  }
  return out;
}

afterEach(() => {
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('StreamingFaststartMp4Muxer', () => {
  const avcDesc = new Uint8Array([0x01, 0x64, 0x00, 0x28, 0xff, 0xe0, 0x00]);
  const aacDesc = new Uint8Array([0x11, 0x90]);
  const sps = new Uint8Array([0x67, 0x64, 0x00, 0x28]);
  const pps = new Uint8Array([0x68, 0xee]);
  const idr = new Uint8Array([0x65, 0xaa, 0xbb, 0xcc]);
  const annexB = concatBytes([
    new Uint8Array([0, 0, 0, 1]), sps,
    new Uint8Array([0, 0, 0, 1]), pps,
    new Uint8Array([0, 0, 0, 1]), idr,
  ]);
  const pFrame = new Uint8Array([0, 0, 0, 3, 0x41, 0x11, 0x22]);
  const adtsAudio = new Uint8Array([0xff, 0xf1, 0x50, 0x80, 0x02, 0xff, 0xfc, 0x10, 0x20, 0x30]);

  it('writes compact faststart MP4 below spillThresholdBytes without padding', async () => {
    const dir = makeTmpDir();
    const outPath = path.join(dir, 'nested', 'output.mp4');

    const mem = new FaststartMp4Muxer({
      width: 1920,
      height: 1080,
      fps: 30,
      audio: { sampleRate: 48000, numberOfChannels: 2, bitrate: 192000 },
    });
    mem.addAudioChunk(adtsAudio, aacDesc);
    mem.addVideoChunk(annexB, true, avcDesc);
    mem.addVideoChunk(pFrame, false);
    const expected = mem.finalizeBytes();

    const streamMuxer = new StreamingFaststartMp4Muxer({
      outputPath: outPath,
      width: 1920,
      height: 1080,
      fps: 30,
      audio: { sampleRate: 48000, numberOfChannels: 2, bitrate: 192000 },
      batchBytes: 4,
    });
    await streamMuxer.open();
    await streamMuxer.addPackets([
      { kind: 'audio', bytes: adtsAudio, description: aacDesc },
      { kind: 'video', bytes: annexB, isKey: true, description: avcDesc },
    ]);
    await streamMuxer.addPackets([{ kind: 'video', bytes: pFrame, isKey: false }]);

    const res = await streamMuxer.finalize();
    expect(res.frameCount).toBe(2);
    expect(res.totalBytes).toBe(expected.byteLength);
    expect(fs.existsSync(outPath)).toBe(true);
    expect(fs.existsSync(streamMuxer.tempMdatPath)).toBe(false);
    expect(fs.existsSync(streamMuxer.tempOutPath)).toBe(false);

    const diskBytes = new Uint8Array(fs.readFileSync(outPath));
    expect(Array.from(diskBytes)).toEqual(Array.from(expected));
  });

  it('spills directly to a single 1.0x MP4 file with preallocated faststart [ftyp][moov][free][mdat]', async () => {
    const dir = makeTmpDir();
    const outPath = path.join(dir, 'spilled_1x.mp4');

    const muxer = new StreamingFaststartMp4Muxer({
      outputPath: outPath,
      width: 1920,
      height: 1080,
      fps: 30,
      audio: { sampleRate: 48000, numberOfChannels: 2, bitrate: 192000 },
      batchBytes: 4,
      spillThresholdBytes: 8,
      reserveHeaderBytes: 4096,
    });

    await muxer.addPackets([
      { kind: 'audio', bytes: adtsAudio, description: aacDesc },
      { kind: 'video', bytes: annexB, isKey: true, description: avcDesc },
    ]);
    expect(fs.existsSync(muxer.tempOutPath)).toBe(true);
    expect(fs.existsSync(muxer.tempMdatPath)).toBe(false);

    await muxer.addPackets([{ kind: 'video', bytes: pFrame, isKey: false }]);
    const res = await muxer.finalize();

    const diskBytes = new Uint8Array(fs.readFileSync(outPath));
    expect(res.totalBytes).toBe(diskBytes.byteLength);
    expect(fs.existsSync(muxer.tempOutPath)).toBe(false);
    expect(fs.existsSync(muxer.tempMdatPath)).toBe(false);

    const boxes = listTopLevelMp4Boxes(diskBytes);
    expect(boxes.map((b) => b.type)).toEqual(['ftyp', 'moov', 'free', 'mdat']);
    const mdatBox = boxes.find((b) => b.type === 'mdat')!;
    expect(mdatBox.offset + mdatBox.headerSize).toBe(4096);
    expect(boxes.reduce((acc, b) => acc + b.size, 0)).toBe(diskBytes.byteLength);
  });

  it('aligns 1..7 byte header gaps cleanly via hdlr padding and falls back to trailing moov if slot is exceeded', async () => {
    const dir = makeTmpDir();

    // Measure compact header size first so we can hit gap === 5 cleanly
    const probe = new FaststartMp4Muxer({ width: 1280, height: 720, fps: 30, audio: null });
    probe.addVideoChunk(annexB, true, avcDesc);
    const unpaddedFront = probe.buildHeaderParts().reduce((s, p) => s + p.byteLength, 0);

    // 1. Boundary gap = 5 bytes (< 8 byte minimum free box) -> zero free box, exact match
    const alignedPath = path.join(dir, 'aligned_gap5.mp4');
    const alignedMuxer = new StreamingFaststartMp4Muxer({
      outputPath: alignedPath,
      width: 1280,
      height: 720,
      fps: 30,
      audio: null,
      batchBytes: 4,
      spillThresholdBytes: 4,
      reserveHeaderBytes: unpaddedFront + 5,
    });
    await alignedMuxer.addPackets([{ kind: 'video', bytes: annexB, isKey: true, description: avcDesc }]);
    await alignedMuxer.finalize();
    const alignedBoxes = listTopLevelMp4Boxes(new Uint8Array(fs.readFileSync(alignedPath)));
    expect(alignedBoxes.map((b) => b.type)).toEqual(['ftyp', 'moov', 'mdat']);
    const alignedMdat = alignedBoxes.find((b) => b.type === 'mdat')!;
    expect(alignedMdat.offset + alignedMdat.headerSize).toBe(unpaddedFront + 5);

    // 2. Fallback when moov exceeds tiny reserve slot -> trailing moov, still valid 1.0x container
    const fallbackPath = path.join(dir, 'trailing_moov.mp4');
    const fallbackMuxer = new StreamingFaststartMp4Muxer({
      outputPath: fallbackPath,
      width: 1280,
      height: 720,
      fps: 30,
      audio: null,
      batchBytes: 4,
      spillThresholdBytes: 4,
      reserveHeaderBytes: 256,
    });
    await fallbackMuxer.addPackets([{ kind: 'video', bytes: annexB, isKey: true, description: avcDesc }]);
    const fbRes = await fallbackMuxer.finalize();
    const fbBytes = new Uint8Array(fs.readFileSync(fallbackPath));
    expect(fbRes.totalBytes).toBe(fbBytes.byteLength);
    const fbBoxes = listTopLevelMp4Boxes(fbBytes);
    expect(fbBoxes.map((b) => b.type)).toEqual(['ftyp', 'free', 'mdat', 'moov']);
  });

  it('validates spilled preallocated faststart MP4 with real H.264 stream using ffprobe when available', async () => {
    const ff = await detectFfmpeg({});
    if (!ff.available || !ff.path) return;
    const ffprobe = path.join(
      path.dirname(ff.path),
      process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe',
    );
    if (!fs.existsSync(ffprobe)) return;

    const dir = makeTmpDir();
    // Generate a 1-frame raw Annex-B H.264 frame with FFmpeg
    const h264RawPath = path.join(dir, 'frame.h264');
    execFileSync(
      ff.path,
      ['-y', '-f', 'lavfi', '-i', 'color=c=blue:s=320x240:d=0.1:r=30', '-c:v', 'libx264', '-f', 'h264', h264RawPath],
      { stdio: 'ignore' },
    );
    const frameBytes = new Uint8Array(fs.readFileSync(h264RawPath));

    const outPath = path.join(dir, 'real_spilled.mp4');
    const muxer = new StreamingFaststartMp4Muxer({
      outputPath: outPath,
      width: 320,
      height: 240,
      fps: 30,
      audio: null,
      batchBytes: 8,
      spillThresholdBytes: 8,
      reserveHeaderBytes: 8192,
    });
    await muxer.addPackets([{ kind: 'video', bytes: frameBytes, isKey: true }]);
    await muxer.finalize();

    const probe = JSON.parse(
      execFileSync(ffprobe, ['-v', 'error', '-show_streams', '-of', 'json', outPath], {
        encoding: 'utf8',
      }),
    ) as { streams?: Array<{ codec_type?: string; codec_name?: string; width?: number; height?: number }> };
    const vid = probe.streams?.find((s) => s.codec_type === 'video');
    expect(vid?.codec_name).toBe('h264');
    expect(vid?.width).toBe(320);
    expect(vid?.height).toBe(240);
  });

  it('cleans up temporary files on abort or zero-frame finalize', async () => {
    const dir = makeTmpDir();
    const outPath = path.join(dir, 'aborted.mp4');

    const muxer = new StreamingFaststartMp4Muxer({
      outputPath: outPath,
      width: 1280,
      height: 720,
      fps: 30,
      batchBytes: 2,
      spillThresholdBytes: 2,
    });
    await muxer.open();
    await muxer.addPackets([
      { kind: 'video', bytes: new Uint8Array([0, 0, 0, 2, 0x65, 0xaa]), isKey: true },
    ]);
    expect(fs.existsSync(muxer.tempOutPath)).toBe(true);
    expect(fs.existsSync(muxer.tempMdatPath)).toBe(false);

    await muxer.abort();
    expect(fs.existsSync(muxer.tempMdatPath)).toBe(false);
    expect(fs.existsSync(muxer.tempOutPath)).toBe(false);
    expect(fs.existsSync(outPath)).toBe(false);

    const zeroMuxer = new StreamingFaststartMp4Muxer({
      outputPath: path.join(dir, 'empty.mp4'),
      width: 1280,
      height: 720,
    });
    await zeroMuxer.open();
    const zeroRes = await zeroMuxer.finalize();
    expect(zeroRes.frameCount).toBe(0);
    expect(fs.existsSync(zeroMuxer.tempMdatPath)).toBe(false);
    expect(fs.existsSync(zeroMuxer.tempOutPath)).toBe(false);
  });
});
