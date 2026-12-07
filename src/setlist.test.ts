import { describe, expect, it } from "vitest";
import { DEFAULT_CHART_OPTIONS, type SongView } from "./api";
import {
  ccliNumber,
  matchLabel,
  moveRow,
  newRow,
  rowNumber,
  rowStatus,
  rowsReducer,
  setlistBlocker,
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
  lyrics: [],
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

  it("resolving pre-selects the default key; unresolving clears it", () => {
    const r = newRow("no one");
    let rows = rowsReducer([], { type: "add", row: r });
    expect(rowStatus(rows[0])).toBe("needsMatch");
    rows = rowsReducer(rows, { type: "busy", id: r.id });
    expect(rowStatus(rows[0])).toBe("busy");
    rows = rowsReducer(rows, { type: "resolved", id: r.id, song });
    expect(rows[0]).toMatchObject({ busy: false, keys: ["D"], song });
    expect(rowStatus(rows[0])).toBe("resolved");
    rows = rowsReducer(rows, { type: "unresolve", id: r.id });
    expect(rows[0]).toMatchObject({ song: null, keys: [], input: "no one" });
  });

  it("marks unknown CCLI numbers and counts matches", () => {
    const r = newRow("123");
    let rows = rowsReducer([r], {
      type: "failed",
      id: r.id,
      error: "nope",
      notFound: true,
    });
    expect(rowStatus(rows[0])).toBe("notFound");
    rows = rowsReducer(rows, { type: "matches", id: r.id, count: 4 });
    expect(matchLabel(rows[0])).toBe("4 matches · pick one");
    expect(matchLabel(newRow("x"))).toBe("Needs a match");
  });

  it("can remove the last row", () => {
    const r = newRow("x");
    expect(rowsReducer([r], { type: "remove", id: r.id })).toEqual([]);
  });

  it("numbers rows like the file names", () => {
    expect(rowNumber(0, 5)).toBe("01");
    expect(rowNumber(9, 120)).toBe("010");
  });

  it("builds the DTO for Rust, merging a song's own settings", () => {
    const r = { ...newRow("no one"), song, keys: ["D", "E"] };
    const d = DEFAULT_CHART_OPTIONS;
    expect(toDto(r, d)).toEqual({
      songNumber: "7188354",
      slug: "no-one",
      title: "No One",
      keys: ["D", "E"],
      defaultKey: "D",
      options: null,
    });
    const custom = { ...r, options: { columns: 2 as const, fontSize: 20 } };
    expect(toDto(custom, { ...d, fontFamily: "serif" }).options).toEqual({
      ...d,
      fontFamily: "serif",
      columns: 2,
      fontSize: 20,
    });
  });
});

describe("setlistBlocker", () => {
  it("explains what is missing", () => {
    const ready = { ...newRow("x"), song, keys: ["D"] };
    const noKey = { ...newRow("y"), song, keys: [] };
    const nf = { ...newRow("1"), notFound: true, error: "x" };
    expect(setlistBlocker([])).toMatch(/Add a song/);
    expect(setlistBlocker([ready, newRow("z"), newRow("w")])).toBe(
      "2 songs need a match before downloading.",
    );
    expect(setlistBlocker([ready, nf])).toBe("1 CCLI number wasn't found.");
    expect(setlistBlocker([noKey])).toBe("Pick a key for 1 song.");
    expect(setlistBlocker([ready])).toBeNull();
  });
});
