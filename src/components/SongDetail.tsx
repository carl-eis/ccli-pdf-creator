import { useState } from "react";
import {
  api,
  errorMessage,
  FONT_SIZES,
  NASHVILLE,
  nearestFontSize,
  type ChartOptions,
  type ListenService,
  type PlannedFile,
} from "../api";
import { ago, defaultsSummary } from "../labels";
import { ccliNumber, toggleKey, type Row, type RowOptions } from "../setlist";
import { Segmented } from "./Controls";
import { WarningIcon } from "./Icons";
import { Lyrics } from "./Lyrics";

const COLUMNS = [
  { label: "1", value: 1 },
  { label: "2", value: 2 },
] as const;

interface Props {
  row: Row;
  num: string;
  defaults: ChartOptions;
  /** This row's entries from the file preview, or null if there's none. */
  files: PlannedFile[] | null;
  /** Why there's no preview (no folder chosen, …). */
  filesProblem: string | null;
  onKeys: (keys: string[]) => void;
  onOptions: (options: RowOptions | null) => void;
  onRematch: () => void;
  onRemove: () => void;
  /** Lets the app notice an expired session from "Show chords". */
  onError?: (e: unknown) => void;
  /** Fetch the song's facts from SongSelect again (shown for cached songs). */
  onRefresh?: () => void;
}

