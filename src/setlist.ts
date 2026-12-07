// Setlist rows: the form state and the pure helpers around it.
import {
  FONT_SIZES,
  NASHVILLE,
  type ChartOptions,
  type LoadedItem,
  type SavedItem,
  type SetlistRowDto,
  type SongView,
} from "./api";

/** A song's own chart settings; everything else follows the defaults. */
export interface RowOptions {
  columns: 1 | 2;
  fontSize: number;
}

export interface Row {
  id: string;
  /** What the user typed: a song name or a CCLI number. */
  input: string;
  song: SongView | null;
  /** Keys to download, plus `NASHVILLE` for a number chart. */
  keys: string[];
  /** Per-song override of the default columns and text size. */
  options: RowOptions | null;
  busy: boolean;
  error: string | null;
  /** A CCLI number SongSelect doesn't know. */
  notFound: boolean;
  /** How many songs the last search for this row found, once known. */
  matches: number | null;
}

export type RowStatus =
  "busy" | "resolved" | "notFound" | "error" | "needsMatch";

let counter = 0;
export function newRow(input = ""): Row {
  counter += 1;
  return {
    id: `row-${Date.now().toString(36)}-${counter}`,
    input: input.trim(),
    song: null,
    keys: [],
    options: null,
    busy: false,
    error: null,
    notFound: false,
    matches: null,
  };
}

