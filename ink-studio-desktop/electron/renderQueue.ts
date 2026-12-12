import { randomUUID } from 'node:crypto';
import type {
  ExportFinalizeResult,
  RenderJobSpec,
  RenderQueueJob,
} from './desktopTypes.ts';

interface InternalQueueEntry {
  job: RenderQueueJob;
  spec: RenderJobSpec;
}

export interface RenderQueueCallbacks {
  executeJob: (jobId: string, spec: RenderJobSpec) => Promise<void>;
  cancelActiveWorker: (jobId: string) => void;
  onQueueChanged: (jobs: RenderQueueJob[]) => void;
}

/**
 * Sequential background MP4 render queue manager.
 * Processes one job at a time so GPU/VRAM encoders never fight each other while
 * keeping the main Studio editor window responsive for editing other episodes.
 */
export class RenderQueueManager {
  private entries: InternalQueueEntry[] = [];
  private activeJobId: string | null = null;
  private cancelledIds = new Set<string>();
  private callbacks: RenderQueueCallbacks;

  constructor(callbacks: RenderQueueCallbacks) {
    this.callbacks = callbacks;
  }

  list(): RenderQueueJob[] {
    return this.entries.map((e) => ({ ...e.job }));
  }

  enqueue(spec: RenderJobSpec): RenderQueueJob {
    const job: RenderQueueJob = {
      id: randomUUID(),
      title: spec.title || spec.episodeId || spec.filename,
      episodeId: spec.episodeId || 'EPISODE',
      outputPath: spec.outputPath,
      filename: spec.filename,
      res: spec.res,
      fps: spec.fps,
      stopTime: spec.stopTime,
      status: 'queued',
      progress: 0,
      label: 'Queued for background render…',
      error: null,
      createdAt: new Date().toISOString(),
      startedAt: null,
      finishedAt: null,
    };
    this.entries.push({ job, spec });
    this.emit();
    void this.pump();
    return { ...job };
  }

  cancel(jobId: string): boolean {
    const entry = this.entries.find((e) => e.job.id === jobId);
    if (!entry) return false;
    if (entry.job.status === 'queued') {
      entry.job.status = 'cancelled';
      entry.job.label = 'Cancelled';
      entry.job.finishedAt = new Date().toISOString();
      this.emit();
      return true;
    }
    if (entry.job.status === 'running') {
      this.cancelledIds.add(jobId);
      entry.job.label = 'Stopping & saving rendered frames…';
      this.emit();
      this.callbacks.cancelActiveWorker(jobId);
      return true;
    }
    return false;
  }

  clearFinished(): RenderQueueJob[] {
    this.entries = this.entries.filter(
      (e) => e.job.status === 'queued' || e.job.status === 'running',
    );
    this.emit();
    return this.list();
  }

  reportProgress(jobId: string, progress: number, label: string): void {
    const entry = this.entries.find((e) => e.job.id === jobId);
    if (!entry || entry.job.status !== 'running') return;
    entry.job.progress = Math.max(0, Math.min(100, Math.round(progress)));
    entry.job.label = label;
    this.emit();
  }

  completeJob(jobId: string, result: Partial<ExportFinalizeResult> & { aborted?: boolean }): void {
    const entry = this.entries.find((e) => e.job.id === jobId);
    if (entry) {
      const wasCancelled = this.cancelledIds.has(jobId) || Boolean(result.aborted);
      this.cancelledIds.delete(jobId);
      entry.job.status = wasCancelled ? 'cancelled' : 'completed';
      entry.job.progress = 100;
      entry.job.totalBytes = result.totalBytes;
      entry.job.frameCount = result.frameCount;
      entry.job.label = wasCancelled
        ? `Stopped (${result.frameCount ?? 0} frames)`
        : `Completed (${((result.totalBytes ?? 0) / 1024 ** 2).toFixed(1)} MB)`;
      entry.job.finishedAt = new Date().toISOString();
    }
    if (this.activeJobId === jobId) {
      this.activeJobId = null;
    }
    this.emit();
    void this.pump();
  }

  failJob(jobId: string, errorMessage: string): void {
    const entry = this.entries.find((e) => e.job.id === jobId);
    if (entry) {
      this.cancelledIds.delete(jobId);
      entry.job.status = 'failed';
      entry.job.error = errorMessage;
      entry.job.label = `Failed: ${errorMessage}`;
      entry.job.finishedAt = new Date().toISOString();
    }
    if (this.activeJobId === jobId) {
      this.activeJobId = null;
    }
    this.emit();
    void this.pump();
  }

  private async pump(): Promise<void> {
    if (this.activeJobId !== null) return;
    const next = this.entries.find((e) => e.job.status === 'queued');
    if (!next) return;

    this.activeJobId = next.job.id;
    next.job.status = 'running';
    next.job.startedAt = new Date().toISOString();
    next.job.label = 'Starting background render worker…';
    this.emit();

    try {
      await this.callbacks.executeJob(next.job.id, next.spec);
    } catch (err) {
      if (this.activeJobId === next.job.id) {
        this.failJob(next.job.id, (err as Error).message || 'Worker launch failed');
      }
    }
  }

  private emit(): void {
    this.callbacks.onQueueChanged(this.list());
  }
}
