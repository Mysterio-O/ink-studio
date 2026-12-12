/**
 * Ink Explainer Studio — Lightweight Zero-Dependency ISO BMFF (MP4) Faststart Muxer
 * Supports H.264 (AVC / avc1) Constant Frame Rate video + AAC-LC (mp4a.40.2) audio.
 * Outputs moov-before-mdat (faststart) with 64-bit co64 chunk offsets (no 4GB limit)
 * and zero-copy Blob assembly for low memory usage on long 15–25 min videos.
 *
 * Ported 1:1 from the v3.6.1 inline script (index.html) — do not change box layout
 * without re-validating output against a real MP4 inspector.
 */

export const VIDEO_TIMESCALE = 90000;

export function u32(val: number): Uint8Array {
  const b = new Uint8Array(4);
  const dv = new DataView(b.buffer);
  dv.setUint32(0, val >>> 0, false);
  return b;
}

export function u64(val: number): Uint8Array {
  const b = new Uint8Array(8);
  const dv = new DataView(b.buffer);
  const hi = Math.floor(val / 4294967296);
  const lo = val >>> 0;
  dv.setUint32(0, hi >>> 0, false);
  dv.setUint32(4, lo, false);
  return b;
}

export function u16(val: number): Uint8Array {
  const b = new Uint8Array(2);
  b[0] = (val >> 8) & 0xff;
  b[1] = val & 0xff;
  return b;
}

export function ascii(str: string): Uint8Array {
  const b = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) b[i] = str.charCodeAt(i) & 0xff;
  return b;
}

export function concatBytes(arrays: Uint8Array[]): Uint8Array<ArrayBuffer> {
  let total = 0;
  for (let i = 0; i < arrays.length; i++) total += arrays[i].byteLength;
  const out = new Uint8Array(total);
  let offset = 0;
  for (let i = 0; i < arrays.length; i++) {
    out.set(arrays[i], offset);
    offset += arrays[i].byteLength;
  }
  return out;
}

export function box(type: string, ...payloads: Uint8Array[]): Uint8Array<ArrayBuffer> {
  let size = 8;
  for (let i = 0; i < payloads.length; i++) size += payloads[i].byteLength;
  const out = new Uint8Array(size);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, size >>> 0, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  let pos = 8;
  for (let i = 0; i < payloads.length; i++) {
    out.set(payloads[i], pos);
    pos += payloads[i].byteLength;
  }
  return out;
}

export function fullBox(
  type: string,
  version: number,
  flags: number,
  ...payloads: Uint8Array[]
): Uint8Array<ArrayBuffer> {
  const header = new Uint8Array(4);
  header[0] = version & 0xff;
  header[1] = (flags >> 16) & 0xff;
  header[2] = (flags >> 8) & 0xff;
  header[3] = flags & 0xff;
  return box(type, header, ...payloads);
}

export function buildAudioSpecificConfig(sampleRate: number, channels: number): Uint8Array {
  const freqTable = [
    96000, 88200, 64000, 48000, 44100, 32000,
    24000, 22050, 16000, 12000, 11025, 8000, 7350,
  ];
  let freqIdx = freqTable.indexOf(sampleRate);
  if (freqIdx < 0) freqIdx = 3; // fallback 48000 Hz
  const audioObjectType = 2; // AAC-LC
  const b0 = ((audioObjectType & 0x1f) << 3) | ((freqIdx >> 1) & 0x07);
  const b1 = ((freqIdx & 0x01) << 7) | ((channels & 0x0f) << 3);
  return new Uint8Array([b0, b1]);
}

