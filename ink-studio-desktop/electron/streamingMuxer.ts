import fs from 'node:fs';
import path from 'node:path';
import { FaststartMp4Muxer, type MuxerAudioOptions } from '../src/engine/muxer.ts';
import type { ExportChunkPacket, ExportFinalizeResult } from './desktopTypes.ts';

const DEFAULT_BATCH_BYTES = 4 * 1024 * 1024; // 4 MiB flush granularity
const DEFAULT_SPILL_THRESHOLD_BYTES = 16 * 1024 * 1024; // Keep tiny/test clips compact in memory first
const DEFAULT_HEADER_RESERVE_BYTES = 24 * 1024 * 1024; // 24 MiB front slot (~4.5h 60fps capacity)

export interface StreamingMuxerOptions {
  outputPath: string;
  width: number;
  height: number;
  fps?: number;
  audio?: MuxerAudioOptions | null;
  batchBytes?: number;
  /** Byte threshold before switching from compact in-memory finish to preallocated single-file disk streaming. */
  spillThresholdBytes?: number;
  /** Front slot reserved for `ftyp` + `moov` + `free` + `mdat` header when streaming large files directly to disk. */
  reserveHeaderBytes?: number;
}

async function writeAllAtOffset(
  handle: fs.promises.FileHandle,
  buf: Uint8Array,
  fileOffset: number,
): Promise<number> {
  const nodeBuf = Buffer.isBuffer(buf)
    ? buf
    : Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  let pos = 0;
  while (pos < nodeBuf.byteLength) {
    const { bytesWritten } = await handle.write(
      nodeBuf,
      pos,
      nodeBuf.byteLength - pos,
      fileOffset + pos,
    );
    pos += bytesWritten;
  }
  return fileOffset + pos;
}

/**
 * Node.js direct-to-disk streaming MP4 muxer (1.0x disk usage).
 * - Exports under `spillThresholdBytes` flush sequentially in a single pass with zero padding.
 * - Larger exports reserve a 24 MiB header slot at offset 0 of a single `.tmp.mp4` file and stream
 *   `mdat` payload bytes sequentially right after it. Finalizing simply fills `[0 .. reserve-1]`
 *   with `[ftyp][moov][free][mdatHeader]` in <50 ms without ever duplicating gigabytes on disk.
 */
export class StreamingFaststartMp4Muxer {
  readonly outputPath: string;
  readonly tempMdatPath: string;
  readonly tempOutPath: string;
  readonly core: FaststartMp4Muxer;
  private readonly batchBytes: number;
  private readonly spillThresholdBytes: number;
  private readonly reserveHeaderBytes: number;

  private outHandle: fs.promises.FileHandle | null = null;
  private spilledToDisk = false;
  private writtenMdatBytes = 0;
  private pendingBuffers: Buffer[] = [];
  private pendingBytes = 0;
  private closed = false;

  constructor(options: StreamingMuxerOptions) {
    this.outputPath = options.outputPath;
    this.tempMdatPath = `${options.outputPath}.mdat.part`;
    this.tempOutPath = `${options.outputPath}.tmp.mp4`;
    this.batchBytes = options.batchBytes ?? DEFAULT_BATCH_BYTES;
    this.spillThresholdBytes = options.spillThresholdBytes ?? DEFAULT_SPILL_THRESHOLD_BYTES;
    this.reserveHeaderBytes = options.reserveHeaderBytes ?? DEFAULT_HEADER_RESERVE_BYTES;
    this.core = new FaststartMp4Muxer({
      width: options.width,
      height: options.height,
      fps: options.fps,
      audio: options.audio,
      onMdatChunk: (bytes) => {
        const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        this.pendingBuffers.push(buf);
        this.pendingBytes += buf.byteLength;
      },
    });
  }

  async open(): Promise<void> {
    if (this.outHandle) return;
    await fs.promises.mkdir(path.dirname(this.outputPath), { recursive: true });
    this.outHandle = await fs.promises.open(this.tempOutPath, 'w+');
  }

  async addPackets(packets: ExportChunkPacket[]): Promise<void> {
    if (this.closed) throw new Error('StreamingFaststartMp4Muxer is already closed');

    for (let i = 0; i < packets.length; i++) {
      const p = packets[i];
      if (p.kind === 'audio') {
        this.core.addAudioChunk(p.bytes, p.description ?? null);
      } else {
        this.core.addVideoChunk(p.bytes, Boolean(p.isKey), p.description ?? null);
      }
    }

    if (!this.spilledToDisk) {
      if (this.pendingBytes >= this.spillThresholdBytes) {
        this.spilledToDisk = true;
        await this.flushPending();
      }
    } else if (this.pendingBytes >= this.batchBytes) {
      await this.flushPending();
    }
  }

