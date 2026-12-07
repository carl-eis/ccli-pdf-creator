// Setlist rows: the form state and the pure helpers around it.
import type { ChartOptions, SetlistRowDto, SongView } from "./api";

export interface Row {
  id: string;
  /** What the user typed: a song name or a CCLI number. */
  input: string;
  song: SongView | null;
  keys: string[];
  /** Per-song override of the global chart options. */
  options: ChartOptions | null;
  busy: boolean;
  error: string | null;
}

let counter = 0;
export function newRow(input = ""): Row {
  counter += 1;
  return {
    id: `row-${Date.now().toString(36)}-${counter}`,
    input,
    song: null,
    keys: [],
    options: null,
    busy: false,
    error: null,
  };
}

/** Digits only (spaces and a leading `#` allowed) means a CCLI number. */
export function ccliNumber(input: string): string | null {
  const s = input.trim().replace(/^#/, "").replace(/\s+/g, "");
  return /^\d{1,10}$/.test(s) ? s : null;
}

export function isResolved(row: Row): boolean {
  return row.song !== null;
}

export function isReady(row: Row): boolean {
  return row.song !== null && row.keys.length > 0;
}

/** What is missing before file names can be previewed, if anything. */
export function previewBlocker(rows: Row[], folder: string): string | null {
  if (!folder) return "Choose an output folder to see the file names.";
  const firstUnready = rows.findIndex((r) => !isReady(r));
  if (firstUnready >= 0) {
    const r = rows[firstUnready];
    return r.song
      ? `Pick a key for song ${firstUnready + 1}.`
      : `Look up song ${firstUnready + 1} to see the file names.`;
  }
  return null;
}

export function toDto(row: Row): SetlistRowDto {
  return {
    songNumber: row.song?.songNumber ?? "",
    slug: row.song?.slug ?? "",
    title: row.song?.title ?? row.input,
    keys: row.keys,
    options: row.options,
  };
}

/** Toggle a key, keeping the order the picker shows them in. */
export function toggleKey(
  keys: string[],
  key: string,
  order: readonly string[],
): string[] {
  const next = keys.includes(key)
    ? keys.filter((k) => k !== key)
    : [...keys, key];
  return [...next].sort((a, b) => order.indexOf(a) - order.indexOf(b));
}

export function moveRow(rows: Row[], fromId: string, toId: string): Row[] {
  const from = rows.findIndex((r) => r.id === fromId);
  const to = rows.findIndex((r) => r.id === toId);
  if (from < 0 || to < 0 || from === to) return rows;
  const next = [...rows];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

export type RowAction =
  | { type: "add" }
  | { type: "remove"; id: string }
  | { type: "move"; fromId: string; toId: string }
  | { type: "input"; id: string; input: string }
  | { type: "busy"; id: string }
  | { type: "resolved"; id: string; song: SongView }
  | { type: "failed"; id: string; error: string }
  | { type: "keys"; id: string; keys: string[] }
  | { type: "options"; id: string; options: ChartOptions | null };

function update(rows: Row[], id: string, f: (r: Row) => Row): Row[] {
  return rows.map((r) => (r.id === id ? f(r) : r));
}

export function rowsReducer(rows: Row[], action: RowAction): Row[] {
  switch (action.type) {
    case "add":
      return [...rows, newRow()];
    case "remove": {
      const next = rows.filter((r) => r.id !== action.id);
      return next.length > 0 ? next : [newRow()];
    }
    case "move":
      return moveRow(rows, action.fromId, action.toId);
    case "input":
      // Editing the text un-resolves the row.
      return update(rows, action.id, (r) => ({
        ...r,
        input: action.input,
        song: null,
        keys: [],
        error: null,
      }));
    case "busy":
      return update(rows, action.id, (r) => ({
        ...r,
        busy: true,
        error: null,
      }));
    case "resolved":
      return update(rows, action.id, (r) => ({
        ...r,
        busy: false,
        error: null,
        song: action.song,
        keys: [action.song.defaultKey],
      }));
    case "failed":
      return update(rows, action.id, (r) => ({
        ...r,
        busy: false,
        error: action.error,
      }));
    case "keys":
      return update(rows, action.id, (r) => ({ ...r, keys: action.keys }));
    case "options":
      return update(rows, action.id, (r) => ({
        ...r,
        options: action.options,
      }));
  }
}