export function buildEsdsBox(ascBytes: Uint8Array | null, bitrate: number): Uint8Array {
  const asc = ascBytes && ascBytes.byteLength >= 2 ? ascBytes : buildAudioSpecificConfig(48000, 2);
  const avgBitrate = bitrate || 192000;
  const maxBitrate = Math.round(avgBitrate * 1.25);

  const decSpecInfo = concatBytes([new Uint8Array([0x05, asc.byteLength]), asc]);

  const decCfgBody = concatBytes([
    new Uint8Array([0x40, 0x15, 0x00, 0x00, 0x00]),
    u32(maxBitrate),
    u32(avgBitrate),
    decSpecInfo,
  ]);
  const decCfgDesc = concatBytes([new Uint8Array([0x04, decCfgBody.byteLength]), decCfgBody]);

  const slDesc = new Uint8Array([0x06, 0x01, 0x02]);

  const esBody = concatBytes([new Uint8Array([0x00, 0x02, 0x00]), decCfgDesc, slDesc]);
  const esDesc = concatBytes([new Uint8Array([0x03, esBody.byteLength]), esBody]);

  return fullBox('esds', 0, 0, esDesc);
}

/** Detect Annex-B start codes (00 00 01 or 00 00 00 01) and split into NAL units. */
export function splitAnnexBNals(bytes: Uint8Array): Uint8Array[] {
  const nals: Uint8Array[] = [];
  const len = bytes.byteLength;
  let i = 0;
  let nalStart = -1;

  while (i < len) {
    let scLen = 0;
    if (i + 3 < len && bytes[i] === 0 && bytes[i + 1] === 0 && bytes[i + 2] === 0 && bytes[i + 3] === 1) {
      scLen = 4;
    } else if (i + 2 < len && bytes[i] === 0 && bytes[i + 1] === 0 && bytes[i + 2] === 1) {
      scLen = 3;
    }
    if (scLen > 0) {
      if (nalStart >= 0 && i > nalStart) {
        nals.push(bytes.subarray(nalStart, i));
      }
      i += scLen;
      nalStart = i;
    } else {
      i++;
    }
  }
  if (nalStart >= 0 && len > nalStart) {
    nals.push(bytes.subarray(nalStart, len));
  }
  return nals;
}

export function isLikelyAnnexB(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 4) return false;
  return (
    (bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 0 && bytes[3] === 1) ||
    (bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 1)
  );
}

export function buildAvcCFromSpsPps(sps: Uint8Array, pps: Uint8Array): Uint8Array<ArrayBuffer> {
  const profile = sps.byteLength > 1 ? sps[1] : 0x64;
  const compat = sps.byteLength > 2 ? sps[2] : 0x00;
  const level = sps.byteLength > 3 ? sps[3] : 0x28;
  return concatBytes([
    new Uint8Array([
      0x01,
      profile,
      compat,
      level,
      0xff,
      0xe1,
    ]),
    u16(sps.byteLength),
    sps,
    new Uint8Array([0x01]),
    u16(pps.byteLength),
    pps,
  ]);
}

export interface MuxerAudioOptions {
  sampleRate?: number;
  numberOfChannels?: number;
  bitrate?: number;
}

export interface MuxerOptions {
  width: number;
  height: number;
  fps?: number;
  audio?: MuxerAudioOptions | null;
  /** Optional streaming sink callback: when provided, mdat bytes are streamed instead of retained in memory. */
  onMdatChunk?: (bytes: Uint8Array<ArrayBuffer>) => void;
}

interface SampleEntry {
  size: number;
  offsetInMdat: number;
  isKey?: boolean;
}

