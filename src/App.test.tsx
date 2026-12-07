import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import pkg from "../package.json";
import App from "./App";
import type {
  OutputSpec,
  PlannedFile,
  ProgressEvent,
  SetlistRowDto,
  Summary,
} from "./api";
import { chordChartCache } from "./chordChart";
import { searchCache } from "./searchCache";

const song = {
  title: "No One",
  slug: "no-one",
  songNumber: "7188354",
  authors: ["Chris Tomlin"],
  defaultKey: "D",
  keyOptions: ["Ab", "A", "Bb", "B", "C", "C#", "Db", "D", "Eb", "E"],
  chordsProblem: null,
  cachedAt: null,
  lyrics: [
    { label: "Verse", lines: ["Yahweh", "Holy is Your name"] },
    { label: "Chorus 1", lines: ["There will be no other god before You"] },
    { label: "Bridge", lines: ["Who else can lead us", "", "No one no one"] },
  ],
};

const holy = {
  ...song,
  title: "Holy Forever",
  slug: "holy-forever",
  songNumber: "7203474",
  defaultKey: "C",
};

let calls: { cmd: string; args: unknown }[] = [];
let folder: string | null = null;
let signedIn = true;
let overrides: Record<string, (args: Record<string, unknown>) => unknown> = {};

/** Mirrors the Rust preview closely enough for the UI. */
function preview(rows: SetlistRowDto[], output: OutputSpec) {
  const files: PlannedFile[] = [];
  rows.forEach((r, row) => {
    const n = String(row + 1).padStart(2, "0");
    const base = { row, exists: false, index: files.length };
    if (!r.songNumber)
      files.push({
        ...base,
        key: null,
        fileName: `${n} - …`,
        pending: "needsMatch",
      });
    else if (r.keys.length === 0)
      files.push({
        ...base,
        key: null,
        fileName: `${n} - ${r.title}`,
        pending: "noKey",
      });
    else
      r.keys.forEach((key, k) =>
        files.push({
          ...base,
          index: files.length,
          key,
          fileName: `${r.keys.length > 1 ? `${n}.${k + 1}` : n} - ${r.title}${output.includeCcliNumber ? ` - [${r.songNumber}]` : ""} (${key}).pdf`,
          pending: null,
        }),
      );
  });
  return { dir: "/music/2026-12-13", files };
}

beforeEach(() => {
  calls = [];
  folder = null;
  signedIn = true;
  overrides = {};
  searchCache.clear();
  chordChartCache.clear();
  mockIPC(
    (cmd, args) => {
      calls.push({ cmd, args });
      if (cmd in overrides)
        return overrides[cmd](args as Record<string, unknown>);
      switch (cmd) {
        case "session_state":
          return {
            signedIn,
            subscriptionLevel: "Advanced",
            personName: "Sam Turner",
            orgName: "Grace Church",
          };
        case "default_service_date":
          return "2026-12-13";
        case "resolve_song_number":
          return song;
        case "search_songs":
          return {
            numResults: 2,
            page: 1,
            numPerPage: 20,
            items: [
              {
                title: "Holy Forever",
                songNumber: "7203474",
                slug: "holy-forever",
                authors: ["Chris Tomlin"],
                productExists: { chords: true },
              },
              {
                title: "Holy Forever (Reprise)",
                songNumber: "7230155",
                slug: "holy-forever-reprise",
                authors: ["Lena Brandt"],
                productExists: { chords: false },
              },
            ],
          };
        case "get_song":
          return holy;
        case "get_settings":
          return folder ? { outputFolder: folder } : {};
        case "preview_plan":
          return preview(
            (args as { rows: SetlistRowDto[] }).rows,
            (args as { output: OutputSpec }).output,
          );
        default:
          return null;
      }
    },
    { shouldMockEvents: true },
  );
});

afterEach(() => clearMocks());

async function signedInApp() {
  render(<App />);
  await screen.findByText(/Signed in to SongSelect/);
}

function addSong(text: string) {
  fireEvent.change(
    screen.getByRole("textbox", { name: "Song name or CCLI number" }),
    { target: { value: text } },
  );
  fireEvent.click(screen.getByRole("button", { name: "Add song" }));
}