  async flushPending(): Promise<void> {
    if (!this.spilledToDisk || this.pendingBytes === 0) return;
    if (!this.outHandle) await this.open();
    const coalesced =
      this.pendingBuffers.length === 1
        ? this.pendingBuffers[0]
        : Buffer.concat(this.pendingBuffers, this.pendingBytes);
    this.pendingBuffers = [];
    this.pendingBytes = 0;

    const writeOffset = this.reserveHeaderBytes + this.writtenMdatBytes;
    try {
      await writeAllAtOffset(this.outHandle!, coalesced, writeOffset);
      this.writtenMdatBytes += coalesced.byteLength;
    } catch (err) {
      await this.abort().catch(() => {});
      if ((err as NodeJS.ErrnoException)?.code === 'ENOSPC') {
        const drive = path.parse(this.outputPath).root || path.dirname(this.outputPath);
        throw new Error(
          `Not enough free disk space on ${drive} while writing ${path.basename(this.outputPath)}. Export to a drive with more free space or free space on ${drive}.`,
        );
      }
      throw err;
    }
  }

  async finalize(): Promise<ExportFinalizeResult> {
    if (this.closed) throw new Error('StreamingFaststartMp4Muxer already finalized or aborted');
    const frameCount = this.core.videoSamples.length;
    if (frameCount === 0) {
      await this.abort();
      return { outputPath: this.outputPath, totalBytes: 0, frameCount: 0 };
    }

    try {
      await this.open();
      let totalBytes = 0;

      if (!this.spilledToDisk) {
        // Small/test export path (< spillThresholdBytes): single compact pass with zero padding.
        const headers = this.core.buildHeaderParts();
        let pos = 0;
        for (const h of headers) {
          pos = await writeAllAtOffset(this.outHandle!, h, pos);
        }
        const mdatBuf =
          this.pendingBuffers.length === 1
            ? this.pendingBuffers[0]
            : Buffer.concat(this.pendingBuffers, this.pendingBytes);
        this.pendingBuffers = [];
        this.pendingBytes = 0;
        pos = await writeAllAtOffset(this.outHandle!, mdatBuf, pos);
        totalBytes = pos;
      } else {
        // Large export path: flush trailing mdat, patch [0 .. reserveHeaderBytes-1] in place.
        await this.flushPending();
        const slot = this.core.buildReservedHeaderSlot(this.reserveHeaderBytes);
        let pos = 0;
        for (const part of slot.frontParts) {
          pos = await writeAllAtOffset(this.outHandle!, part, pos);
        }
        totalBytes = this.reserveHeaderBytes + this.writtenMdatBytes;
        if (slot.trailingMoov) {
          totalBytes = await writeAllAtOffset(this.outHandle!, slot.trailingMoov, totalBytes);
        }
      }

      if (this.outHandle) {
        await this.outHandle.close();
        this.outHandle = null;
      }

      await fs.promises.rm(this.outputPath, { force: true }).catch(() => {});
      await fs.promises.rename(this.tempOutPath, this.outputPath);

      this.closed = true;
      return {
        outputPath: this.outputPath,
        totalBytes,
        frameCount,
      };
    } catch (err) {
      await this.abort().catch(() => {});
      if ((err as NodeJS.ErrnoException)?.code === 'ENOSPC') {
        const drive = path.parse(this.outputPath).root || path.dirname(this.outputPath);
        throw new Error(
          `Not enough free disk space on ${drive} while writing ${path.basename(this.outputPath)}. Export to a drive with more free space or free space on ${drive}.`,
        );
      }
      throw err;
    }
  }

  async abort(): Promise<void> {
    this.closed = true;
    this.pendingBuffers = [];
    this.pendingBytes = 0;
    if (this.outHandle) {
      try {
        await this.outHandle.close();
      } catch {
        /* ignore close errors */
      }
      this.outHandle = null;
    }
    await fs.promises.rm(this.tempMdatPath, { force: true }).catch(() => {});
    await fs.promises.rm(this.tempOutPath, { force: true }).catch(() => {});
  }
}