/** A resolved song: its keys, its chart settings and the files it makes. */
export function SongDetail({
  row,
  num,
  defaults,
  files,
  filesProblem,
  onKeys,
  onOptions,
  onRematch,
  onRemove,
  onError,
  onRefresh,
}: Props) {
  const song = row.song!;
  const custom = row.options;
  // Nashville sorts after every key.
  const order = [...song.keyOptions, NASHVILLE];
  const nashville = row.keys.includes(NASHVILLE);
  const ready = files?.filter((f) => !f.pending) ?? [];

  return (
    <div className="detail-scroll" aria-label={`Song ${num}`}>
      <div className="kicker">Song {num}</div>
      <div className="title-row">
        <h2 className="big">{song.title}</h2>
        <ListenLinks title={song.title} author={song.authors[0] ?? null} />
      </div>
      {song.authors.length > 0 && (
        <div className="muted">{song.authors.join(", ")}</div>
      )}
      <div className="muted" style={{ fontSize: 13, marginTop: 2 }}>
        CCLI #{song.songNumber} · Original key {song.defaultKey}
      </div>
      {song.cachedAt !== null && (
        <div className="cached-note" role="status">
          <span className="tag">Cached</span>
          <span className="muted">
            Song details from this computer, saved {ago(song.cachedAt)}.
          </span>
          {onRefresh && (
            <button
              className="btn btn-ghost"
              disabled={row.busy}
              onClick={onRefresh}
            >
              {row.busy ? "Refreshing…" : "Refresh from SongSelect"}
            </button>
          )}
        </div>
      )}
      {row.error && <p className="ink">{row.error}</p>}

      {song.chordsProblem && (
        <div className="notice" role="note">
          <WarningIcon size={20} />
          <div className="notice-title">This chart won't download</div>
          <div className="notice-body">
            SongSelect says: {song.chordsProblem.message}.
          </div>
        </div>
      )}

      <section className="detail-section">
        <div className="section-head">
          <h3>Keys</h3>
          <span className="muted">
            Pick one or more. Underline marks the original key.
          </span>
        </div>
        <div className="keys" role="group" aria-label="Keys">
          {song.keyOptions.map((k) => {
            const on = row.keys.includes(k);
            const isDefault = k === song.defaultKey;
            return (
              <button
                key={k}
                className={`key-chip${on ? " on" : ""}`}
                aria-pressed={on}
                title={isDefault ? `${k} (original key)` : k}
                onClick={() => onKeys(toggleKey(row.keys, k, order))}
              >
                {k}
                {isDefault && <span className="default-mark" />}
              </button>
            );
          })}
        </div>
        <div className="keys keys-extra">
          <button
            className={`key-chip key-chip-wide${nashville ? " on" : ""}`}
            aria-pressed={nashville}
            title="Nashville numbers: the same chart in any key"
            onClick={() => onKeys(toggleKey(row.keys, NASHVILLE, order))}
          >
            Nashville Chart
          </button>
        </div>
      </section>

      <Lyrics
        key={song.songNumber}
        sections={song.lyrics}
        songNumber={song.songNumber}
        slug={song.slug}
        chordKey={song.defaultKey}
        cached={song.cachedAt !== null}
        onError={onError}
      />

      <section className="detail-section">
        <h3 style={{ marginBottom: 12 }}>Chart for this song</h3>
        <Segmented
          name={`${row.id}-mode`}
          label="Chart settings for this song"
          options={[
            { label: "Use defaults", value: "defaults" },
            { label: "Custom", value: "custom" },
          ]}
          value={custom ? "custom" : "defaults"}
          onChange={(v) =>
            onOptions(
              v === "custom"
                ? {
                    columns: defaults.columns,
                    fontSize: nearestFontSize(defaults.fontSize),
                  }
                : null,
            )
          }
        />
        {custom ? (
          <div className="options-row">
            <div className="field">
              <span className="label">Columns</span>
              <Segmented
                name={`${row.id}-cols`}
                label="Columns"
                options={COLUMNS}
                value={custom.columns}
                onChange={(columns) => onOptions({ ...custom, columns })}
              />
            </div>
            <div className="field">
              <span className="label">Font size</span>
              <Segmented
                name={`${row.id}-size`}
                label="Font size"
                options={FONT_SIZES}
                value={nearestFontSize(custom.fontSize)}
                onChange={(fontSize) => onOptions({ ...custom, fontSize })}
              />
            </div>
          </div>
        ) : (
          <p className="muted" style={{ fontSize: 13, marginTop: 10 }}>
            {defaultsSummary(defaults)}
          </p>
        )}
      </section>

      <section className="detail-section">
        <h3 style={{ marginBottom: 8 }}>Files</h3>
        {row.keys.length === 0 ? (
          <p className="ink" style={{ fontSize: 13 }}>
            Pick at least one key.
          </p>
        ) : ready.length > 0 ? (
          <ul className="file-list">
            {ready.map((f) => (
              <li key={f.index} className={f.exists ? "exists" : ""}>
                {f.fileName}
                {f.exists && " (already there, will skip)"}
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted" style={{ fontSize: 13 }}>
            {filesProblem ?? "Working out file names…"}
          </p>
        )}
      </section>

      <div className="detail-actions">
        <button className="btn btn-secondary" onClick={onRemove}>
          Remove from setlist
        </button>
        {ccliNumber(row.input) === null && (
          <button className="btn btn-ghost" onClick={onRematch}>
            Pick a different match
          </button>
        )}
      </div>
    </div>
  );
}

interface ProblemProps {
  row: Row;
  num: string;
  onRetry: () => void;
  onRemove: () => void;
}

/** A row that is being looked up, wasn't found, or whose lookup failed. */
export function RowProblem({ row, num, onRetry, onRemove }: ProblemProps) {
  if (row.busy) {
    return (
      <div className="detail-scroll" aria-label={`Song ${num}`}>
        <div className="kicker">Song {num}</div>
        <h2 className="big">
          Looking up{" "}
          {ccliNumber(row.input) ? `CCLI #${row.input}` : `“${row.input}”`}…
        </h2>
        <p className="lead">Asking SongSelect. This takes a few seconds.</p>
      </div>
    );
  }
  if (row.notFound) {
    return (
      <div className="detail-scroll" aria-label={`Song ${num}`}>
        <div className="kicker">Song {num}</div>
        <h2 className="big">CCLI #{row.input} wasn't found</h2>
        <p className="lead">
          Check the number on the song's SongSelect page, or remove the row and
          search by name.
        </p>
        <div className="detail-actions">
          <button className="btn btn-secondary" onClick={onRemove}>
            Remove from setlist
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="detail-scroll" aria-label={`Song ${num}`}>
      <div className="kicker">Song {num}</div>
      <h2 className="big">Couldn't look up “{row.input}”</h2>
      <p className="lead">{row.error}</p>
      <div className="detail-actions">
        <button className="btn btn-primary" onClick={onRetry}>
          Try again
        </button>
        <button className="btn btn-secondary" onClick={onRemove}>
          Remove from setlist
        </button>
      </div>
    </div>
  );
}

const SERVICES: { service: ListenService; label: string }[] = [
  { service: "spotify", label: "Spotify" },
  { service: "youtube", label: "YouTube" },
];

/** Buttons that search Spotify or YouTube for the song (title and first
 *  writer) in the browser. No SongSelect requests. */
function ListenLinks({
  title,
  author,
}: {
  title: string;
  author: string | null;
}) {
  const [busy, setBusy] = useState<ListenService | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const open = (service: ListenService) => {
    setBusy(service);
    setProblem(null);
    api
      .openSongLink(title, author, service)
      .catch((e: unknown) => setProblem(errorMessage(e)))
      .finally(() => setBusy(null));
  };

  return (
    <div className="listen-links" role="group" aria-label="Listen">
      {problem && (
        <span className="muted" role="alert">
          {problem}
        </span>
      )}
      {SERVICES.map(({ service, label }) => (
        <button
          key={service}
          className="btn btn-secondary"
          disabled={busy !== null}
          title={`Search ${label} for this song`}
          onClick={() => open(service)}
        >
          {busy === service ? "Opening…" : label}
        </button>
      ))}
    </div>
  );
}
