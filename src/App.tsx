import { useCallback, useEffect, useReducer, useState } from "react";
import "./App.css";
import {
  api,
  DEFAULT_CHART_OPTIONS,
  errorMessage,
  isApiError,
  type ChartOptions,
  type PlanPreview,
  type SearchItem,
} from "./api";
import { ChartOptionsForm } from "./components/ChartOptionsForm";
import { OutputPanel } from "./components/OutputPanel";
import { SessionBar } from "./components/SessionBar";
import { SetlistEditor } from "./components/SetlistEditor";
import { SongPicker } from "./components/SongPicker";
import {
  ccliNumber,
  newRow,
  previewBlocker,
  rowsReducer,
  toDto,
  type Row,
} from "./setlist";
import { loadSettings, saveSetting } from "./settings";
import { useSession } from "./useSession";

function App() {
  const session = useSession();
  const [rows, dispatch] = useReducer(rowsReducer, undefined, () => [newRow()]);
  const [picker, setPicker] = useState<{ rowId: string; query: string } | null>(
    null,
  );
  const [defaults, setDefaults] = useState<ChartOptions>(DEFAULT_CHART_OPTIONS);
  const [folder, setFolder] = useState("");
  const [date, setDate] = useState("");
  const [setlistName, setSetlistName] = useState("");
  const [preview, setPreview] = useState<PlanPreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  useEffect(() => {
    void loadSettings().then((s) => {
      setFolder(s.outputFolder);
      setDefaults(s.chartDefaults);
    });
    void api
      .defaultServiceDate()
      .then(setDate)
      .catch(() => {});
  }, []);

  const { markExpired } = session;
  const handleError = useCallback(
    (e: unknown) => {
      if (isApiError(e) && e.kind === "sessionExpired") markExpired();
    },
    [markExpired],
  );

  async function resolve(row: Row) {
    const number = ccliNumber(row.input);
    if (!number) {
      setPicker({ rowId: row.id, query: row.input.trim() });
      return;
    }
    dispatch({ type: "busy", id: row.id });
    try {
      const song = await api.resolveSongNumber(number);
      dispatch({ type: "resolved", id: row.id, song });
    } catch (e) {
      handleError(e);
      const msg =
        isApiError(e) && e.kind === "notFound"
          ? `No song with CCLI number ${number} was found.`
          : errorMessage(e);
      dispatch({ type: "failed", id: row.id, error: msg });
    }
  }

  async function pick(rowId: string, item: SearchItem) {
    setPicker(null);
    dispatch({ type: "busy", id: rowId });
    try {
      const song = await api.getSong(item.songNumber, item.slug);
      dispatch({ type: "resolved", id: rowId, song });
    } catch (e) {
      handleError(e);
      dispatch({ type: "failed", id: rowId, error: errorMessage(e) });
    }
  }

  function changeDefaults(o: ChartOptions) {
    setDefaults(o);
    void saveSetting("chartDefaults", o);
  }

  function changeFolder(f: string) {
    setFolder(f);
    void saveSetting("outputFolder", f);
  }

  const blocker = previewBlocker(rows, folder);
  useEffect(() => {
    if (blocker) return;
    let stale = false;
    const t = setTimeout(() => {
      api
        .previewPlan(
          rows.map(toDto),
          { baseDir: folder, date, setlistName: setlistName.trim() || null },
          defaults,
        )
        .then((p) => {
          if (!stale) {
            setPreview(p);
            setPreviewError(null);
          }
        })
        .catch((e: unknown) => {
          if (!stale) {
            setPreview(null);
            setPreviewError(errorMessage(e));
          }
        });
    }, 200);
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [blocker, rows, folder, date, setlistName, defaults]);

  const signedIn = session.state.status === "signedIn";
  const busy = rows.some((r) => r.busy);

  return (
    <main className="container">
      <header className="app-header">
        <h1>CCLI Downloader</h1>
      </header>
      <SessionBar
        state={session.state}
        loggingIn={session.loggingIn}
        onLogin={() => void session.login()}
        onLogout={() => void session.logout()}
        onRetry={() => void session.check()}
      />

      {!signedIn && session.state.status !== "checking" && (
        <p className="muted">
          Log in to SongSelect to look up songs. You can still lay out the
          setlist.
        </p>
      )}

      <SetlistEditor
        rows={rows}
        dispatch={dispatch}
        defaults={defaults}
        onResolve={(r) => void resolve(r)}
        disabled={false}
      />

      <section className="defaults" aria-label="Chart options">
        <h2>Chart options</h2>
        <p className="muted">
          Used for every song unless a song has its own options (⚙).
        </p>
        <ChartOptionsForm
          idPrefix="defaults"
          value={defaults}
          onChange={changeDefaults}
        />
      </section>

      <OutputPanel
        folder={folder}
        date={date}
        setlistName={setlistName}
        onFolder={changeFolder}
        onDate={setDate}
        onSetlistName={setSetlistName}
        preview={blocker ? null : preview}
        previewProblem={blocker ?? previewError}
      />

      {busy && <p className="muted">Talking to SongSelect…</p>}

      {picker && (
        <SongPicker
          key={`${picker.rowId}:${picker.query}`}
          query={picker.query}
          onPick={(item) => void pick(picker.rowId, item)}
          onClose={() => setPicker(null)}
          onError={handleError}
        />
      )}
    </main>
  );
}

export default App;
