import { useCallback, useEffect, useReducer, useRef, useState } from "react";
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
import { DownloadIcon, FolderIcon } from "./components/Icons";
import { Logs } from "./components/Logs";
import { RunPanel } from "./components/RunPanel";
import { SavedLists } from "./components/SavedLists";
import { SessionBar, type View } from "./components/SessionBar";
import { SETTINGS, SetlistPane } from "./components/SetlistPane";
import { SettingsPane } from "./components/SettingsPane";
import { SignInGate } from "./components/SignInGate";
import { RowProblem, SongDetail } from "./components/SongDetail";
import { SongPicker } from "./components/SongPicker";
import { chordChartCache } from "./chordChart";
import { searchCache } from "./searchCache";
import { setlistTitle } from "./labels";
import { rowRunLabel, type RunState } from "./run";
import {
  ccliNumber,
  fromLoaded,
  newRow,
  rowNumber,
  rowStatus,
  rowsReducer,
  sanitizeRowOptions,
  setlistBlocker,
  toDto,
  toSaved,
  type Row,
} from "./setlist";
import { loadSettings, saveSetting } from "./settings";
import { useDownload } from "./useDownload";
import { useSession } from "./useSession";
import { useTheme } from "./useTheme";

function App() {
  const session = useSession();
  const [rows, dispatch] = useReducer(rowsReducer, []);
  const [selected, setSelected] = useState<string>(SETTINGS);
  const [defaults, setDefaults] = useState<ChartOptions>(DEFAULT_CHART_OPTIONS);
  const [folder, setFolder] = useState("");
  const [date, setDate] = useState("");
  const [setlistName, setSetlistName] = useState("");
  const [includeCcliNumber, setIncludeCcliNumber] = useState(true);
  const [fetchedPreview, setPreview] = useState<PlanPreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  // Bumped after a run so the preview re-checks which files now exist.
  const [previewTick, setPreviewTick] = useState(0);
  const { theme, toggle: toggleTheme, restore: restoreTheme } = useTheme();
  const [view, setView] = useState<View>("setlist");
  // The saved list that is open, and what it looked like when last saved.
  const [saved, setSaved] = useState<{
    id: number | null;
    snapshot: string | null;
  }>({ id: null, snapshot: null });

  useEffect(() => {
    void loadSettings().then((s) => {
      setFolder(s.outputFolder);
      setDefaults(s.chartDefaults);
      setIncludeCcliNumber(s.includeCcliNumber);
      restoreTheme(s.theme);
    });
    void api
      .defaultServiceDate()
      .then(setDate)
      .catch(() => {});
  }, [restoreTheme]);

  const { markExpired } = session;
  const handleError = useCallback(
    (e: unknown) => {
      if (isApiError(e) && e.kind === "sessionExpired") markExpired();
    },
    [markExpired],
  );

  const onRunFinished = useCallback(
    (run: RunState) => {
      if (run.paused?.kind === "sessionExpired") markExpired();
      setPreviewTick((t) => t + 1);
    },
    [markExpired],
  );
  const download = useDownload(onRunFinished);
  const signedIn = session.state.status === "signedIn";

  // "Sign in and continue": pick the paused run back up once signed in.
  const continueAfterSignIn = useRef(false);
  const { again } = download;
  useEffect(() => {
    if (signedIn && continueAfterSignIn.current) {
      continueAfterSignIn.current = false;
      again();
    }
  }, [signedIn, again]);

  async function resolveNumber(row: Row, number: string) {
    dispatch({ type: "busy", id: row.id });
    try {
      const song = await api.resolveSongNumber(number);
      dispatch({ type: "resolved", id: row.id, song });
    } catch (e) {
      handleError(e);
      const notFound = isApiError(e) && e.kind === "notFound";
      dispatch({
        type: "failed",
        id: row.id,
        error: notFound
          ? `No song with CCLI number ${number} was found.`
          : errorMessage(e),
        notFound,
      });
    }
  }

  function addSong(text: string) {
    const row = newRow(text);
    dispatch({ type: "add", row });
    setSelected(row.id);
    const number = ccliNumber(text);
    if (number) void resolveNumber(row, number);
  }

  async function pick(rowId: string, item: SearchItem) {
    dispatch({ type: "busy", id: rowId });
    try {
      const song = await api.getSong(item.songNumber, item.slug);
      dispatch({ type: "resolved", id: rowId, song });
    } catch (e) {
      handleError(e);
      dispatch({ type: "failed", id: rowId, error: errorMessage(e) });
    }
  }

  async function refreshSong(row: Row) {
    if (!row.song) return;
    dispatch({ type: "busy", id: row.id });
    try {
      const song = await api.getSong(row.song.songNumber, row.song.slug);
      dispatch({ type: "refreshed", id: row.id, song });
    } catch (e) {
      handleError(e);
      dispatch({ type: "failed", id: row.id, error: errorMessage(e) });
    }
  }

  // ---- Saving and opening set lists.
  const snapshot = JSON.stringify({
    name: setlistName.trim(),
    date,
    items: toSaved(rows),
  });
  const dirty = snapshot !== saved.snapshot;
  const listTitle = setlistTitle(setlistName, date);

  async function saveList(asNew = false) {
    const summary = await api.saveSetlist({
      id: asNew ? null : saved.id,
      name: setlistName.trim(),
      serviceDate: date,
      items: toSaved(rows),
    });
    setSaved({ id: summary.id, snapshot });
  }

  function saveFromPane() {
    saveList().catch((e: unknown) => window.alert(errorMessage(e)));
  }

  async function openList(id: number) {
    const list = await api.loadSetlist(id);
    const { rows: loaded, lookups } = fromLoaded(list.items);
    dispatch({ type: "replace", rows: loaded });
    setSetlistName(list.name);
    setDate(list.serviceDate);
    setSelected(SETTINGS);
    setSaved({
      id: list.id,
      snapshot: JSON.stringify({
        name: list.name.trim(),
        date: list.serviceDate,
        items: list.items.map((it) => ({
          input: it.input,
          songNumber: it.songNumber,
          slug: it.slug,
          title: it.title,
          keys: it.songNumber ? it.keys : [],
          options: sanitizeRowOptions(it.options),
        })),
      }),
    });
    setView("setlist");
    // Songs that weren't cached: look them up again, one at a time.
    for (const l of lookups) {
      try {
        const song = await api.getSong(l.songNumber, l.slug);
        dispatch({ type: "resolved", id: l.id, song, keys: l.keys });
      } catch (e) {
        handleError(e);
        dispatch({ type: "failed", id: l.id, error: errorMessage(e) });
      }
    }
  }

  function newList() {
    dispatch({ type: "replace", rows: [] });
    setSetlistName("");
    setSelected(SETTINGS);
    setSaved({ id: null, snapshot: null });
    setView("setlist");
    void api
      .defaultServiceDate()
      .then(setDate)
      .catch(() => {});
  }

  function retry(row: Row) {
    const number = ccliNumber(row.input);
    if (number) void resolveNumber(row, number);
    else dispatch({ type: "unresolve", id: row.id });
  }

  function remove(id: string) {
    const i = rows.findIndex((r) => r.id === id);
    const next = rows[i + 1] ?? rows[i - 1];
    dispatch({ type: "remove", id });
    setSelected(next ? next.id : SETTINGS);
  }

  function changeDefaults(o: ChartOptions) {
    setDefaults(o);
    void saveSetting("chartDefaults", o);
  }

  function changeIncludeCcliNumber(on: boolean) {
    setIncludeCcliNumber(on);
    void saveSetting("includeCcliNumber", on);
  }

  function changeFolder(f: string) {
    setFolder(f);
    void saveSetting("outputFolder", f);
  }

  // File names for the setlist as it stands, placeholders included. Chart
  // options don't affect names, so they're left out of the request.
  useEffect(() => {
    if (!folder || !date) return;
    let stale = false;
    const t = setTimeout(() => {
      api
        .previewPlan(
          rows.map((r) => toDto(r, DEFAULT_CHART_OPTIONS)),
          {
            baseDir: folder,
            date,
            setlistName: setlistName.trim() || null,
            includeCcliNumber,
          },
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
  }, [rows, folder, date, setlistName, includeCcliNumber, previewTick]);

  const preview = folder && date ? fetchedPreview : null;
  const previewProblem = !folder
    ? "Choose an output folder to see the file names."
    : folder && date
      ? previewError
      : null;

  // ---- What the download button says.
  const readyFiles = preview?.files.filter((f) => !f.pending) ?? [];
  const blocker = !signedIn
    ? "Sign in to SongSelect to download."
    : (setlistBlocker(rows) ??
      (!folder
        ? "Choose an output folder in Output & chart defaults."
        : !date
          ? "Pick a service date in Output & chart defaults."
          : (previewError ?? (preview ? null : "Working out file names…"))));
  const blocked = (() => {
    const n = rows.filter((r) => r.song?.chordsProblem).length;
    return n
      ? `${n} ${n === 1 ? "chart" : "charts"} won't download (your SongSelect plan or the song's rights).`
      : null;
  })();
  const allThere = readyFiles.length > 0 && readyFiles.every((f) => f.exists);
  const note =
    blocker ??
    blocked ??
    (allThere ? "Every file is already there; nothing will be requested." : "");

  function downloadAll() {
    void download.start({
      rows: rows.map((r) => toDto(r, defaults)),
      output: {
        baseDir: folder,
        date,
        setlistName: setlistName.trim() || null,
        includeCcliNumber,
      },
      defaults,
    });
  }

  // ---- Screens.
  const runShowing = download.visible;
  if (!signedIn && !runShowing) {
    if (session.state.status === "checking" && rows.length === 0) {
      return (
        <div className="app">
          <div className="loading-screen muted">
            Checking SongSelect sign-in…
          </div>
        </div>
      );
    }
    if (session.state.status !== "checking") {
      return (
        <div className="app">
          <SignInGate
            state={session.state}
            loggingIn={session.loggingIn}
            onLogin={() => void session.login()}
            onRetry={() => void session.check()}
            theme={theme}
            onToggleTheme={toggleTheme}
          />
        </div>
      );
    }
  }

  const selIndex = rows.findIndex((r) => r.id === selected);
  const sel = selIndex >= 0 ? rows[selIndex] : null;
  const selNum = rowNumber(selIndex, rows.length);

  let detail: React.ReactNode;
  if (runShowing) {
    detail = (
      <RunPanel
        run={download.run}
        signedIn={signedIn}
        loggingIn={session.loggingIn}
        onSignInContinue={() => {
          continueAfterSignIn.current = true;
          void session.login();
        }}
        onAgain={download.again}
        onStopHere={download.stopHere}
        onCancel={download.cancel}
        onOpenFolder={() => {
          api.openOutputFolder().catch((e: unknown) => {
            window.alert(errorMessage(e));
          });
        }}
        onBack={() => {
          download.dismiss();
          setPreviewTick((t) => t + 1);
        }}
      />
    );
  } else if (sel) {
    const status = rowStatus(sel);
    const inner =
      status === "resolved" ? (
        <SongDetail
          row={sel}
          num={selNum}
          defaults={defaults}
          files={
            preview ? preview.files.filter((f) => f.row === selIndex) : null
          }
          filesProblem={previewProblem}
          onKeys={(keys) => dispatch({ type: "keys", id: sel.id, keys })}
          onOptions={(options) =>
            dispatch({ type: "options", id: sel.id, options })
          }
          onRematch={() => dispatch({ type: "unresolve", id: sel.id })}
          onRemove={() => remove(sel.id)}
          onError={handleError}
          onRefresh={() => void refreshSong(sel)}
        />
      ) : status === "needsMatch" ? (
        <SongPicker
          key={sel.id}
          row={sel}
          num={selNum}
          onPick={(item) => void pick(sel.id, item)}
          onMatches={(count) =>
            dispatch({ type: "matches", id: sel.id, count })
          }
          onError={handleError}
          onRemove={() => remove(sel.id)}
        />
      ) : (
        <RowProblem
          row={sel}
          num={selNum}
          onRetry={() => retry(sel)}
          onRemove={() => remove(sel.id)}
        />
      );
    detail = <div className="detail">{inner}</div>;
  } else {
    detail = (
      <div className="detail">
        <SettingsPane
          defaults={defaults}
          onDefaults={changeDefaults}
          folder={folder}
          date={date}
          setlistName={setlistName}
          onFolder={changeFolder}
          onDate={setDate}
          onSetlistName={setSetlistName}
          includeCcliNumber={includeCcliNumber}
          onIncludeCcliNumber={changeIncludeCcliNumber}
          preview={preview}
          previewProblem={previewProblem}
        />
      </div>
    );
  }

  return (
    <div className="app">
      <SessionBar
        state={session.state}
        loggingIn={session.loggingIn}
        onLogin={() => void session.login()}
        onLogout={() => {
          searchCache.clear();
          chordChartCache.clear();
          void session.logout();
        }}
        theme={theme}
        onToggleTheme={toggleTheme}
        logoutDisabled={download.running}
        view={view}
        onView={setView}
      />
      {view === "saved" ? (
        <div className="workspace">
          <SavedLists
            currentId={saved.id}
            dirty={dirty}
            hasRows={rows.length > 0}
            locked={download.running}
            onLoad={openList}
            onSaveAsNew={() => saveList(true)}
            onNew={newList}
            onDeleted={(id) => {
              if (id === saved.id) setSaved({ id: null, snapshot: null });
            }}
          />
        </div>
      ) : view === "logs" ? (
        <div className="workspace">
          <Logs />
        </div>
      ) : (
        <>
          <div className="workspace">
            <SetlistPane
              rows={rows}
              selected={selected}
              onSelect={setSelected}
              onMove={(fromId, toId) =>
                dispatch({ type: "move", fromId, toId })
              }
              onAdd={addSong}
              save={{
                disabled: rows.length === 0 || download.running,
                saved: !dirty && saved.id !== null,
                existing: saved.id !== null,
                title: listTitle,
              }}
              onSave={saveFromPane}
              onNew={newList}
              newNeedsConfirm={dirty && rows.length > 0}
              locked={runShowing}
              runLabel={(i) =>
                runShowing ? rowRunLabel(download.run, i) : null
              }
            />
            {detail}
          </div>
          {!runShowing && (
            <div className="action-bar">
              <FolderIcon style={{ flex: "none" }} />
              <div className="where">
                <span title={preview?.dir ?? folder}>
                  {preview?.dir ?? (folder || "No folder chosen")}
                </span>
                {note && (
                  <span className={`why${blocker || blocked ? "" : " ok"}`}>
                    {note}
                  </span>
                )}
              </div>
              <div className="spacer" />
              <button
                className="btn btn-primary btn-large"
                disabled={blocker !== null}
                onClick={downloadAll}
              >
                <DownloadIcon />
                Download all ({readyFiles.length}{" "}
                {readyFiles.length === 1 ? "file" : "files"})
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export default App;
