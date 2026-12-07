import type { ItemStatus } from "../api";
import { completedCount, type RunItem, type RunState } from "../run";
import { FolderIcon, RetryIcon, WarningIcon } from "./Icons";

interface Props {
  run: RunState;
  signedIn: boolean;
  loggingIn: boolean;
  /** Open the SongSelect sign-in; the run continues once signed in. */
  onSignInContinue: () => void;
  /** Run the same setlist again: continue, or retry failures. */
  onAgain: () => void;
  onStopHere: () => void;
  onCancel: () => void;
  onOpenFolder: () => void;
  onBack: () => void;
}

function itemLabel(it: RunItem, run: RunState): string {
  const labels: Record<ItemStatus, string> = {
    queued: "Queued",
    downloading: "Downloading",
    done: "Saved",
    skipped: "Skipped",
    failed: "Failed",
  };
  if (it.status === "queued" && run.phase === "finished") {
    if (run.paused) return "Waiting";
    return run.summary?.cancelled ? "Cancelled" : "Not run";
  }
  return labels[it.status];
}

function itemMessage(it: RunItem): string | null {
  if (it.status === "skipped") return "Already in the folder.";
  return it.message;
}

/** `03.2` from `03.2 - Title (G).pdf`. */
function fileNumber(fileName: string): string {
  return fileName.split(" - ")[0];
}

export function RunPanel({
  run,
  signedIn,
  loggingIn,
  onSignInContinue,
  onAgain,
  onStopHere,
  onCancel,
  onOpenFolder,
  onBack,
}: Props) {
  const n = run.items.length;
  const finished = completedCount(run.items);
  const running = run.phase === "running";
  const paused = !running && run.paused !== null;
  const s = run.summary;

  let kicker: string;
  let title: string;
  if (running) {
    const cur = run.items.findIndex((i) => i.status === "downloading");
    kicker = run.cancelling ? "Cancelling" : "Downloading";
    title =
      n === 0
        ? "Starting…"
        : `File ${Math.min((cur >= 0 ? cur : finished) + 1, n)} of ${n}`;
  } else if (run.error) {
    kicker = "Couldn't start";
    title = "The download didn't start";
  } else if (paused) {
    kicker = "Paused";
    title = `${finished} of ${n} files done`;
  } else {
    const problems = (s?.failed ?? 0) + (s?.notRun ?? 0) > 0;
    kicker = s?.cancelled
      ? "Cancelled"
      : problems
        ? "Finished with problems"
        : "Finished";
    title = `${s?.done ?? 0} of ${n} downloaded`;
  }

  const pct = n ? Math.round((finished / n) * 100) : 0;
  const nextFile = run.items.find((i) => i.status === "queued");
  const summaryView = !running && !paused && !run.error && s;

  return (
    <section className="detail run" aria-label="Download progress">
      <div className="run-head">
        <div className="kicker">{kicker}</div>
        <h2>{title}</h2>
        {!summaryView && !run.error && (
          <div
            className="progress"
            role="progressbar"
            aria-label="Overall progress"
            aria-valuemin={0}
            aria-valuemax={n}
            aria-valuenow={finished}
          >
            <div style={{ width: `${pct}%` }} />
          </div>
        )}
        {summaryView && (
          <div className="counts" role="status">
            <div>
              <span className="n">{s.done}</span>
              <span className="l">Saved</span>
            </div>
            <div>
              <span className="n">{s.skipped}</span>
              <span className="l">Skipped (already there)</span>
            </div>
            <div>
              <span className="n">{s.failed + s.notRun}</span>
              <span className="l">
                {s.notRun ? "Failed or not run" : "Failed"}
              </span>
            </div>
          </div>
        )}
        {run.error ? (
          <p className="ink">{run.error}</p>
        ) : (
          <div className="run-note">
            {running
              ? "One request at a time, a few seconds apart, like browsing SongSelect by hand."
              : run.dir}
          </div>
        )}
      </div>

      {paused && run.paused && (
        <div className="notice" role="alert">
          <WarningIcon size={20} />
          {run.paused.kind === "sessionExpired" ? (
            <>
              <div className="notice-title">SongSelect signed you out</div>
              <div className="notice-body">
                The download has paused instead of retrying. Nothing is lost:
                sign in again and it picks up
                {nextFile ? ` at file ${fileNumber(nextFile.fileName)}` : ""}.
              </div>
              <div className="notice-actions">
                {signedIn ? (
                  <button className="btn btn-primary" onClick={onAgain}>
                    Continue
                  </button>
                ) : (
                  <button
                    className="btn btn-primary"
                    onClick={onSignInContinue}
                  >
                    {loggingIn ? "Finish signing in…" : "Sign in and continue"}
                  </button>
                )}
                <button className="btn btn-secondary" onClick={onStopHere}>
                  Stop here
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="notice-title">SongSelect pushed back</div>
              <div className="notice-body">
                The download paused: {run.paused.message}. Wait a few minutes,
                or check SongSelect in your browser, before continuing.
              </div>
              <div className="notice-actions">
                <button
                  className="btn btn-primary"
                  onClick={onAgain}
                  disabled={!signedIn}
                >
                  Continue
                </button>
                <button className="btn btn-secondary" onClick={onStopHere}>
                  Stop here
                </button>
              </div>
            </>
          )}
        </div>
      )}

      <ol className="run-items">
        {run.items.map((it, i) => {
          const msg = itemMessage(it);
          return (
            <li key={i} className={`run-item status-${it.status}`}>
              <span className="status-word">{itemLabel(it, run)}</span>
              <span className="file">{it.fileName}</span>
              {msg && <span className="msg">{msg}</span>}
            </li>
          );
        })}
      </ol>

      {!paused && (
        <div className="run-foot">
          {running ? (
            <button
              className="btn btn-secondary"
              onClick={onCancel}
              disabled={run.cancelling}
            >
              {run.cancelling ? "Cancelling…" : "Cancel"}
            </button>
          ) : (
            <>
              {s && s.failed > 0 && (
                <button
                  className="btn btn-primary"
                  onClick={onAgain}
                  disabled={!signedIn}
                >
                  <RetryIcon size={14} />
                  Retry failed ({s.failed})
                </button>
              )}
              {s && s.failed === 0 && s.notRun > 0 && (
                <button
                  className="btn btn-primary"
                  onClick={onAgain}
                  disabled={!signedIn}
                >
                  Continue
                </button>
              )}
              {s && s.done + s.skipped > 0 && (
                <button className="btn btn-secondary" onClick={onOpenFolder}>
                  <FolderIcon size={14} />
                  Open folder
                </button>
              )}
              <div className="spacer" />
              <button className="btn btn-ghost" onClick={onBack}>
                Back to setlist
              </button>
            </>
          )}
        </div>
      )}
    </section>
  );
}
