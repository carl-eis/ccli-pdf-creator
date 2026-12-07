import { useEffect, useState } from "react";
import { errorMessage, type SearchItem } from "../api";
import { cacheKey as key, searchCache } from "../searchCache";
import { matchLabel, type Row } from "../setlist";
import { SearchIcon } from "./Icons";

interface Props {
  row: Row;
  num: string;
  onPick: (item: SearchItem) => void;
  /** How many songs the search for what the user typed found. */
  onMatches: (count: number) => void;
  onError: (e: unknown) => void;
  onRemove: () => void;
}

/** "Which “holy forever”?": search results for a song-name row. */
export function SongPicker({
  row,
  num,
  onPick,
  onMatches,
  onError,
  onRemove,
}: Props) {
  const [draft, setDraft] = useState(row.input);
  const [query, setQuery] = useState(row.input);
  // Bumped when the cache gains results, so they're read again.
  const [, setVersion] = useState(0);
  const results = searchCache.get(query) ?? null;
  // A search started by a button; the first search shows as "no results yet".
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const loading = busy || (results === null && error === null);

  function load(q: string, page: number) {
    return searchCache.fetch(q, page).then(
      (res) => {
        setVersion((v) => v + 1);
        if (key(q) === key(row.input)) onMatches(res.total);
      },
      (e: unknown) => {
        setError(errorMessage(e));
        onError(e);
      },
    );
  }

  function loadByHand(q: string, page: number) {
    setBusy(true);
    void load(q, page).finally(() => setBusy(false));
  }

  useEffect(() => {
    const cached = searchCache.get(query);
    if (!cached) void load(query, 1);
    else if (key(query) === key(row.input) && row.matches === null)
      onMatches(cached.total);
    // Only when the query changes; `load` reads the latest props.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  const items = results?.items ?? [];
  const more = results !== null && items.length < results.total;

  return (
    <div className="detail-scroll" aria-label={`Song ${num}`}>
      <div className="kicker">
        Song {num} · {matchLabel(row)}
      </div>
      <h2 className="big">Which “{row.input}”?</h2>
      <p className="lead">
        Several songs can share a name. Pick the exact one so the right chart
        downloads.
      </p>
      <form
        className="search-form"
        onSubmit={(e) => {
          e.preventDefault();
          const q = draft.trim();
          if (!q) return;
          setError(null);
          if (q !== query) setQuery(q);
          else if (!loading) loadByHand(q, 1);
        }}
      >
        <input
          className="input"
          aria-label="Search SongSelect"
          placeholder="Search SongSelect"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
        <button
          type="submit"
          className="btn btn-secondary"
          disabled={!draft.trim() || loading}
        >
          <SearchIcon size={14} />
          Search
        </button>
      </form>

      {error && (
        <p className="ink" role="alert" style={{ margin: "8px 0" }}>
          {error}
        </p>
      )}

      <ul className="results" aria-label="Matches" aria-busy={loading}>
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
                <span className="number">#{item.songNumber}</span>
                <span className="authors">{item.authors.join(", ")}</span>
                {!chords && <span className="note">No chord sheet</span>}
              </button>
            </li>
          );
        })}
      </ul>

      <div className="results-foot">
        {loading && <span className="muted">Searching SongSelect…</span>}
        {!loading && results && results.total === 0 && (
          <span className="muted">
            No songs found. Try a different spelling.
          </span>
        )}
        {!loading && results && results.total > 0 && (
          <span className="muted">
            Showing {items.length} of {results.total}
          </span>
        )}
        {more && (
          <button
            className="btn btn-ghost"
            disabled={loading}
            onClick={() => loadByHand(query, results.page + 1)}
          >
            Load more results
          </button>
        )}
      </div>

      <div className="detail-actions">
        <button className="btn btn-secondary" onClick={onRemove}>
          Remove from setlist
        </button>
      </div>
    </div>
  );
}
