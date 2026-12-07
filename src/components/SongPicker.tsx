import { useEffect, useRef, useState } from "react";
import { api, errorMessage, type ApiError, type SearchItem } from "../api";

interface Props {
  query: string;
  onPick: (item: SearchItem) => void;
  onClose: () => void;
  onError: (e: unknown) => void;
}

/** Search results for a song-name row; the user picks the exact match. */
export function SongPicker({ query, onPick, onClose, onError }: Props) {
  const [items, setItems] = useState<SearchItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  async function loadPage(n: number) {
    setLoading(true);
    setError(null);
    try {
      const res = await api.searchSongs(query, n);
      setItems((prev) => (n === 1 ? res.items : [...prev, ...res.items]));
      setTotal(res.numResults);
      setPage(n);
    } catch (e) {
      setError(errorMessage(e));
      onError(e as ApiError);
    } finally {
      setLoading(false);
    }
  }

  const started = useRef(false);
  useEffect(() => {
    const d = dialog.current;
    if (d && !d.open && typeof d.showModal === "function") d.showModal();
    // Guard against StrictMode's double effect: every search is a real
    // SongSelect request.
    if (started.current) return;
    started.current = true;
    void loadPage(1);
    // Only on open: a new query mounts a new picker.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const more = items.length < total;
  return (
    <dialog
      ref={dialog}
      className="picker"
      aria-label={`Choose a song for “${query}”`}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <header>
        <h2>Choose the song for “{query}”</h2>
        <button className="close" onClick={onClose} aria-label="Close">
          ×
        </button>
      </header>
      {error && <p className="error">{error}</p>}
      {!loading && !error && items.length === 0 && (
        <p className="muted">No songs found. Try a different spelling.</p>
      )}
      <ul className="results">
        {items.map((item) => {
          const chords = item.productExists.chords;
          return (
            <li key={item.songNumber}>
              <button
                className="result"
                disabled={!chords}
                onClick={() => onPick(item)}
              >
                <span className="title">{item.title}</span>
                <span className="muted"> #{item.songNumber}</span>
                <span className="authors">{item.authors.join(", ")}</span>
                {!chords && (
                  <span className="badge">No chord sheet available</span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
      <footer>
        {loading && <span className="muted">Searching SongSelect…</span>}
        {!loading && total > 0 && (
          <span className="muted">
            Showing {items.length} of {total}
          </span>
        )}
        {more && (
          <button disabled={loading} onClick={() => void loadPage(page + 1)}>
            Load more
          </button>
        )}
      </footer>
    </dialog>
  );
}