function toArrayBufferUint8(data: Uint8Array | ArrayBuffer | ArrayBufferView): Uint8Array<ArrayBuffer> {
  if (data instanceof Uint8Array) {
    if (data.buffer instanceof ArrayBuffer) {
      return data as Uint8Array<ArrayBuffer>;
    }
    return new Uint8Array(data);
  }
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (data.buffer instanceof ArrayBuffer) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  return new Uint8Array(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
}

function copyUint8(data: Uint8Array | ArrayBuffer | ArrayBufferView): Uint8Array<ArrayBuffer> {
  const u = toArrayBufferUint8(data);
  return new Uint8Array(u);
}

export class FaststartMp4Muxer {
  width: number;
  height: number;
  fps: number;
  frameDurationTicks: number;

  hasAudio: boolean;
  audioSampleRate: number;
  audioChannels: number;
  audioBitrate: number;
  audioFrameSamples: number;

  avcC: Uint8Array<ArrayBuffer> | null;
  audioSpecificConfig: Uint8Array<ArrayBuffer> | null;

  videoSamples: SampleEntry[];
  audioSamples: SampleEntry[];
  mdatChunks: Uint8Array<ArrayBuffer>[];
  mdatBytes: number;
  private onMdatChunk: ((bytes: Uint8Array<ArrayBuffer>) => void) | null;

  constructor(options: MuxerOptions) {
    this.width = options.width;
    this.height = options.height;
    this.fps = options.fps || 30;
    this.frameDurationTicks = Math.round(VIDEO_TIMESCALE / this.fps);

    this.hasAudio = Boolean(options.audio);
    this.audioSampleRate = (options.audio && options.audio.sampleRate) || 48000;
    this.audioChannels = (options.audio && options.audio.numberOfChannels) || 2;
    this.audioBitrate = (options.audio && options.audio.bitrate) || 192000;
    this.audioFrameSamples = 1024;

    this.avcC = null;
    this.audioSpecificConfig = null;

    this.videoSamples = [];
    this.audioSamples = [];
    this.mdatChunks = [];
    this.mdatBytes = 0;
    this.onMdatChunk = options.onMdatChunk ?? null;
  }

  private _pushMdat(bytes: Uint8Array<ArrayBuffer>): number {
    const offsetInMdat = this.mdatBytes;
    if (this.onMdatChunk) {
      this.onMdatChunk(bytes);
    } else {
      this.mdatChunks.push(bytes);
    }
    this.mdatBytes += bytes.byteLength;
    return offsetInMdat;
  }

  addVideoChunk(
    dataBytes: Uint8Array | ArrayBuffer | ArrayBufferView,
    isKey: boolean,
    description?: Uint8Array | ArrayBuffer | ArrayBufferView | null,
  ): void {
    let bytes = toArrayBufferUint8(dataBytes);

    if (description && !this.avcC) {
      this.avcC = copyUint8(description);
    }

    if (isLikelyAnnexB(bytes)) {
      const nals = splitAnnexBNals(bytes);
      let sps: Uint8Array | null = null;
      let pps: Uint8Array | null = null;
      const avccParts: Uint8Array[] = [];
      for (let i = 0; i < nals.length; i++) {
        const nal = nals[i];
        if (nal.byteLength === 0) continue;
        const nalType = nal[0] & 0x1f;
        if (nalType === 7 && !sps) sps = nal;
        else if (nalType === 8 && !pps) pps = nal;
        if (nalType !== 7 && nalType !== 8) {
          avccParts.push(u32(nal.byteLength), nal);
        }
      }
      if (sps && pps && !this.avcC) {
        this.avcC = buildAvcCFromSpsPps(sps, pps);
      }
      bytes = concatBytes(avccParts);
    }

    const offsetInMdat = this._pushMdat(bytes);
    this.videoSamples.push({
      size: bytes.byteLength,
      isKey: Boolean(isKey),
      offsetInMdat,
    });
  }

  addAudioChunk(
    dataBytes: Uint8Array | ArrayBuffer | ArrayBufferView,
    description?: Uint8Array | ArrayBuffer | ArrayBufferView | null,
  ): void {
    if (!this.hasAudio) return;
    let bytes = toArrayBufferUint8(dataBytes);

    // Strip ADTS header (7 bytes) if an encoder emitted ADTS-framed AAC
    if (bytes.byteLength > 7 && bytes[0] === 0xff && (bytes[1] & 0xf0) === 0xf0) {
      const hasCrc = (bytes[1] & 0x01) === 0;
      const hdrLen = hasCrc ? 9 : 7;
      if (bytes.byteLength > hdrLen) {
        bytes = bytes.subarray(hdrLen) as Uint8Array<ArrayBuffer>;
      }
    }

    if (description && !this.audioSpecificConfig) {
      this.audioSpecificConfig = copyUint8(description);
    }

    const offsetInMdat = this._pushMdat(bytes);
    this.audioSamples.push({
      size: bytes.byteLength,
      offsetInMdat,
    });
  }

  private _buildFtyp(): Uint8Array<ArrayBuffer> {
    return box(
      'ftyp',
      ascii('isom'),
      u32(0x00000200),
      ascii('isom'),
      ascii('iso2'),
      ascii('avc1'),
      ascii('mp41'),
    );
  }

  private _buildMvhd(durationMs: number): Uint8Array {
    const matrix = new Uint8Array([
      0x00, 0x01, 0x00, 0x00, 0, 0, 0, 0, 0, 0, 0, 0,
      0, 0, 0, 0, 0x00, 0x01, 0x00, 0x00, 0, 0, 0, 0,
      0, 0, 0, 0, 0, 0, 0, 0, 0x40, 0x00, 0x00, 0x00,
    ]);
    const nextTrackId = this.hasAudio && this.audioSamples.length > 0 ? 3 : 2;
    return fullBox(
      'mvhd', 0, 0,
      u32(0),
      u32(0),
      u32(1000),
      u32(Math.max(1, Math.round(durationMs))),
      u32(0x00010000),
      u16(0x0100),
      new Uint8Array(10),
      matrix,
      new Uint8Array(24),
      u32(nextTrackId),
    );
  }

  private _buildVideoTrak(
    mdatDataOffset: number,
    movieDurationMs: number,
    extraHdlrPadBytes = 0,
  ): Uint8Array {
    const n = this.videoSamples.length;
    const trackDurationTicks = n * this.frameDurationTicks;
    const matrix = new Uint8Array([
      0x00, 0x01, 0x00, 0x00, 0, 0, 0, 0, 0, 0, 0, 0,
      0, 0, 0, 0, 0x00, 0x01, 0x00, 0x00, 0, 0, 0, 0,
      0, 0, 0, 0, 0, 0, 0, 0, 0x40, 0x00, 0x00, 0x00,
    ]);

    const tkhd = fullBox(
      'tkhd', 0, 0x000003,
      u32(0), u32(0),
      u32(1),
      u32(0),
      u32(Math.max(1, Math.round(movieDurationMs))),
      new Uint8Array(8),
      u16(0), u16(0), u16(0), u16(0),
      matrix,
      u32((this.width & 0xffff) << 16),
      u32((this.height & 0xffff) << 16),
    );

    const mdhd = fullBox(
      'mdhd', 0, 0,
      u32(0), u32(0),
      u32(VIDEO_TIMESCALE),
      u32(trackDurationTicks),
      u16(0x55c4),
      u16(0),
    );

    const hdlr = fullBox(
      'hdlr', 0, 0,
      u32(0),
      ascii('vide'),
      new Uint8Array(12),
      concatBytes([
        ascii('VideoHandler\0'),
        ...(extraHdlrPadBytes > 0 ? [new Uint8Array(extraHdlrPadBytes)] : []),
      ]),
    );

    const vmhd = fullBox('vmhd', 0, 1, new Uint8Array(8));
    const dref = fullBox('dref', 0, 0, u32(1), fullBox('url ', 0, 1));
    const dinf = box('dinf', dref);

    const avcCPayload = this.avcC || new Uint8Array([0x01, 0x64, 0x00, 0x28, 0xff, 0xe0, 0x00]);
    const avcCBox = box('avcC', avcCPayload);
    const colrBox = box('colr', ascii('nclx'), u16(1), u16(1), u16(1), new Uint8Array([0]));

    const avc1 = box(
      'avc1',
      new Uint8Array(6),
      u16(1),
      new Uint8Array(16),
      u16(this.width),
      u16(this.height),
      u32(0x00480000),
      u32(0x00480000),
      u32(0),
      u16(1),
      new Uint8Array(32),
      u16(0x0018),
      u16(0xffff),
      avcCBox,
      colrBox,
    );

    const stsd = fullBox('stsd', 0, 0, u32(1), avc1);
    const stts = fullBox('stts', 0, 0, u32(1), u32(n), u32(this.frameDurationTicks));

    const keyIndices: number[] = [];
    for (let i = 0; i < n; i++) {
      if (this.videoSamples[i].isKey) keyIndices.push(i + 1);
    }
    const stssBuf = new Uint8Array(4 + keyIndices.length * 4);
    const stssDv = new DataView(stssBuf.buffer);
    stssDv.setUint32(0, keyIndices.length, false);
    for (let i = 0; i < keyIndices.length; i++) {
      stssDv.setUint32(4 + i * 4, keyIndices[i], false);
    }
    const stss = fullBox('stss', 0, 0, stssBuf);

    const stsc = fullBox('stsc', 0, 0, u32(1), u32(1), u32(1), u32(1));

    const stszBuf = new Uint8Array(8 + n * 4);
    const stszDv = new DataView(stszBuf.buffer);
    stszDv.setUint32(0, 0, false);
    stszDv.setUint32(4, n, false);
    for (let i = 0; i < n; i++) {
      stszDv.setUint32(8 + i * 4, this.videoSamples[i].size >>> 0, false);
    }
    const stsz = fullBox('stsz', 0, 0, stszBuf);

    const co64Buf = new Uint8Array(4 + n * 8);
    const co64Dv = new DataView(co64Buf.buffer);
    co64Dv.setUint32(0, n, false);
    for (let i = 0; i < n; i++) {
      const absOffset = mdatDataOffset + this.videoSamples[i].offsetInMdat;
      const hi = Math.floor(absOffset / 4294967296);
      const lo = absOffset >>> 0;
      co64Dv.setUint32(4 + i * 8, hi >>> 0, false);
      co64Dv.setUint32(8 + i * 8, lo, false);
    }
    const co64 = fullBox('co64', 0, 0, co64Buf);

    const stbl = box('stbl', stsd, stts, stss, stsc, stsz, co64);
    const minf = box('minf', vmhd, dinf, stbl);
    const mdia = box('mdia', mdhd, hdlr, minf);
    return box('trak', tkhd, mdia);
  }

  private _buildAudioTrak(mdatDataOffset: number, movieDurationMs: number): Uint8Array {
    const n = this.audioSamples.length;
    const trackDurationSamples = n * this.audioFrameSamples;
    const matrix = new Uint8Array([
      0x00, 0x01, 0x00, 0x00, 0, 0, 0, 0, 0, 0, 0, 0,
      0, 0, 0, 0, 0x00, 0x01, 0x00, 0x00, 0, 0, 0, 0,
      0, 0, 0, 0, 0, 0, 0, 0, 0x40, 0x00, 0x00, 0x00,
    ]);

    const tkhd = fullBox(
      'tkhd', 0, 0x000003,
      u32(0), u32(0),
      u32(2),
      u32(0),
      u32(Math.max(1, Math.round(movieDurationMs))),
      new Uint8Array(8),
      u16(0), u16(0),
      u16(0x0100),
      u16(0),
      matrix,
      u32(0), u32(0),
    );

    const mdhd = fullBox(
      'mdhd', 0, 0,
      u32(0), u32(0),
      u32(this.audioSampleRate),
      u32(trackDurationSamples),
      u16(0x55c4),
      u16(0),
    );

    const hdlr = fullBox(
      'hdlr', 0, 0,
      u32(0),
      ascii('soun'),
      new Uint8Array(12),
      ascii('SoundHandler\0'),
    );

    const smhd = fullBox('smhd', 0, 0, new Uint8Array(4));
    const dref = fullBox('dref', 0, 0, u32(1), fullBox('url ', 0, 1));
    const dinf = box('dinf', dref);

    const esds = buildEsdsBox(
      this.audioSpecificConfig || buildAudioSpecificConfig(this.audioSampleRate, this.audioChannels),
      this.audioBitrate,
    );

    const mp4a = box(
      'mp4a',
      new Uint8Array(6),
      u16(1),
      new Uint8Array(8),
      u16(this.audioChannels),
      u16(16),
      u16(0),
      u16(0),
      u32((this.audioSampleRate & 0xffff) << 16),
      esds,
    );

    const stsd = fullBox('stsd', 0, 0, u32(1), mp4a);
    const stts = fullBox('stts', 0, 0, u32(1), u32(n), u32(this.audioFrameSamples));
    const stsc = fullBox('stsc', 0, 0, u32(1), u32(1), u32(1), u32(1));

    const stszBuf = new Uint8Array(8 + n * 4);
    const stszDv = new DataView(stszBuf.buffer);
    stszDv.setUint32(0, 0, false);
    stszDv.setUint32(4, n, false);
    for (let i = 0; i < n; i++) {
      stszDv.setUint32(8 + i * 4, this.audioSamples[i].size >>> 0, false);
    }
    const stsz = fullBox('stsz', 0, 0, stszBuf);

    const co64Buf = new Uint8Array(4 + n * 8);
    const co64Dv = new DataView(co64Buf.buffer);
    co64Dv.setUint32(0, n, false);
    for (let i = 0; i < n; i++) {
      const absOffset = mdatDataOffset + this.audioSamples[i].offsetInMdat;
      const hi = Math.floor(absOffset / 4294967296);
      const lo = absOffset >>> 0;
      co64Dv.setUint32(4 + i * 8, hi >>> 0, false);
      co64Dv.setUint32(8 + i * 8, lo, false);
    }
    const co64 = fullBox('co64', 0, 0, co64Buf);

    const stbl = box('stbl', stsd, stts, stsc, stsz, co64);
    const minf = box('minf', smhd, dinf, stbl);
    const mdia = box('mdia', mdhd, hdlr, minf);
    return box('trak', tkhd, mdia);
  }

  /** Build [ftyp, finalMoov, mdatHeader] with exact 64-bit co64 + optional large-mdat header. */
  buildHeaderParts(): Uint8Array<ArrayBuffer>[] {
    const ftyp = this._buildFtyp();
    const videoDurMs = (this.videoSamples.length / this.fps) * 1000;
    const audioDurMs =
      this.hasAudio && this.audioSamples.length > 0
        ? ((this.audioSamples.length * this.audioFrameSamples) / this.audioSampleRate) * 1000
        : 0;
    const movieDurMs = Math.max(videoDurMs, audioDurMs, 1);

    const includeAudio = this.hasAudio && this.audioSamples.length > 0;
    const useLargeMdat = this.mdatBytes + 8 > 0xffffffff;
    const mdatHeaderSize = useLargeMdat ? 16 : 8;

    const dummyMoov = box(
      'moov',
      this._buildMvhd(movieDurMs),
      this._buildVideoTrak(0, videoDurMs || movieDurMs),
      ...(includeAudio ? [this._buildAudioTrak(0, audioDurMs || movieDurMs)] : []),
    );

    const mdatDataOffset = ftyp.byteLength + dummyMoov.byteLength + mdatHeaderSize;

    const finalMoov = box(
      'moov',
      this._buildMvhd(movieDurMs),
      this._buildVideoTrak(mdatDataOffset, videoDurMs || movieDurMs),
      ...(includeAudio ? [this._buildAudioTrak(mdatDataOffset, audioDurMs || movieDurMs)] : []),
    );

    let mdatHeader: Uint8Array<ArrayBuffer>;
    if (useLargeMdat) {
      mdatHeader = concatBytes([u32(1), ascii('mdat'), u64(this.mdatBytes + 16)]);
    } else {
      mdatHeader = concatBytes([u32(this.mdatBytes + 8), ascii('mdat')]);
    }

    return [ftyp, finalMoov, mdatHeader];
  }

  /**
   * Build header boxes calibrated for a single-file export whose `mdat` payload bytes
   * have already been written sequentially at `reservedSlotBytes`.
   * Fills any leftover front slot cleanly with a standard ISO BMFF `free` box (or exact
   * `hdlr` NUL alignment if the remainder is 1..7 bytes) so `moov` stays faststart at
   * byte 0 with zero extra disk copy. Only falls back to trailing `moov` if the movie
   * index itself exceeds `reservedSlotBytes`.
   */
  buildReservedHeaderSlot(reservedSlotBytes: number): {
    fitsInFront: boolean;
    frontParts: Uint8Array<ArrayBuffer>[];
    trailingMoov: Uint8Array<ArrayBuffer> | null;
  } {
    const ftyp = this._buildFtyp();
    const videoDurMs = (this.videoSamples.length / this.fps) * 1000;
    const audioDurMs =
      this.hasAudio && this.audioSamples.length > 0
        ? ((this.audioSamples.length * this.audioFrameSamples) / this.audioSampleRate) * 1000
        : 0;
    const movieDurMs = Math.max(videoDurMs, audioDurMs, 1);

    const includeAudio = this.hasAudio && this.audioSamples.length > 0;
    const useLargeMdat = this.mdatBytes + 8 > 0xffffffff;
    const mdatHeaderSize = useLargeMdat ? 16 : 8;
    const mdatHeader: Uint8Array<ArrayBuffer> = useLargeMdat
      ? concatBytes([u32(1), ascii('mdat'), u64(this.mdatBytes + 16)])
      : concatBytes([u32(this.mdatBytes + 8), ascii('mdat')]);

    const makeFreeBox = (size: number): Uint8Array<ArrayBuffer> => {
      const buf = new Uint8Array(size);
      const dv = new DataView(buf.buffer);
      dv.setUint32(0, size >>> 0, false);
      buf[4] = 0x66; // 'f'
      buf[5] = 0x72; // 'r'
      buf[6] = 0x65; // 'e'
      buf[7] = 0x65; // 'e'
      return buf;
    };

    const mdatDataOffset = reservedSlotBytes;
    const makeMoov = (extraPad = 0) =>
      box(
        'moov',
        this._buildMvhd(movieDurMs),
        this._buildVideoTrak(mdatDataOffset, videoDurMs || movieDurMs, extraPad),
        ...(includeAudio ? [this._buildAudioTrak(mdatDataOffset, audioDurMs || movieDurMs)] : []),
      );

    let finalMoov = makeMoov(0);
    const slotBeforeMdat = reservedSlotBytes - mdatHeaderSize;
    let gap = slotBeforeMdat - (ftyp.byteLength + finalMoov.byteLength);

    if (gap > 0 && gap < 8) {
      // ISO BMFF boxes require >=8 bytes; pad NUL bytes inside `VideoHandler\0` so gap becomes 0.
      finalMoov = makeMoov(gap);
      gap = slotBeforeMdat - (ftyp.byteLength + finalMoov.byteLength);
    }

    if (gap === 0) {
      return {
        fitsInFront: true,
        frontParts: [ftyp, finalMoov, mdatHeader],
        trailingMoov: null,
      };
    }

    if (gap >= 8) {
      return {
        fitsInFront: true,
        frontParts: [ftyp, finalMoov, makeFreeBox(gap), mdatHeader],
        trailingMoov: null,
      };
    }

    // Extreme duration fallback (e.g. >4.5h 60fps where moov > reservedSlotBytes):
    // still zero extra copy — place a `free` placeholder before `mdat` and append `moov` at EOF.
    const fallbackFree = slotBeforeMdat - ftyp.byteLength;
    return {
      fitsInFront: false,
      frontParts: [
        ftyp,
        ...(fallbackFree >= 8 ? [makeFreeBox(fallbackFree)] : []),
        mdatHeader,
      ],
      trailingMoov: finalMoov,
    };
  }

  finalizeParts(): Uint8Array<ArrayBuffer>[] {
    return [...this.buildHeaderParts(), ...this.mdatChunks];
  }

  finalizeBlob(): Blob {
    return new Blob(this.finalizeParts(), { type: 'video/mp4' });
  }

  /** Concatenated container bytes (ftyp + moov + mdat header + payload). Useful for tests. */
  finalizeBytes(): Uint8Array<ArrayBuffer> {
    return concatBytes(this.finalizeParts());
  }
}