/** Digits only (spaces and a leading `#` allowed) means a CCLI number. */
export function ccliNumber(input: string): string | null {
  const s = input.trim().replace(/^#/, "").replace(/\s+/g, "");
  return /^\d{1,10}$/.test(s) ? s : null;
}

export function rowStatus(row: Row): RowStatus {
  if (row.busy) return "busy";
  if (row.song) return "resolved";
  if (row.notFound) return "notFound";
  if (row.error) return "error";
  return "needsMatch";
}

export function matchLabel(row: Row): string {
  if (row.matches === null) return "Needs a match";
  if (row.matches === 0) return "No matches";
  return `${row.matches} ${row.matches === 1 ? "match" : "matches"} · pick one`;
}

/** `01`, `02`, … (three digits past 99 rows), as the file names number them. */
export function rowNumber(index: number, total: number): string {
  return String(index + 1).padStart(total > 99 ? 3 : 2, "0");
}

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/** Why the setlist can't be downloaded yet, if anything. */
export function setlistBlocker(rows: Row[]): string | null {
  if (rows.length === 0) return "Add a song to get started.";
  const count = (s: RowStatus) => rows.filter((r) => rowStatus(r) === s).length;
  if (count("busy")) return "Looking up songs on SongSelect…";
  const unmatched = count("needsMatch") + count("error");
  if (unmatched)
    return `${plural(unmatched, "song needs", "songs need")} a match before downloading.`;
  const notFound = count("notFound");
  if (notFound)
    return `${plural(notFound, "CCLI number wasn't", "CCLI numbers weren't")} found.`;
  const noKey = rows.filter((r) => r.song && r.keys.length === 0).length;
  if (noKey) return `Pick a key for ${plural(noKey, "song", "songs")}.`;
  return null;
}

export function effectiveOptions(
  row: Row,
  defaults: ChartOptions,
): ChartOptions {
  return row.options ? { ...defaults, ...row.options } : defaults;
}

export function toDto(row: Row, defaults: ChartOptions): SetlistRowDto {
  return {
    songNumber: row.song?.songNumber ?? "",
    slug: row.song?.slug ?? "",
    title: row.song?.title ?? row.input,
    keys: row.keys,
    defaultKey: row.song?.defaultKey ?? "",
    options: row.options ? effectiveOptions(row, defaults) : null,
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
  | { type: "add"; row: Row }
  | { type: "remove"; id: string }
  | { type: "move"; fromId: string; toId: string }
  | { type: "busy"; id: string }
  /** `keys`: restore these (from a saved list) instead of the default key. */
  | { type: "resolved"; id: string; song: SongView; keys?: string[] }
  /** New facts for the same song: keeps the chosen keys and options. */
  | { type: "refreshed"; id: string; song: SongView }
  | { type: "replace"; rows: Row[] }
  | { type: "failed"; id: string; error: string; notFound?: boolean }
  | { type: "matches"; id: string; count: number }
  | { type: "unresolve"; id: string }
  | { type: "keys"; id: string; keys: string[] }
  | { type: "options"; id: string; options: RowOptions | null };

function update(rows: Row[], id: string, f: (r: Row) => Row): Row[] {
  return rows.map((r) => (r.id === id ? f(r) : r));
}

export function rowsReducer(rows: Row[], action: RowAction): Row[] {
  switch (action.type) {
    case "add":
      return [...rows, action.row];
    case "remove":
      return rows.filter((r) => r.id !== action.id);
    case "move":
      return moveRow(rows, action.fromId, action.toId);
    case "busy":
      return update(rows, action.id, (r) => ({
        ...r,
        busy: true,
        error: null,
        notFound: false,
      }));
    case "resolved":
      return update(rows, action.id, (r) => ({
        ...r,
        busy: false,
        error: null,
        notFound: false,
        song: action.song,
        keys: restoredKeys(action.song, action.keys),
      }));
    case "refreshed":
      return update(rows, action.id, (r) => ({
        ...r,
        busy: false,
        error: null,
        song: action.song,
        keys: r.keys.filter((k) => offered(action.song, k)),
      }));
    case "replace":
      return action.rows;
    case "failed":
      return update(rows, action.id, (r) => ({
        ...r,
        busy: false,
        error: action.error,
        notFound: action.notFound ?? false,
      }));
    case "matches":
      return update(rows, action.id, (r) => ({ ...r, matches: action.count }));
    case "unresolve":
      // Back to picking a match for what was typed.
      return update(rows, action.id, (r) => ({
        ...r,
        song: null,
        keys: [],
        error: null,
        notFound: false,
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

function offered(song: SongView, key: string): boolean {
  return key === NASHVILLE || song.keyOptions.includes(key);
}

/** Saved keys the song still offers, or its original key. */
export function restoredKeys(song: SongView, keys?: string[]): string[] {
  const kept = (keys ?? []).filter((k) => offered(song, k));
  return kept.length > 0 || keys?.length === 0 ? kept : [song.defaultKey];
}

/** A row's own options from the database, or null if missing or malformed. */
export function sanitizeRowOptions(raw: unknown): RowOptions | null {
  if (typeof raw !== "object" || raw === null) return null;
  const o = raw as Partial<RowOptions>;
  if (o.columns !== 1 && o.columns !== 2) return null;
  if (!FONT_SIZES.some((f) => f.value === o.fontSize)) return null;
  return { columns: o.columns, fontSize: o.fontSize as number };
}

/** The set list as the database stores it. */
export function toSaved(rows: Row[]): SavedItem[] {
  return rows.map((r) => ({
    input: r.input,
    songNumber: r.song?.songNumber ?? null,
    slug: r.song?.slug ?? null,
    title: r.song?.title ?? null,
    keys: r.song ? r.keys : [],
    options: r.options ? { ...r.options } : null,
  }));
}

/** Rows for a loaded set list. Songs that weren't in the cache come back
 *  without a song; `lookups` says which to fetch again, and with which keys. */
export function fromLoaded(items: LoadedItem[]): {
  rows: Row[];
  lookups: { id: string; songNumber: string; slug: string; keys: string[] }[];
} {
  const lookups: {
    id: string;
    songNumber: string;
    slug: string;
    keys: string[];
  }[] = [];
  const rows = items.map((it) => {
    const row: Row = {
      ...newRow(it.input || it.title || it.songNumber || ""),
      options: sanitizeRowOptions(it.options),
    };
    if (it.song) {
      row.song = it.song;
      row.keys = restoredKeys(it.song, it.keys);
    } else if (it.songNumber && it.slug) {
      row.busy = true;
      lookups.push({
        id: row.id,
        songNumber: it.songNumber,
        slug: it.slug,
        keys: it.keys,
      });
    }
    return row;
  });
  return { rows, lookups };
}
