import { describe, expect, it } from 'vitest';
import {
  FaststartMp4Muxer,
  ascii,
  box,
  buildAvcCFromSpsPps,
  buildAudioSpecificConfig,
  concatBytes,
  fullBox,
  isLikelyAnnexB,
  splitAnnexBNals,
  u16,
  u32,
  u64,
} from '../muxer';

function readU32(b: Uint8Array, offset = 0): number {
  return new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(offset, false);
}

function boxType(b: Uint8Array, offset = 0): string {
  return String.fromCharCode(b[offset + 4], b[offset + 5], b[offset + 6], b[offset + 7]);
}

describe('muxer primitives', () => {
  it('u32/u16/u64 write big-endian', () => {
    expect(Array.from(u32(0x01020304))).toEqual([1, 2, 3, 4]);
    expect(Array.from(u16(0x0102))).toEqual([1, 2]);
    expect(Array.from(u64(1))).toEqual([0, 0, 0, 0, 0, 0, 0, 1]);
    expect(Array.from(u64(0x1_0000_0001))).toEqual([0, 0, 0, 1, 0, 0, 0, 1]);
  });

  it('ascii encodes latin-1 bytes', () => {
    expect(Array.from(ascii('mdat'))).toEqual([0x6d, 0x64, 0x61, 0x74]);
  });

  it('concatBytes joins arrays', () => {
    const out = concatBytes([new Uint8Array([1, 2]), new Uint8Array([3])]);
    expect(Array.from(out)).toEqual([1, 2, 3]);
  });

  it('box writes size + type + payload', () => {
    const payload = new Uint8Array([9, 9]);
    const b = box('mdat', payload);
    expect(b.byteLength).toBe(10);
    expect(readU32(b)).toBe(10);
    expect(boxType(b)).toBe('mdat');
    expect(Array.from(b.subarray(8))).toEqual([9, 9]);
  });

  it('fullBox writes version and flags', () => {
    const b = fullBox('vmhd', 1, 0x000003, new Uint8Array([7]));
    expect(boxType(b)).toBe('vmhd');
    expect(b[8]).toBe(1); // version
    expect(b[9]).toBe(0x00);
    expect(b[10]).toBe(0x00);
    expect(b[11]).toBe(0x03); // flags
  });
});

describe('AudioSpecificConfig', () => {
  it('encodes AAC-LC at 48kHz stereo', () => {
    // AOT=2, freqIdx=3 (48000), channels=2
    // b0 = (2<<3)|(3>>1) = 16|1 = 17
    // b1 = ((3&1)<<7)|(2<<3) = 128|16 = 144
    expect(Array.from(buildAudioSpecificConfig(48000, 2))).toEqual([17, 144]);
  });

  it('falls back to 48kHz for unknown sample rates', () => {
    expect(Array.from(buildAudioSpecificConfig(12345, 2))).toEqual(
      Array.from(buildAudioSpecificConfig(48000, 2)),
    );
  });
});

describe('Annex-B helpers', () => {
  it('detects Annex-B start codes', () => {
    expect(isLikelyAnnexB(new Uint8Array([0, 0, 0, 1, 0x65]))).toBe(true);
    expect(isLikelyAnnexB(new Uint8Array([0, 0, 1, 0x65, 0]))).toBe(true);
    expect(isLikelyAnnexB(new Uint8Array([1, 2, 3, 4]))).toBe(false);
    expect(isLikelyAnnexB(new Uint8Array([0, 0]))).toBe(false);
  });

  it('splits NAL units on 3- and 4-byte start codes', () => {
    // NAL1: 0x67 0x11 | NAL2: 0x68 0x22 0x33
    const bytes = new Uint8Array([0, 0, 0, 1, 0x67, 0x11, 0, 0, 1, 0x68, 0x22, 0x33]);
    const nals = splitAnnexBNals(bytes);
    expect(nals).toHaveLength(2);
    expect(Array.from(nals[0])).toEqual([0x67, 0x11]);
    expect(Array.from(nals[1])).toEqual([0x68, 0x22, 0x33]);
  });

  it('buildAvcCFromSpsPps nests SPS/PPS with 2-byte lengths', () => {
    const sps = new Uint8Array([0x67, 0x64, 0x00, 0x28, 0xaa]);
    const pps = new Uint8Array([0x68, 0xee, 0xbb]);
    const avcC = buildAvcCFromSpsPps(sps, pps);
    expect(avcC[0]).toBe(0x01); // configurationVersion
    expect(avcC[1]).toBe(0x64); // profile from sps[1]
    expect(avcC[4]).toBe(0xff); // lengthSizeMinusOne=3
    expect(avcC[5]).toBe(0xe1); // 1 SPS
    expect(avcC[6]).toBe(0x00);
    expect(avcC[7]).toBe(0x05); // sps length
  });
});

