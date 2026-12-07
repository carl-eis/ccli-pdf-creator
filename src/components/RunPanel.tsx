import type { ItemStatus } from "../api";
import { completedCount, summaryText, type RunState } from "../run";

interface Props {
  run: RunState;
  signedIn: boolean;
  loggingIn: boolean;
  onLogin: () => void;
  onAgain: () => void;
  onCancel: () => void;
  onOpenFolder: () => void;
  onDismiss: () => void;
}

const STATUS_LABEL: Record<ItemStatus, string> = {
  queued: "Waiting",
  downloading: "Downloading",
  done: "Done",
  skipped: "Already there",
  failed: "Failed",
};

const STATUS_ICON: Record<ItemStatus, string> = {
  queued: "·",
  downloading: "↓",
  done: "✓",
  skipped: "=",
  failed: "✗",
};

export function RunPanel({
  run,
  signedIn,
  loggingIn,
  onLogin,
  onAgain,
  onCancel,
  onOpenFolder,
  onDismiss,
}: Props) {
  const total = run.items.length;
  const completed = completedCount(run.items);
  const running = run.phase === "running";
  const s = run.summary;

  return (
    <section className="run" aria-label="Download progress">
      <h2>{running ? "Downloading…" : "Download finished"}</h2>

      {run.dir && <p className="dir">{run.dir}</p>}

      {total > 0 && (
        <div className="run-progress">
          <progress
            max={total}
            value={completed}
            aria-label="Overall progress"
          />
          <span className="muted">
            {completed} of {total}
          </span>
        </div>
      )}

      {running && (
        <p className="muted">
          Charts are fetched one at a time, a few seconds apart, the way you
          would in a browser.
        </p>
      )}

      {run.error && <p className="error">Could not start: {run.error}</p>}

      {s && !run.error && (
        <p className="summary" role="status">
          {s.cancelled ? "Cancelled. " : ""}
          {summaryText(s)}.
        </p>
      )}

      {run.paused && !running && (
        <PausedNotice
          kind={run.paused.kind}
          message={run.paused.message}
          signedIn={signedIn}
          loggingIn={loggingIn}
          onLogin={onLogin}
          onContinue={onAgain}
        />
      )}

      {total > 0 && (
        <ol className="run-items">
          {run.items.map((it, i) => (
            <li key={i} className={`run-item status-${it.status}`}>
              <span
                className="status-icon"
                aria-label={STATUS_LABEL[it.status]}
                title={STATUS_LABEL[it.status]}
              >
                {STATUS_ICON[it.status]}
              </span>
              <span className="file">{it.fileName}</span>
              {it.message && it.status !== "skipped" && (
                <span className="item-message">{it.message}</span>
              )}
            </li>
          ))}
        </ol>
      )}

      <div className="run-actions">
        {running ? (
          <button onClick={onCancel} disabled={run.cancelling}>
            {run.cancelling ? "Cancelling…" : "Cancel"}
          </button>
        ) : (
          <>
            {s && !run.paused && s.cancelled && s.notRun > 0 && (
              <button onClick={onAgain} disabled={!signedIn}>
                Continue
              </button>
            )}
            {s && !run.paused && s.failed > 0 && (
              <button
                className="primary"
                onClick={onAgain}
                disabled={!signedIn}
              >
                Retry failed
              </button>
            )}
            {s && s.done + s.skipped > 0 && (
              <button onClick={onOpenFolder}>Open folder</button>
            )}
            <button onClick={onDismiss}>Close</button>
          </>
        )}
      </div>
    </section>
  );
}

function PausedNotice({
  kind,
  message,
  signedIn,
  loggingIn,
  onLogin,
  onContinue,
}: {
  kind: string;
  message: string;
  signedIn: boolean;
  loggingIn: boolean;
  onLogin: () => void;
  onContinue: () => void;
}) {
  if (kind === "sessionExpired") {
    return (
      <div className="paused" role="alert">
        <p>
          Your SongSelect session ended, so the download stopped. Files already
          saved are kept.{" "}
          {signedIn
            ? "You're signed in again; continue to fetch the rest."
            : "Log in, then continue."}
        </p>
        {signedIn ? (
          <button className="primary" onClick={onContinue}>
            Continue
          </button>
        ) : (
          <button className="primary" onClick={onLogin} disabled={loggingIn}>
            {loggingIn ? "Finish signing in…" : "Log in"}
          </button>
        )}
      </div>
    );
  }
  return (
    <div className="paused" role="alert">
      <p>
        The download stopped: {message}. Wait a few minutes (or check SongSelect
        in your browser) before continuing.
      </p>
      <button onClick={onContinue} disabled={!signedIn}>
        Continue
      </button>
    </div>
  );
}
