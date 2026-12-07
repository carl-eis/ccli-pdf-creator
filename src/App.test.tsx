import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import App from "./App";
import type { ProgressEvent, Summary } from "./api";

const song = {
  title: "No One",
  slug: "no-one",
  songNumber: "7188354",
  authors: ["Chris Tomlin"],
  defaultKey: "D",
  keyOptions: ["Ab", "A", "Bb", "B", "C", "C#", "Db", "D", "Eb", "E"],
  chordsProblem: null,
};

let calls: { cmd: string; args: unknown }[] = [];
let folder: string | null = null;
let overrides: Record<string, (args: Record<string, unknown>) => unknown> = {};

beforeEach(() => {
  calls = [];
  folder = null;
  overrides = {};
  mockIPC(
    (cmd, args) => {
      calls.push({ cmd, args });
      if (cmd in overrides)
        return overrides[cmd](args as Record<string, unknown>);
      switch (cmd) {
        case "session_state":
          return {
            signedIn: true,
            subscriptionLevel: "Advanced",
            personName: null,
            orgName: "Grace Church",
          };
        case "default_service_date":
          return "2026-12-13";
        case "resolve_song_number":
          return song;
        case "plugin:store|load":
          return 1;
        case "plugin:store|get":
          return (args as { key: string }).key === "outputFolder" && folder
            ? [folder, true]
            : [null, false];
        case "preview_plan":
          return {
            dir: "/music/2026-12-13",
            files: [
              {
                index: 0,
                row: 0,
                key: "D",
                fileName: "01 - No One (D).pdf",
                exists: false,
              },
            ],
          };
        default:
          return null;
      }
    },
    { shouldMockEvents: true },
  );
});

afterEach(() => clearMocks());

describe("App", () => {
  it("shows the title and the signed-in session", async () => {
    render(<App />);
    expect(
      screen.getByRole("heading", { name: "CCLI Downloader" }),
    ).toBeInTheDocument();
    expect(
      await screen.findByText(/Signed in to SongSelect/),
    ).toBeInTheDocument();
    expect(screen.getByText(/Grace Church/)).toBeInTheDocument();
  });

  it("resolves a CCLI number row and pre-selects the default key", async () => {
    render(<App />);
    const input = screen.getByRole("textbox", {
      name: "Song 1: name or CCLI number",
    });
    fireEvent.change(input, { target: { value: "7188354" } });
    fireEvent.click(screen.getByRole("button", { name: "Look up" }));

    expect(await screen.findByText("No One")).toBeInTheDocument();
    expect(
      calls.find((c) => c.cmd === "resolve_song_number")?.args,
    ).toMatchObject({ songNumber: "7188354" });
    const d = screen.getByRole("button", { name: /^D/, pressed: true });
    expect(d).toHaveAttribute("title", "D (default key)");
    expect(screen.getByRole("button", { name: "E" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("asks for a folder before previewing file names", async () => {
    render(<App />);
    await waitFor(() =>
      expect(screen.getByText(/Choose an output folder/)).toBeInTheDocument(),
    );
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
  render(<App />);
  await screen.findByText(/Signed in to SongSelect/);
  fireEvent.change(
    screen.getByRole("textbox", { name: "Song 1: name or CCLI number" }),
    { target: { value: "7188354" } },
  );
  fireEvent.click(screen.getByRole("button", { name: "Look up" }));
  await screen.findByText("No One");
  const button = screen.getByRole("button", { name: "Download all" });
  await waitFor(() => expect(button).toBeEnabled());
  return button;
}

const started: ProgressEvent = {
  event: "started",
  data: { total: 1, dir: "/music/2026-12-13", files: ["01 - No One (D).pdf"] },
};

describe("Download all", () => {
  it("is disabled until every row is resolved", async () => {
    folder = "/music";
    render(<App />);
    await screen.findByText(/Signed in to SongSelect/);
    expect(screen.getByRole("button", { name: "Download all" })).toBeDisabled();
    expect(screen.getAllByText(/Look up song 1/).length).toBeGreaterThan(0);
  });

  it("shows progress, locks the form, and cancels", async () => {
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
    expect(screen.getByText("Downloading…")).toBeInTheDocument();
    expect(
      screen.getByText("01 - No One (D).pdf", { selector: ".file" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Change" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(calls.some((c) => c.cmd === "cancel_download")).toBe(true);
    await act(async () => {
      runs[0].finish(summary({ done: 0, notRun: 1, cancelled: true }));
    });
    expect(await screen.findByText(/Cancelled\./)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Change" })).toBeEnabled();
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
    fireEvent.click(screen.getByRole("button", { name: "Retry failed" }));
    await waitFor(() => expect(runs).toHaveLength(2));
    const dl = calls.filter((c) => c.cmd === "download_setlist");
    expect(dl[1].args).toMatchObject({
      rows: (dl[0].args as { rows: unknown }).rows,
    });
  });

  it("pauses on an expired session and asks to log in", async () => {
    const runs = controlDownload();
    fireEvent.click(await resolvedSetlist());
    await waitFor(() => expect(runs).toHaveLength(1));
    await act(async () => {
      runs[0].finish(
        summary({
          done: 0,
          notRun: 1,
          stopped: { kind: "sessionExpired", message: "expired" },
        }),
      );
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(/session ended/);
    expect(
      screen.getAllByRole("button", { name: "Log in" }).length,
    ).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Retry failed" })).toBeNull();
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