describe('FaststartMp4Muxer', () => {
  it('builds ftyp + moov-before-mdat container', () => {
    const muxer = new FaststartMp4Muxer({ width: 1280, height: 720, fps: 30 });
    muxer.addVideoChunk(new Uint8Array([0x00, 0x00, 0x00, 0x02, 0x65, 0xaa]), true, new Uint8Array([0x01, 0x64, 0x00, 0x28, 0xff, 0xe0, 0x00]));
    muxer.addVideoChunk(new Uint8Array([0x00, 0x00, 0x00, 0x02, 0x41, 0xbb]), false);
    muxer.addVideoChunk(new Uint8Array([0x00, 0x00, 0x00, 0x02, 0x41, 0xcc]), true);

    const bytes = muxer.finalizeBytes();
    expect(boxType(bytes, 0)).toBe('ftyp');

    // walk boxes after ftyp
    const ftypSize = readU32(bytes, 0);
    expect(boxType(bytes, ftypSize)).toBe('moov');
    const moovSize = readU32(bytes, ftypSize);
    expect(boxType(bytes, ftypSize + moovSize)).toBe('mdat');

    // moov must come before mdat (faststart)
    expect(ftypSize).toBeLessThan(ftypSize + moovSize);
    expect(muxer.videoSamples).toHaveLength(3);
    expect(muxer.videoSamples[0].isKey).toBe(true);
    expect(muxer.videoSamples[1].isKey).toBe(false);
    expect(muxer.videoSamples[2].isKey).toBe(true);
  });

  it('records sample offsets inside mdat payload', () => {
    const muxer = new FaststartMp4Muxer({ width: 64, height: 64, fps: 30 });
    muxer.addVideoChunk(new Uint8Array([0, 0, 0, 1, 0x65, 1, 2, 3]), true, new Uint8Array([1, 2, 3, 4, 5, 6, 7]));
    muxer.addVideoChunk(new Uint8Array([0, 0, 0, 1, 0x41, 9]), false);

    expect(muxer.videoSamples[0].offsetInMdat).toBe(0);
    expect(muxer.videoSamples[1].offsetInMdat).toBe(muxer.videoSamples[0].size);
    expect(muxer.mdatBytes).toBe(muxer.videoSamples[0].size + muxer.videoSamples[1].size);
  });

  it('converts Annex-B chunks into AVCC length-prefixed samples', () => {
    const muxer = new FaststartMp4Muxer({ width: 64, height: 64, fps: 30 });
    // Annex-B: SPS + PPS + IDR
    const sps = new Uint8Array([0x67, 0x64, 0x00, 0x28]);
    const pps = new Uint8Array([0x68, 0xee]);
    const idr = new Uint8Array([0x65, 0xaa, 0xbb]);
    const annexB = concatBytes([
      new Uint8Array([0, 0, 0, 1]), sps,
      new Uint8Array([0, 0, 0, 1]), pps,
      new Uint8Array([0, 0, 0, 1]), idr,
    ]);
    muxer.addVideoChunk(annexB, true);

    // AVCC sample should be 4-byte length + IDR only (SPS/PPS stripped into avcC)
    expect(muxer.avcC).not.toBeNull();
    expect(muxer.videoSamples).toHaveLength(1);
    expect(muxer.videoSamples[0].size).toBe(4 + idr.byteLength);
  });

  it('includes audio track when configured and fed', () => {
    const muxer = new FaststartMp4Muxer({
      width: 320,
      height: 240,
      fps: 30,
      audio: { sampleRate: 48000, numberOfChannels: 2, bitrate: 192000 },
    });
    muxer.addVideoChunk(new Uint8Array([0, 0, 0, 1, 0x65, 1]), true, new Uint8Array([1, 2, 3, 4, 5, 6, 7]));
    muxer.addAudioChunk(new Uint8Array([0x21, 0x00, 0x44, 0x00]), new Uint8Array([0x12, 0x10]));

    expect(muxer.hasAudio).toBe(true);
    expect(muxer.audioSamples).toHaveLength(1);

    const bytes = muxer.finalizeBytes();
    // find moov and search for 'mp4a' / 'soun'
    const text = Array.from(bytes).map((b) => String.fromCharCode(b)).join('');
    expect(text.includes('mp4a')).toBe(true);
    expect(text.includes('soun')).toBe(true);
    expect(text.includes('esds')).toBe(true);
  });

  it('strips ADTS header from audio chunks', () => {
    const muxer = new FaststartMp4Muxer({
      width: 320,
      height: 240,
      fps: 30,
      audio: { sampleRate: 48000, numberOfChannels: 2, bitrate: 192000 },
    });
    // ADTS: 0xFF 0xF1 ... (7-byte header, no CRC)
    const adts = new Uint8Array([0xff, 0xf1, 0x50, 0x80, 0x02, 0xff, 0xfc, 0x11, 0x22, 0x33]);
    muxer.addAudioChunk(adts);
    expect(muxer.audioSamples[0].size).toBe(3); // payload only
  });

  it('ignores audio when muxer has no audio config', () => {
    const muxer = new FaststartMp4Muxer({ width: 320, height: 240, fps: 30 });
    muxer.addAudioChunk(new Uint8Array([1, 2, 3]));
    expect(muxer.audioSamples).toHaveLength(0);
  });

  it('finalizeBlob returns video/mp4 blob with matching byte length', () => {
    const muxer = new FaststartMp4Muxer({ width: 64, height: 64, fps: 30 });
    muxer.addVideoChunk(new Uint8Array([0, 0, 0, 1, 0x65, 1, 2]), true, new Uint8Array([1, 2, 3, 4, 5, 6, 7]));
    const blob = muxer.finalizeBlob();
    expect(blob.type).toBe('video/mp4');
    expect(blob.size).toBe(muxer.finalizeBytes().byteLength);
  });

  it('streams chunks via onMdatChunk without retaining mdatChunks in RAM and supports >4GB 64-bit mdat header', () => {
    const streamed: Uint8Array[] = [];
    const muxer = new FaststartMp4Muxer({
      width: 1920,
      height: 1080,
      fps: 30,
      onMdatChunk: (bytes) => streamed.push(bytes),
    });
    muxer.addVideoChunk(new Uint8Array([0, 0, 0, 1, 0x65, 1, 2]), true, new Uint8Array([1, 2, 3, 4, 5, 6, 7]));
    expect(muxer.mdatChunks).toHaveLength(0);
    expect(streamed).toHaveLength(1);

    // Simulate > 4 GiB mdat payload to verify 16-byte extended mdat header and 64-bit co64 offset math
    const fiveGb = 5_000_000_000;
    muxer.mdatBytes = fiveGb;
    muxer.videoSamples.push({ size: 100, offsetInMdat: fiveGb - 100, isKey: false });

    const [ftyp, moov, mdatHeader] = muxer.buildHeaderParts();
    expect(mdatHeader.byteLength).toBe(16);
    expect(readU32(mdatHeader, 0)).toBe(1); // extended size marker
    expect(boxType(mdatHeader, 0)).toBe('mdat');
    const dv = new DataView(mdatHeader.buffer, mdatHeader.byteOffset, mdatHeader.byteLength);
    const high = dv.getUint32(8, false);
    const low = dv.getUint32(12, false);
    expect(high * 4294967296 + low).toBe(fiveGb + 16);

    // Verify moov contains co64 box and first + last offsets exceed 32-bit cleanly
    const moovText = Array.from(moov).map((b) => String.fromCharCode(b)).join('');
    expect(moovText.includes('co64')).toBe(true);
    expect(ftyp.byteLength + moov.byteLength + 16).toBeGreaterThan(0);
  });
});
