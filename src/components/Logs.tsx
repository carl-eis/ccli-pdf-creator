import { useCallback, useEffect, useState } from "react";
import { api, errorMessage, type LogEntry } from "../api";

/** How often the open Logs view checks for new lines. */
const POLL_MS = 2000;

function time(at: number): string {
  const d = new Date(at);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** "Logs": what the app has done, newest first. Each SongSelect request
 *  shows its method, path, status and timing, never query strings or
 *  anything from the response. */
export function Logs() {
  const [entries, setEntries] = useState<LogEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => {
    api
      .getLogs(500)
      .then((l) => {
        setEntries(l);
        setError(null);
      })
      .catch((e: unknown) => setError(errorMessage(e)));
  }, []);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, POLL_MS);
    return () => clearInterval(t);
  }, [refresh]);

  function clear() {
    api
      .clearLogs()
      .then(refresh)
      .catch((e: unknown) => setError(errorMessage(e)));
  }

  return (
    <div className="detail page">
      <div className="detail-scroll">
        <div className="kicker">Logs</div>
        <div className="section-head">
          <h2 className="big">Activity</h2>
          <div className="section-head-end">
            <button className="btn btn-ghost" onClick={refresh}>
              Refresh
            </button>
            <button
              className="btn btn-secondary"
              disabled={!entries?.length}
              onClick={clear}
            >
              Clear
            </button>
          </div>
        </div>
        <p className="lead">
          Every request to SongSelect, cache use, saves and downloads. The last
          2,000 lines are kept on this computer.
        </p>
        {error && (
          <p className="ink" role="alert">
            {error}
          </p>
        )}
        {entries === null ? (
          <p className="muted">Loading…</p>
        ) : entries.length === 0 ? (
          <p className="muted">Nothing logged yet.</p>
        ) : (
          <table className="log-table" aria-label="Activity log">
            <thead>
              <tr>
                <th>Time</th>
                <th>Level</th>
                <th>Source</th>
                <th>Message</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => (
                <tr key={e.id} className={`log-${e.level}`}>
                  <td className="tabular">{time(e.at)}</td>
                  <td>{e.level}</td>
                  <td>{e.source}</td>
                  <td>{e.message}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
