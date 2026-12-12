/**
 * Ink Explainer Studio — Lightweight Zero-Dependency ISO BMFF (MP4) Faststart Muxer
 * Supports H.264 (AVC / avc1) Constant Frame Rate video + AAC-LC (mp4a.40.2) audio.
 * Outputs moov-before-mdat (faststart) with 64-bit co64 chunk offsets (no 4GB limit)
 * and zero-copy Blob assembly for low memory usage on long 15–25 min videos.
 */
(function (root) {
  'use strict';

  const VIDEO_TIMESCALE = 90000;

  function u32(val) {
    const b = new Uint8Array(4);
    const dv = new DataView(b.buffer);
    dv.setUint32(0, val >>> 0, false);
    return b;
  }

  function u64(val) {
    const b = new Uint8Array(8);
    const dv = new DataView(b.buffer);
    const hi = Math.floor(val / 4294967296);
    const lo = val >>> 0;
    dv.setUint32(0, hi >>> 0, false);
    dv.setUint32(4, lo, false);
    return b;
  }

  function u16(val) {
    const b = new Uint8Array(2);
    b[0] = (val >> 8) & 0xff;
    b[1] = val & 0xff;
    return b;
  }

  function ascii(str) {
    const b = new Uint8Array(str.length);
    for (let i = 0; i < str.length; i++) b[i] = str.charCodeAt(i) & 0xff;
    return b;
  }

  function concatBytes(arrays) {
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

  function box(type, ...payloads) {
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

  function fullBox(type, version, flags, ...payloads) {
    const header = new Uint8Array(4);
    header[0] = version & 0xff;
    header[1] = (flags >> 16) & 0xff;
    header[2] = (flags >> 8) & 0xff;
    header[3] = flags & 0xff;
    return box(type, header, ...payloads);
  }

  function buildAudioSpecificConfig(sampleRate, channels) {
    const freqTable = [
      96000, 88200, 64000, 48000, 44100, 32000,
      24000, 22050, 16000, 12000, 11025, 8000, 7350
    ];
    let freqIdx = freqTable.indexOf(sampleRate);
    if (freqIdx < 0) freqIdx = 3; // fallback 48000 Hz
    const audioObjectType = 2; // AAC-LC
    const b0 = ((audioObjectType & 0x1f) << 3) | ((freqIdx >> 1) & 0x07);
    const b1 = ((freqIdx & 0x01) << 7) | ((channels & 0x0f) << 3);
    return new Uint8Array([b0, b1]);
  }

  function buildEsdsBox(ascBytes, bitrate) {
    const asc = ascBytes && ascBytes.byteLength >= 2 ? ascBytes : buildAudioSpecificConfig(48000, 2);
    const avgBitrate = bitrate || 192000;
    const maxBitrate = Math.round(avgBitrate * 1.25);

    // DecoderSpecificInfo (tag 0x05)
    const decSpecInfo = concatBytes([
      new Uint8Array([0x05, asc.byteLength]),
      asc
    ]);

    // DecoderConfigDescriptor (tag 0x04)
    const decCfgBody = concatBytes([
      new Uint8Array([0x40, 0x15, 0x00, 0x00, 0x00]), // AAC, audioStream, bufferSizeDB=0
      u32(maxBitrate),
      u32(avgBitrate),
      decSpecInfo
    ]);
    const decCfgDesc = concatBytes([
      new Uint8Array([0x04, decCfgBody.byteLength]),
      decCfgBody
    ]);

    // SLConfigDescriptor (tag 0x06)
    const slDesc = new Uint8Array([0x06, 0x01, 0x02]);

    // ES_Descriptor (tag 0x03)
    const esBody = concatBytes([
      new Uint8Array([0x00, 0x02, 0x00]), // ES_ID=2, flags=0
      decCfgDesc,
      slDesc
    ]);
    const esDesc = concatBytes([
      new Uint8Array([0x03, esBody.byteLength]),
      esBody
    ]);

    return fullBox('esds', 0, 0, esDesc);
  }

  /**
   * Detect Annex-B start codes (00 00 01 or 00 00 00 01) and split into NAL units.
   */
  function splitAnnexBNals(bytes) {
    const nals = [];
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

  function isLikelyAnnexB(bytes) {
    if (bytes.byteLength < 4) return false;
    return (
      (bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 0 && bytes[3] === 1) ||
      (bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 1)
    );
  }

  function buildAvcCFromSpsPps(sps, pps) {
    const profile = sps.byteLength > 1 ? sps[1] : 0x64;
    const compat = sps.byteLength > 2 ? sps[2] : 0x00;
    const level = sps.byteLength > 3 ? sps[3] : 0x28;
    return concatBytes([
      new Uint8Array([
        0x01, // configurationVersion
        profile,
        compat,
        level,
        0xff, // lengthSizeMinusOne = 3 (4-byte length prefix)
        0xe1  // numOfSequenceParameterSets = 1
      ]),
      u16(sps.byteLength),
      sps,
      new Uint8Array([0x01]), // numOfPictureParameterSets = 1
      u16(pps.byteLength),
      pps
    ]);
  }

  class FaststartMp4Muxer {
    constructor(options) {
      this.width = options.width;
      this.height = options.height;
      this.fps = options.fps || 30;
      this.frameDurationTicks = Math.round(VIDEO_TIMESCALE / this.fps);

      this.hasAudio = Boolean(options.audio);
      this.audioSampleRate = (options.audio && options.audio.sampleRate) || 48000;
      this.audioChannels = (options.audio && options.audio.numberOfChannels) || 2;
      this.audioBitrate = (options.audio && options.audio.bitrate) || 192000;
      this.audioFrameSamples = 1024; // AAC-LC frame size

      this.avcC = null;
      this.audioSpecificConfig = null;

      this.videoSamples = []; // { size, isKey, offsetInMdat }
      this.audioSamples = []; // { size, offsetInMdat }
      this.mdatChunks = [];   // Uint8Array[]
      this.mdatBytes = 0;
    }

    addVideoChunk(dataBytes, isKey, description) {
      let bytes = dataBytes instanceof Uint8Array ? dataBytes : new Uint8Array(dataBytes);

      if (description && !this.avcC) {
        this.avcC = description instanceof Uint8Array
          ? new Uint8Array(description)
          : new Uint8Array(description.buffer ? description.buffer.slice(description.byteOffset, description.byteOffset + description.byteLength) : description);
      }

      // If encoder produced Annex-B instead of AVCC, convert cleanly
      if (isLikelyAnnexB(bytes)) {
        const nals = splitAnnexBNals(bytes);
        let sps = null;
        let pps = null;
        const avccParts = [];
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

      const offsetInMdat = this.mdatBytes;
      this.mdatChunks.push(bytes);
      this.mdatBytes += bytes.byteLength;
      this.videoSamples.push({
        size: bytes.byteLength,
        isKey: Boolean(isKey),
        offsetInMdat
      });
    }

    addAudioChunk(dataBytes, description) {
      if (!this.hasAudio) return;
      let bytes = dataBytes instanceof Uint8Array ? dataBytes : new Uint8Array(dataBytes);

      // Strip ADTS header (7 bytes) if an encoder emitted ADTS-framed AAC
      if (bytes.byteLength > 7 && bytes[0] === 0xff && (bytes[1] & 0xf0) === 0xf0) {
        const hasCrc = (bytes[1] & 0x01) === 0;
        const hdrLen = hasCrc ? 9 : 7;
        if (bytes.byteLength > hdrLen) {
          bytes = bytes.subarray(hdrLen);
        }
      }

      if (description && !this.audioSpecificConfig) {
        this.audioSpecificConfig = description instanceof Uint8Array
          ? new Uint8Array(description)
          : new Uint8Array(description.buffer ? description.buffer.slice(description.byteOffset, description.byteOffset + description.byteLength) : description);
      }

      const offsetInMdat = this.mdatBytes;
      this.mdatChunks.push(bytes);
      this.mdatBytes += bytes.byteLength;
      this.audioSamples.push({
        size: bytes.byteLength,
        offsetInMdat
      });
    }

    _buildFtyp() {
      return box(
        'ftyp',
        ascii('isom'),
        u32(0x00000200),
        ascii('isom'),
        ascii('iso2'),
        ascii('avc1'),
        ascii('mp41')
      );
    }

    _buildMvhd(durationMs) {
      const matrix = new Uint8Array([
        0x00, 0x01, 0x00, 0x00, 0, 0, 0, 0, 0, 0, 0, 0,
        0, 0, 0, 0, 0x00, 0x01, 0x00, 0x00, 0, 0, 0, 0,
        0, 0, 0, 0, 0, 0, 0, 0, 0x40, 0x00, 0x00, 0x00
      ]);
      const nextTrackId = (this.hasAudio && this.audioSamples.length > 0) ? 3 : 2;
      return fullBox(
        'mvhd', 0, 0,
        u32(0), // creation_time
        u32(0), // modification_time
        u32(1000), // movie timescale (1000 = ms)
        u32(Math.max(1, Math.round(durationMs))),
        u32(0x00010000), // rate 1.0
        u16(0x0100),     // volume 1.0
        new Uint8Array(10),
        matrix,
        new Uint8Array(24),
        u32(nextTrackId)
      );
    }

    _buildVideoTrak(mdatDataOffset, movieDurationMs) {
      const n = this.videoSamples.length;
      const trackDurationTicks = n * this.frameDurationTicks;
      const matrix = new Uint8Array([
        0x00, 0x01, 0x00, 0x00, 0, 0, 0, 0, 0, 0, 0, 0,
        0, 0, 0, 0, 0x00, 0x01, 0x00, 0x00, 0, 0, 0, 0,
        0, 0, 0, 0, 0, 0, 0, 0, 0x40, 0x00, 0x00, 0x00
      ]);

      const tkhd = fullBox(
        'tkhd', 0, 0x000003,
        u32(0), u32(0),
        u32(1), // track_ID = 1
        u32(0),
        u32(Math.max(1, Math.round(movieDurationMs))),
        new Uint8Array(8),
        u16(0), u16(0), u16(0), u16(0),
        matrix,
        u32((this.width & 0xffff) << 16),
        u32((this.height & 0xffff) << 16)
      );

      const mdhd = fullBox(
        'mdhd', 0, 0,
        u32(0), u32(0),
        u32(VIDEO_TIMESCALE),
        u32(trackDurationTicks),
        u16(0x55c4), // 'und'
        u16(0)
      );

      const hdlr = fullBox(
        'hdlr', 0, 0,
        u32(0),
        ascii('vide'),
        new Uint8Array(12),
        ascii('VideoHandler\0')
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
        u16(1), // data_reference_index
        new Uint8Array(16),
        u16(this.width),
        u16(this.height),
        u32(0x00480000), // 72 dpi
        u32(0x00480000),
        u32(0),
        u16(1),
        new Uint8Array(32), // compressorname
        u16(0x0018),
        u16(0xffff),
        avcCBox,
        colrBox
      );

      const stsd = fullBox('stsd', 0, 0, u32(1), avc1);

      // Pure Constant Frame Rate stts
      const stts = fullBox('stts', 0, 0, u32(1), u32(n), u32(this.frameDurationTicks));

      // Sync samples (keyframes)
      const keyIndices = [];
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

      // Sample-to-Chunk: 1 sample per chunk
      const stsc = fullBox('stsc', 0, 0, u32(1), u32(1), u32(1), u32(1));

      // Sample sizes
      const stszBuf = new Uint8Array(8 + n * 4);
      const stszDv = new DataView(stszBuf.buffer);
      stszDv.setUint32(0, 0, false);
      stszDv.setUint32(4, n, false);
      for (let i = 0; i < n; i++) {
        stszDv.setUint32(8 + i * 4, this.videoSamples[i].size >>> 0, false);
      }
      const stsz = fullBox('stsz', 0, 0, stszBuf);

      // 64-bit chunk offsets (co64)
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

    _buildAudioTrak(mdatDataOffset, movieDurationMs) {
      const n = this.audioSamples.length;
      const trackDurationSamples = n * this.audioFrameSamples;
      const matrix = new Uint8Array([
        0x00, 0x01, 0x00, 0x00, 0, 0, 0, 0, 0, 0, 0, 0,
        0, 0, 0, 0, 0x00, 0x01, 0x00, 0x00, 0, 0, 0, 0,
        0, 0, 0, 0, 0, 0, 0, 0, 0x40, 0x00, 0x00, 0x00
      ]);

      const tkhd = fullBox(
        'tkhd', 0, 0x000003,
        u32(0), u32(0),
        u32(2), // track_ID = 2
        u32(0),
        u32(Math.max(1, Math.round(movieDurationMs))),
        new Uint8Array(8),
        u16(0), u16(0),
        u16(0x0100), // volume 1.0
        u16(0),
        matrix,
        u32(0), u32(0)
      );

      const mdhd = fullBox(
        'mdhd', 0, 0,
        u32(0), u32(0),
        u32(this.audioSampleRate),
        u32(trackDurationSamples),
        u16(0x55c4),
        u16(0)
      );

      const hdlr = fullBox(
        'hdlr', 0, 0,
        u32(0),
        ascii('soun'),
        new Uint8Array(12),
        ascii('SoundHandler\0')
      );

      const smhd = fullBox('smhd', 0, 0, new Uint8Array(4));
      const dref = fullBox('dref', 0, 0, u32(1), fullBox('url ', 0, 1));
      const dinf = box('dinf', dref);

      const esds = buildEsdsBox(
        this.audioSpecificConfig || buildAudioSpecificConfig(this.audioSampleRate, this.audioChannels),
        this.audioBitrate
      );

      const mp4a = box(
        'mp4a',
        new Uint8Array(6),
        u16(1), // data_reference_index
        new Uint8Array(8),
        u16(this.audioChannels),
        u16(16), // sampleSize
        u16(0),
        u16(0),
        u32((this.audioSampleRate & 0xffff) << 16),
        esds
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

    finalizeParts() {
      const ftyp = this._buildFtyp();
      const videoDurMs = (this.videoSamples.length / this.fps) * 1000;
      const audioDurMs = (this.hasAudio && this.audioSamples.length > 0)
        ? ((this.audioSamples.length * this.audioFrameSamples) / this.audioSampleRate) * 1000
        : 0;
      const movieDurMs = Math.max(videoDurMs, audioDurMs, 1);

      const includeAudio = this.hasAudio && this.audioSamples.length > 0;
      const useLargeMdat = (this.mdatBytes + 8) > 0xffffffff;
      const mdatHeaderSize = useLargeMdat ? 16 : 8;

      // Pass 1: measure moov byte size with dummy offset 0
      const dummyMoov = box(
        'moov',
        this._buildMvhd(movieDurMs),
        this._buildVideoTrak(0, videoDurMs || movieDurMs),
        ...(includeAudio ? [this._buildAudioTrak(0, audioDurMs || movieDurMs)] : [])
      );

      // Exact absolute byte offset where mdat payload begins
      const mdatDataOffset = ftyp.byteLength + dummyMoov.byteLength + mdatHeaderSize;

      // Pass 2: build final moov with exact co64 chunk offsets
      const finalMoov = box(
        'moov',
        this._buildMvhd(movieDurMs),
        this._buildVideoTrak(mdatDataOffset, videoDurMs || movieDurMs),
        ...(includeAudio ? [this._buildAudioTrak(mdatDataOffset, audioDurMs || movieDurMs)] : [])
      );

      let mdatHeader;
      if (useLargeMdat) {
        mdatHeader = concatBytes([
          u32(1),
          ascii('mdat'),
          u64(this.mdatBytes + 16)
        ]);
      } else {
        mdatHeader = concatBytes([
          u32(this.mdatBytes + 8),
          ascii('mdat')
        ]);
      }

      return [ftyp, finalMoov, mdatHeader, ...this.mdatChunks];
    }

    finalizeBlob() {
      return new Blob(this.finalizeParts(), { type: 'video/mp4' });
    }
  }

  root.FaststartMp4Muxer = FaststartMp4Muxer;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { FaststartMp4Muxer };
  }
})(typeof window !== 'undefined' ? window : globalThis);
