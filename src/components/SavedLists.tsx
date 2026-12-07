import { useCallback, useEffect, useState } from "react";
import { api, errorMessage, type SetlistSummary } from "../api";
import { ago, setlistTitle } from "../labels";

interface Props {
  /** The saved list that is open now, if any. */
  currentId: number | null;
  /** The open set list has changes that aren't saved. */
  dirty: boolean;
  /** Something is in the current set list. */
  hasRows: boolean;
  /** A download is running: the set list can't be swapped out. */
  locked: boolean;
  onLoad: (id: number) => Promise<void>;
  onSaveAsNew: () => Promise<void>;
  onNew: () => void;
  /** The open list was deleted. */
  onDeleted: (id: number) => void;
}

type Confirm = { id: number | "new"; action: "load" | "delete" | "new" };

/** "Saved Lists": every saved set list, to open or delete. */
export function SavedLists({
  currentId,
  dirty,
  hasRows,
  locked,
  onLoad,
  onSaveAsNew,
  onNew,
  onDeleted,
}: Props) {
  const [lists, setLists] = useState<SetlistSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);

  const refresh = useCallback(() => {
    api
      .listSetlists()
      .then((l) => {
        setLists(l);
        setError(null);
      })
      .catch((e: unknown) => setError(errorMessage(e)));
  }, []);
  useEffect(refresh, [refresh]);

  async function run(f: () => Promise<void>) {
    setConfirm(null);
    try {
      await f();
    } catch (e) {
      setError(errorMessage(e));
    }
    refresh();
  }

  function load(id: number) {
    if (dirty && hasRows && confirm?.id !== id) {
      setConfirm({ id, action: "load" });
      return;
    }
    void run(() => onLoad(id));
  }

  function startNew() {
    if (dirty && hasRows && confirm?.action !== "new") {
      setConfirm({ id: "new", action: "new" });
      return;
    }
    setConfirm(null);
    onNew();
  }

  function remove(id: number) {
    if (confirm?.id !== id || confirm.action !== "delete") {
      setConfirm({ id, action: "delete" });
      return;
    }
    void run(async () => {
      await api.deleteSetlist(id);
      onDeleted(id);
    });
  }

  return (
    <div className="detail page">
      <div className="detail-scroll">
        <div className="kicker">Saved Lists</div>
        <h2 className="big">Saved set lists</h2>
        <p className="lead">
          Open a past set list to use it again. Its songs come from this
          computer, so opening one asks SongSelect for nothing.
        </p>

        <div className="detail-actions page-actions">
          <button
            className="btn btn-secondary"
            disabled={locked || !hasRows}
            onClick={() => void run(onSaveAsNew)}
          >
            Save current as a new list
          </button>
          <button
            className="btn btn-ghost"
            disabled={locked}
            onClick={startNew}
          >
            {confirm?.action === "new"
              ? "Discard changes and start a new list"
              : "Start a new list"}
          </button>
        </div>
        {confirm?.action === "new" && (
          <p className="ink confirm-note">
            The current set list has changes that aren't saved.
          </p>
        )}

        {error && (
          <p className="ink" role="alert">
            {error}
          </p>
        )}

        {lists === null ? (
          <p className="muted">Loading…</p>
        ) : lists.length === 0 ? (
          <p className="muted">
            Nothing saved yet. Use “Save list” above the setlist to keep the
            current set list.
          </p>
        ) : (
          <ul className="saved-lists" aria-label="Saved set lists">
            {lists.map((l) => {
              const title = setlistTitle(l.name, l.serviceDate);
              const open = l.id === currentId;
              const asking = confirm?.id === l.id ? confirm.action : null;
              return (
                <li
                  key={l.id}
                  className={`saved-list${open ? " open" : ""}`}
                  aria-label={title}
                >
                  <div className="saved-list-main">
                    <div className="saved-list-title">
                      {title}
                      {open && <span className="tag">Open now</span>}
                    </div>
                    <div className="muted saved-list-meta">
                      {l.serviceDate} · {l.titles.length}{" "}
                      {l.titles.length === 1 ? "song" : "songs"} · saved{" "}
                      {ago(l.updatedAt)}
                    </div>
                    {l.titles.length > 0 && (
                      <div className="saved-list-songs">
                        {l.titles.join(" · ")}
                      </div>
                    )}
                    {asking === "load" && (
                      <p className="ink confirm-note">
                        The current set list has changes that aren't saved. Open
                        this one anyway?
                      </p>
                    )}
                  </div>
                  <div className="saved-list-actions">
                    <button
                      className="btn btn-primary"
                      disabled={locked}
                      onClick={() => load(l.id)}
                    >
                      {asking === "load" ? "Discard and open" : "Open"}
                    </button>
                    <button
                      className="btn btn-ghost"
                      onClick={() => remove(l.id)}
                    >
                      {asking === "delete" ? "Really delete?" : "Delete"}
                    </button>
                    {asking && (
                      <button
                        className="btn btn-ghost"
                        onClick={() => setConfirm(null)}
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
