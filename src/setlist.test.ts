import { describe, expect, it } from "vitest";
import type { SongView } from "./api";
import {
  ccliNumber,
  moveRow,
  newRow,
  previewBlocker,
  rowsReducer,
  toDto,
  toggleKey,
} from "./setlist";

const song: SongView = {
  title: "No One",
  slug: "no-one",
  songNumber: "7188354",
  authors: ["Chris Tomlin"],
  defaultKey: "D",
  keyOptions: ["Ab", "A", "Bb", "B", "C", "C#", "Db", "D", "Eb", "E"],
  chordsProblem: null,
};

describe("ccliNumber", () => {
  it("accepts digits only", () => {
    expect(ccliNumber("7188354")).toBe("7188354");
    expect(ccliNumber(" #7188354 ")).toBe("7188354");
    expect(ccliNumber("718 8354")).toBe("7188354");
  });
  it("treats anything else as a name", () => {
    expect(ccliNumber("Way Maker")).toBeNull();
    expect(ccliNumber("10000 Reasons")).toBeNull();
    expect(ccliNumber("")).toBeNull();
  });
});

describe("toggleKey", () => {
  const order = ["Ab", "A", "Bb", "G"];
  it("adds in picker order and removes", () => {
    expect(toggleKey(["G"], "A", order)).toEqual(["A", "G"]);
    expect(toggleKey(["A", "G"], "A", order)).toEqual(["G"]);
  });
});

describe("rows", () => {
  it("moves rows by id", () => {
    const [a, b, c] = [newRow("a"), newRow("b"), newRow("c")];
    expect(moveRow([a, b, c], c.id, a.id).map((r) => r.input)).toEqual([
      "c",
      "a",
      "b",
    ]);
    expect(moveRow([a, b], a.id, "missing")).toEqual([a, b]);
  });

  it("resolving pre-selects the default key; editing un-resolves", () => {
    const r = newRow("no one");
    let rows = rowsReducer([r], { type: "busy", id: r.id });
    expect(rows[0].busy).toBe(true);
    rows = rowsReducer(rows, { type: "resolved", id: r.id, song });
    expect(rows[0]).toMatchObject({ busy: false, keys: ["D"], song });
    rows = rowsReducer(rows, { type: "input", id: r.id, input: "no one!" });
    expect(rows[0]).toMatchObject({ song: null, keys: [], input: "no one!" });
  });

  it("never leaves the setlist empty", () => {
    const r = newRow("x");
    const rows = rowsReducer([r], { type: "remove", id: r.id });
    expect(rows).toHaveLength(1);
    expect(rows[0].id).not.toBe(r.id);
  });

  it("builds the DTO for Rust", () => {
    const r = { ...newRow("no one"), song, keys: ["D", "E"] };
    expect(toDto(r)).toEqual({
      songNumber: "7188354",
      slug: "no-one",
      title: "No One",
      keys: ["D", "E"],
      options: null,
    });
  });
});

describe("previewBlocker", () => {
  it("explains what is missing", () => {
    const ready = { ...newRow("x"), song, keys: ["D"] };
    const noKey = { ...newRow("y"), song, keys: [] };
    expect(previewBlocker([ready], "")).toMatch(/folder/);
    expect(previewBlocker([ready, newRow("z")], "/out")).toMatch(/song 2/);
    expect(previewBlocker([noKey], "/out")).toMatch(/key for song 1/);
    expect(previewBlocker([ready], "/out")).toBeNull();
  });
});