describe("App", () => {
  it("asks to sign in when SongSelect has no session", async () => {
    signedIn = false;
    render(<App />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Open SongSelect sign-in" }),
    );
    expect(calls.some((c) => c.cmd === "session_login")).toBe(true);
    expect(screen.queryByRole("region", { name: "Setlist" })).toBeNull();
  });

  it("shows who is signed in", async () => {
    await signedInApp();
    expect(screen.getByText("Sam Turner")).toBeInTheDocument();
    expect(screen.getByText("Grace Church")).toBeInTheDocument();
  });

  it("toggles the theme", async () => {
    await signedInApp();
    fireEvent.click(
      screen.getByRole("button", { name: "Switch to dark theme" }),
    );
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(
      screen.getByRole("button", { name: "Switch to light theme" }),
    ).toBeInTheDocument();
  });

  it("resolves a CCLI number and pre-selects the original key", async () => {
    await signedInApp();
    addSong("7188354");
    expect(
      await screen.findByRole("heading", { name: "No One" }),
    ).toBeInTheDocument();
    expect(
      calls.find((c) => c.cmd === "resolve_song_number")?.args,
    ).toMatchObject({ songNumber: "7188354" });
    const keys = screen.getByRole("group", { name: "Keys" });
    const d = within(keys).getByRole("button", { name: "D", pressed: true });
    expect(d).toHaveAttribute("title", "D (original key)");
    fireEvent.click(within(keys).getByRole("button", { name: "E" }));
    expect(
      within(keys).getByRole("button", { name: "E", pressed: true }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Song 01: No One/ }),
    ).toHaveTextContent("D · E");
  });

  it("offers a Nashville chart next to the keys", async () => {
    await signedInApp();
    addSong("7188354");
    const chip = await screen.findByRole("button", {
      name: "Nashville Chart",
      pressed: false,
    });
    fireEvent.click(chip);
    expect(
      screen.getByRole("button", { name: "Nashville Chart", pressed: true }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Song 01: No One/ }),
    ).toHaveTextContent("D · Numbers");
  });

  it("opens Spotify and YouTube searches from the song header", async () => {
    await signedInApp();
    addSong("7188354");
    const links = await screen.findByRole("group", { name: "Listen" });
    expect(calls.some((c) => c.cmd === "open_song_link")).toBe(false);
    fireEvent.click(within(links).getByRole("button", { name: "Spotify" }));
    await waitFor(() =>
      expect(calls.find((c) => c.cmd === "open_song_link")?.args).toMatchObject(
        {
          title: "No One",
          author: "Chris Tomlin",
          service: "spotify",
        },
      ),
    );
    await waitFor(() =>
      expect(
        within(links).getByRole("button", { name: "YouTube" }),
      ).toBeEnabled(),
    );
    fireEvent.click(within(links).getByRole("button", { name: "YouTube" }));
    await waitFor(() =>
      expect(
        calls.filter((c) => c.cmd === "open_song_link").slice(-1)[0]?.args,
      ).toMatchObject({ service: "youtube" }),
    );
  });

  it("says why a song link couldn't open", async () => {
    overrides.open_song_link = () => {
      throw "couldn't open the browser: no handler";
    };
    await signedInApp();
    addSong("7188354");
    const links = await screen.findByRole("group", { name: "Listen" });
    fireEvent.click(within(links).getByRole("button", { name: "YouTube" }));
    expect(await within(links).findByRole("alert")).toHaveTextContent(
      "couldn't open the browser",
    );
  });

  it("shows chords on request, fetching the chart once", async () => {
    overrides.get_chord_chart = () =>
      `<pre class="cproSongBody"><span class="cproSongSection"><span class="cproComment">Verse 1</span>` +
      `<span class="cproSongLine"><span class="chordWrapper"><code class="chord">Gsus4</code>` +
      `<span class="chordLyrics">Morning </span></span>light</span></span></pre>`;
    await signedInApp();
    addSong("7188354");
    const section = await screen.findByRole("region", { name: "Lyrics" });
    const toggle = within(section).getByRole("checkbox", {
      name: "Show chords",
    });
    fireEvent.click(toggle);
    expect(await within(section).findByText("Gsus4")).toBeInTheDocument();
    expect(
      within(section).getByText("Chords in D, the original key."),
    ).toBeVisible();
    expect(calls.find((c) => c.cmd === "get_chord_chart")?.args).toMatchObject({
      songNumber: "7188354",
      slug: "no-one",
      key: "D",
    });

    fireEvent.click(toggle);
    expect(within(section).queryByText("Gsus4")).toBeNull();
    fireEvent.click(toggle);
    expect(await within(section).findByText("Gsus4")).toBeInTheDocument();
    expect(calls.filter((c) => c.cmd === "get_chord_chart")).toHaveLength(1);
  });

  it("shows the song's lyrics under the keys", async () => {
    await signedInApp();
    addSong("7188354");
    const section = await screen.findByRole("region", { name: "Lyrics" });
    expect(within(section).getByText("Holy is Your name")).toBeInTheDocument();
    expect(within(section).getByText("Chorus 1")).toBeInTheDocument();
    expect(within(section).queryByText("Bridge")).toBeNull();
    fireEvent.click(
      within(section).getByRole("button", {
        name: /Show all lyrics \(1 more section\)/,
      }),
    );
    expect(
      within(section).getByText("Who else can lead us"),
    ).toBeInTheDocument();
  });

  it("explains an unknown CCLI number", async () => {
    overrides.resolve_song_number = () => {
      throw { kind: "notFound", message: "no such song" };
    };
    await signedInApp();
    addSong("123");
    expect(
      await screen.findByRole("heading", { name: "CCLI #123 wasn't found" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Number not found")).toBeInTheDocument();
  });

  it("matches a song name by picking a search result", async () => {
    await signedInApp();
    addSong("holy forever");
    expect(
      await screen.findByRole("heading", { name: "Which “holy forever”?" }),
    ).toBeInTheDocument();
    const results = await screen.findByRole("list", { name: "Matches" });
    expect(
      within(results).getByRole("button", { name: /Holy Forever \(Reprise\)/ }),
    ).toBeDisabled();
    expect(screen.getAllByText("2 matches · pick one").length).toBeGreaterThan(
      0,
    );
    fireEvent.click(
      within(results).getByRole("button", { name: /^Holy Forever#/ }),
    );
    expect(
      await screen.findByRole("heading", { name: "Holy Forever" }),
    ).toBeInTheDocument();
    expect(calls.find((c) => c.cmd === "get_song")?.args).toMatchObject({
      songNumber: "7203474",
      slug: "holy-forever",
    });
    expect(calls.filter((c) => c.cmd === "search_songs")).toHaveLength(1);
  });

  it("asks for a folder before previewing file names", async () => {
    await signedInApp();
    fireEvent.click(
      screen.getByRole("button", { name: /Output & chart defaults/ }),
    );
    expect(
      screen.getByText("Choose an output folder to see the file names."),
    ).toBeInTheDocument();
  });

  it("shows the app version from package.json", async () => {
    await signedInApp();
    fireEvent.click(
      screen.getByRole("button", { name: /Output & chart defaults/ }),
    );
    expect(
      screen.getByText(`CCLI Downloader v${pkg.version}`),
    ).toBeInTheDocument();
  });

  it("lists placeholder files for rows that aren't ready", async () => {
    folder = "/music";
    await signedInApp();
    addSong("holy forever");
    await screen.findByRole("list", { name: "Matches" });
    fireEvent.click(
      screen.getByRole("button", { name: /Output & chart defaults/ }),
    );
    expect(
      await screen.findByText("01 - … (needs a match)"),
    ).toBeInTheDocument();
  });

  it("puts the CCLI number in file names unless unticked", async () => {
    await resolvedSetlist();
    fireEvent.click(
      screen.getByRole("button", { name: /Output & chart defaults/ }),
    );
    const files = await screen.findByRole("region", { name: "Files" });
    expect(
      await within(files).findByText("01 - No One - [7188354] (D).pdf"),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByRole("checkbox", { name: /Include the CCLI number/ }),
    );
    expect(
      await within(files).findByText("01 - No One (D).pdf"),
    ).toBeInTheDocument();
    expect(
      calls.filter((c) => c.cmd === "preview_plan").slice(-1)[0]?.args,
    ).toMatchObject({ output: { includeCcliNumber: false } });
    expect(
      calls.find(
        (c) =>
          c.cmd === "set_setting" &&
          (c.args as { key: string }).key === "includeCcliNumber",
      )?.args,
    ).toMatchObject({ value: false });
  });
});

const summary = (over: Partial<Summary> = {}): Summary => ({
  dir: "/music/2026-12-13",
  done: 1,
  skipped: 0,
  failed: 0,
  notRun: 0,
  cancelled: false,
  stopped: null,
  ...over,
});

type Send = (e: ProgressEvent) => void;

/** Make `download_setlist` controllable: returns the channel and a resolver. */
function controlDownload() {
  const runs: { send: Send; finish: (s: Summary) => void }[] = [];
  overrides.download_setlist = (args) =>
    new Promise<Summary>((resolve) => {
      const channel = args.onEvent as { onmessage: Send };
      runs.push({ send: (e) => channel.onmessage(e), finish: resolve });
    });
  return runs;
}

async function resolvedSetlist() {
  folder = "/music";
  await signedInApp();
  addSong("7188354");
  await screen.findByRole("heading", { name: "No One" });
  const button = screen.getByRole("button", { name: /Download all/ });
  await waitFor(() => expect(button).toBeEnabled());
  expect(button).toHaveTextContent("Download all (1 file)");
  return button;
}

const started: ProgressEvent = {
  event: "started",
  data: {
    total: 1,
    dir: "/music/2026-12-13",
    files: ["01 - No One (D).pdf"],
    rows: [0],
  },
};

describe("Download all", () => {
  it("is disabled until every row is matched", async () => {
    folder = "/music";
    await signedInApp();
    expect(screen.getByRole("button", { name: /Download all/ })).toBeDisabled();
    expect(screen.getByText("Add a song to get started.")).toBeInTheDocument();
    addSong("holy forever");
    expect(
      await screen.findByText("1 song needs a match before downloading."),
    ).toBeInTheDocument();
  });

  it("shows progress, locks the setlist, and cancels", async () => {
    const runs = controlDownload();
    fireEvent.click(await resolvedSetlist());

    await waitFor(() => expect(runs).toHaveLength(1));
    expect(calls.find((c) => c.cmd === "download_setlist")?.args).toMatchObject(
      {
        rows: [{ songNumber: "7188354", slug: "no-one", keys: ["D"] }],
        output: { baseDir: "/music", date: "2026-12-13", setlistName: null },
      },
    );
    act(() => {
      runs[0].send(started);
      runs[0].send({
        event: "item",
        data: { index: 0, status: "downloading", message: null },
      });
    });
    expect(
      screen.getByRole("heading", { name: "File 1 of 1" }),
    ).toBeInTheDocument();
    expect(screen.getByText("01 - No One (D).pdf")).toBeInTheDocument();
    expect(
      screen.queryByRole("textbox", { name: "Song name or CCLI number" }),
    ).toBeNull();
    expect(screen.getByRole("button", { name: "Log out" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(calls.some((c) => c.cmd === "cancel_download")).toBe(true);
    await act(async () => {
      runs[0].finish(summary({ done: 0, notRun: 1, cancelled: true }));
    });
    expect(
      screen.getByText("Cancelled", { selector: ".kicker" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Back to setlist" }));
    expect(
      screen.getByRole("textbox", { name: "Song name or CCLI number" }),
    ).toBeInTheDocument();
  });

  it("retries failed items by re-running the same setlist", async () => {
    const runs = controlDownload();
    fireEvent.click(await resolvedSetlist());
    await waitFor(() => expect(runs).toHaveLength(1));
    await act(async () => {
      runs[0].send(started);
      runs[0].send({
        event: "item",
        data: {
          index: 0,
          status: "failed",
          message: "not found on SongSelect",
        },
      });
      runs[0].finish(summary({ done: 0, failed: 1 }));
    });
    expect(
      await screen.findByText("not found on SongSelect"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Failed", { selector: ".setlist-row *" }),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Retry failed (1)" }));
    await waitFor(() => expect(runs).toHaveLength(2));
    const dl = calls.filter((c) => c.cmd === "download_setlist");
    expect(dl[1].args).toMatchObject({
      rows: (dl[0].args as { rows: unknown }).rows,
    });
  });

  it("pauses when SongSelect signs out and continues after signing in", async () => {
    const runs = controlDownload();
    fireEvent.click(await resolvedSetlist());
    await waitFor(() => expect(runs).toHaveLength(1));
    await act(async () => {
      runs[0].send(started);
      runs[0].finish(
        summary({
          done: 0,
          notRun: 1,
          stopped: { kind: "sessionExpired", message: "expired" },
        }),
      );
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /signed you out.*picks up at file 01/,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Sign in and continue" }),
    );
    expect(calls.some((c) => c.cmd === "session_login")).toBe(true);
    expect(runs).toHaveLength(1);

    // The session window reports a signed-in page: the run carries on.
    await act(async () => {
      const { emit } = await import("@tauri-apps/api/event");
      await emit("session-page", { finished: true, onSongselect: true });
    });
    await waitFor(() => expect(runs).toHaveLength(2));
  });

  it("opens the output folder after a run", async () => {
    const runs = controlDownload();
    fireEvent.click(await resolvedSetlist());
    await waitFor(() => expect(runs).toHaveLength(1));
    await act(async () => runs[0].finish(summary()));
    fireEvent.click(await screen.findByRole("button", { name: "Open folder" }));
    await waitFor(() =>
      expect(calls.some((c) => c.cmd === "open_output_folder")).toBe(true),
    );
  });
});

describe("Saved set lists", () => {
  const cached = { ...song, lyrics: [], cachedAt: Date.now() - 3 * 86400_000 };
  const summaryRow = {
    id: 7,
    name: "Morning",
    serviceDate: "2026-12-20",
    createdAt: 1,
    updatedAt: Date.now(),
    titles: ["No One", "Holy Forever"],
  };

  it("switches views from the top bar", async () => {
    overrides.list_setlists = () => [];
    overrides.get_logs = () => [
      {
        id: 1,
        at: Date.now(),
        level: "info",
        source: "songselect",
        message: "GET /api/GetSongDetails → 200 (80 ms)",
      },
    ];
    await signedInApp();
    const nav = screen.getByRole("navigation", { name: "Views" });
    fireEvent.click(within(nav).getByRole("button", { name: "Saved Lists" }));
    expect(await screen.findByText(/Nothing saved yet/)).toBeInTheDocument();
    fireEvent.click(within(nav).getByRole("button", { name: "Logs" }));
    expect(
      await screen.findByText("GET /api/GetSongDetails → 200 (80 ms)"),
    ).toBeInTheDocument();
    fireEvent.click(within(nav).getByRole("button", { name: "Set List" }));
    expect(screen.getByRole("region", { name: "Setlist" })).toBeInTheDocument();
  });

  it("saves the current list, then updates it", async () => {
    overrides.save_setlist = (args) => ({
      ...summaryRow,
      id: 7,
      name: (args.setlist as { name: string }).name,
    });
    await signedInApp();
    const save = screen.getByRole("button", { name: "Save list" });
    expect(save).toBeDisabled();
    addSong("7188354");
    await screen.findByRole("heading", { name: "No One" });
    fireEvent.click(save);
    expect(await screen.findByRole("button", { name: "Saved" })).toBeDisabled();
    const first = calls.find((c) => c.cmd === "save_setlist")?.args as {
      setlist: Record<string, unknown>;
    };
    expect(first.setlist).toMatchObject({
      id: null,
      serviceDate: "2026-12-13",
      items: [
        {
          input: "7188354",
          songNumber: "7188354",
          slug: "no-one",
          title: "No One",
          keys: ["D"],
          options: null,
        },
      ],
    });

    fireEvent.click(
      within(screen.getByRole("group", { name: "Keys" })).getByRole("button", {
        name: "E",
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await screen.findByRole("button", { name: "Saved" });
    const second = calls.filter((c) => c.cmd === "save_setlist")[1]?.args as {
      setlist: { id: number; items: { keys: string[] }[] };
    };
    expect(second.setlist.id).toBe(7);
    expect(second.setlist.items[0].keys).toEqual(["D", "E"]);
  });

  it("opens a saved list from the cache without asking SongSelect", async () => {
    overrides.list_setlists = () => [summaryRow];
    overrides.load_setlist = () => ({
      ...summaryRow,
      items: [
        {
          input: "7188354",
          songNumber: "7188354",
          slug: "no-one",
          title: "No One",
          keys: ["E"],
          options: { columns: 2, fontSize: 20 },
          song: cached,
        },
        {
          input: "holy forever",
          songNumber: "7203474",
          slug: "holy-forever",
          title: "Holy Forever",
          keys: ["C"],
          options: null,
          song: null,
        },
      ],
    });
    await signedInApp();
    fireEvent.click(screen.getByRole("button", { name: "Saved Lists" }));
    const card = await screen.findByRole("listitem", { name: "Morning" });
    fireEvent.click(within(card).getByRole("button", { name: "Open" }));

    // The uncached song is looked up again; the cached one isn't.
    await waitFor(() =>
      expect(calls.filter((c) => c.cmd === "get_song")).toHaveLength(1),
    );
    expect(calls.find((c) => c.cmd === "get_song")?.args).toMatchObject({
      songNumber: "7203474",
    });
    expect(calls.some((c) => c.cmd === "resolve_song_number")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Song 01: No One" }));
    expect(screen.getByText("Cached")).toBeInTheDocument();
    expect(screen.getByText(/saved 3 days ago/)).toBeInTheDocument();
    expect(screen.getByText(/Lyrics aren't kept/)).toBeInTheDocument();
    expect(
      within(screen.getByRole("group", { name: "Keys" })).getByRole("button", {
        name: "E",
        pressed: true,
      }),
    ).toBeInTheDocument();
    expect(
      await screen.findByRole("button", { name: "Saved" }),
    ).toBeInTheDocument();

    // Refresh asks SongSelect and keeps the chosen key.
    overrides.get_song = () => song;
    fireEvent.click(
      screen.getByRole("button", { name: "Refresh from SongSelect" }),
    );
    await waitFor(() => expect(screen.queryByText("Cached")).toBeNull());
    expect(
      calls.filter((c) => c.cmd === "get_song").slice(-1)[0]?.args,
    ).toMatchObject({ songNumber: "7188354", slug: "no-one" });
    expect(
      within(screen.getByRole("group", { name: "Keys" })).getByRole("button", {
        name: "E",
        pressed: true,
      }),
    ).toBeInTheDocument();
  });

  it("starts a new list from the setlist header, asking first", async () => {
    await signedInApp();
    const newButton = screen.getByRole("button", { name: "New" });
    expect(newButton).toBeDisabled();
    addSong("7188354");
    await screen.findByRole("heading", { name: "No One" });
    fireEvent.click(newButton);
    expect(
      screen.getByRole("button", { name: /Song 01: No One/ }),
    ).toBeInTheDocument();
    const ask = screen.getByRole("alertdialog", { name: "Start a new list?" });
    fireEvent.click(within(ask).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(
      screen.getByRole("button", { name: /Song 01: No One/ }),
    ).toBeInTheDocument();
    fireEvent.click(newButton);
    fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Escape" });
    expect(screen.queryByRole("alertdialog")).toBeNull();
    fireEvent.click(newButton);
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", {
        name: "Discard and start new",
      }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /Song 01/ })).toBeNull(),
    );
    expect(screen.getByRole("button", { name: "New" })).toBeDisabled();
  });

  it("asks before replacing unsaved changes", async () => {
    overrides.list_setlists = () => [summaryRow];
    overrides.load_setlist = () => ({ ...summaryRow, items: [] });
    await signedInApp();
    addSong("7188354");
    await screen.findByRole("heading", { name: "No One" });
    fireEvent.click(screen.getByRole("button", { name: "Saved Lists" }));
    const card = await screen.findByRole("listitem", { name: "Morning" });
    fireEvent.click(within(card).getByRole("button", { name: "Open" }));
    expect(within(card).getByText(/changes that aren't saved/)).toBeVisible();
    expect(calls.some((c) => c.cmd === "load_setlist")).toBe(false);
    fireEvent.click(
      within(card).getByRole("button", { name: "Discard and open" }),
    );
    await waitFor(() =>
      expect(calls.some((c) => c.cmd === "load_setlist")).toBe(true),
    );
  });
});
