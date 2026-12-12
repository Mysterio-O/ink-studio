import { formatTime } from '../lib/format';
import { getDesktopApi, type RenderQueueJob } from '../desktop/bridge';

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}

export function RenderQueueModal({
  open,
  onClose,
  jobs,
}: {
  open: boolean;
  onClose: () => void;
  jobs: RenderQueueJob[];
}) {
  if (!open) return null;

  const api = getDesktopApi();
  const hasFinished = jobs.some(
    (j) => j.status === 'completed' || j.status === 'failed' || j.status === 'cancelled',
  );

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Background Render Queue">
      <div className="modal modal-wide">
        <div className="modal-head">
          <h2>📋 Background Render Queue</h2>
          <div className="row" style={{ gap: '0.45rem' }}>
            {hasFinished && api ? (
              <button
                type="button"
                className="btn btn-xs"
                onClick={() => void api.queueClearFinished()}
              >
                Clear Finished
              </button>
            ) : null}
            <button type="button" className="btn btn-xs" onClick={onClose} aria-label="Close">
              ✕
            </button>
          </div>
        </div>

        <div className="modal-body">
          <p className="empty-body">
            Queued exports run sequentially in an isolated background renderer so you can keep
            editing other episodes without slowing down or interrupting renders.
          </p>

          {jobs.length === 0 ? (
            <div className="empty-box">
              No render jobs queued yet. Click <strong>📋 Queue Export</strong> in the Export bar to
              render in the background.
            </div>
          ) : (
            <div className="recent-list">
              {jobs.map((job) => (
                <div key={job.id} className="queue-card">
                  <div className="queue-card-head">
                    <div className="recent-card-title">
                      <span
                        className={`badge ${
                          job.status === 'completed'
                            ? 'badge-vid'
                            : job.status === 'failed'
                              ? 'badge-danger'
                              : job.status === 'running'
                                ? 'badge-arch'
                                : 'badge-muted'
                        }`}
                      >
                        {job.status.toUpperCase()}
                      </span>
                      <strong>{job.title}</strong>
                      <span className="meta mono">
                        {job.res}p · {job.fps}fps · {formatTime(job.stopTime, false)}
                      </span>
                    </div>
                    <div className="row" style={{ gap: '0.4rem' }}>
                      {job.status === 'queued' || job.status === 'running' ? (
                        <button
                          type="button"
                          className="btn btn-danger btn-xs"
                          onClick={() => void api?.queueCancel(job.id)}
                        >
                          {job.status === 'running' ? '⏹ Stop' : 'Cancel'}
                        </button>
                      ) : null}
                      {job.status === 'completed' ? (
                        <button
                          type="button"
                          className="btn btn-xs"
                          onClick={() => void api?.revealInExplorer(job.outputPath)}
                        >
                          📂 Show in Folder
                        </button>
                      ) : null}
                    </div>
                  </div>

                  <div className="recent-card-path mono" title={job.outputPath}>
                    {job.outputPath}
                  </div>

                  <div className="progress" style={{ marginTop: '0.25rem' }}>
                    <div className="progress-bar" style={{ width: `${job.progress}%` }} />
                    <span className="meta">
                      {job.progress}% · {job.label}
                      {job.totalBytes ? ` (${formatBytes(job.totalBytes)})` : ''}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
