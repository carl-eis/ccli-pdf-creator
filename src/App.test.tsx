import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import App from "./App";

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

beforeEach(() => {
  calls = [];
  mockIPC(
    (cmd, args) => {
      calls.push({ cmd, args });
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
          return [null, false];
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
