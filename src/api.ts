// Typed wrappers over the Rust commands in `src-tauri/src/commands.rs` and
// `session.rs`. Every SongSelect call is throttled on the Rust side.
import { Channel, invoke } from "@tauri-apps/api/core";

export type ApiErrorKind =
  | "sessionExpired"
  | "challenged"
  | "notAuthorized"
  | "rateLimited"
  | "notFound"
  | "network"
  | "cancelled"
  | "unexpected";

export interface ApiError {
  kind: ApiErrorKind;
  message: string;
}

export function isApiError(e: unknown): e is ApiError {
  return (
    typeof e === "object" &&
    e !== null &&
    typeof (e as ApiError).kind === "string" &&
    typeof (e as ApiError).message === "string"
  );
}

export function errorMessage(e: unknown): string {
  if (isApiError(e)) return e.message;
  if (e instanceof Error) return e.message;
  return String(e);
}

export interface SessionInfo {
  signedIn: boolean;
  subscriptionLevel: string | null;
  personName: string | null;
  orgName: string | null;
}

export interface SearchItem {
  title: string;
  songNumber: string;
  slug: string;
  authors: string[];
  productExists: { chords: boolean };
}

export interface SearchPage {
  numResults: number;
  page: number;
  numPerPage: number;
  items: SearchItem[];
}

export interface LyricSection {
  /** `Verse 1`, `Chorus`, … */
  label: string;
  /** Empty strings are deliberate gaps. */
  lines: string[];
}

export interface SongView {
  title: string;
  slug: string;
  songNumber: string;
  authors: string[];
  defaultKey: string;
  keyOptions: string[];
  chordsProblem: ApiError | null;
  /** In song order; empty when SongSelect sends none. */
  lyrics: LyricSection[];
}

export type ChartStyle =
  "Standard" | "Number" | "DoReMiFixed" | "DoReMiMovable";
export type FontFamily = "sansSerif" | "serif" | "monospace" | "handwriting";

export interface ChartOptions {
  style: ChartStyle;
  columns: 1 | 2;
  fontFamily: FontFamily;
  fontSize: number;
}

export const DEFAULT_CHART_OPTIONS: ChartOptions = {
  style: "Standard",
  columns: 1,
  fontFamily: "sansSerif",
  fontSize: 16,
};

/** The text sizes offered in the UI, in points. */
export const FONT_SIZES = [
  { label: "Small", value: 14 },
  { label: "Medium", value: 16 },
  { label: "Large", value: 20 },
] as const;

/** The preset nearest to any stored size. */
export function nearestFontSize(size: number): number {
  return FONT_SIZES.reduce((best, s) =>
    Math.abs(s.value - size) < Math.abs(best.value - size) ? s : best,
  ).value;
}

/** The styles offered as a default. Nashville numbers are picked per song,
 *  next to the keys (see `NASHVILLE`). */
export const CHART_STYLES: { value: ChartStyle; label: string }[] = [
  { value: "Standard", label: "Standard chords" },
  { value: "DoReMiFixed", label: "Do Re Mi (fixed)" },
  { value: "DoReMiMovable", label: "Do Re Mi (movable)" },
];

/** The "key" that downloads a Nashville number chart (`keys::NASHVILLE`).
 *  It is also what the file name shows: `… (Numbers).pdf`. */
export const NASHVILLE = "Numbers";

export const FONT_FAMILIES: { value: FontFamily; label: string }[] = [
  { value: "sansSerif", label: "Sans serif" },
  { value: "serif", label: "Serif" },
  { value: "monospace", label: "Monospace" },
  { value: "handwriting", label: "Handwriting" },
];

export interface SetlistRowDto {
  songNumber: string;
  slug: string;
  title: string;
  /** Keys to download, plus `NASHVILLE` for a number chart. */
  keys: string[];
  /** The song's original key: what a Nashville chart is requested in. */
  defaultKey: string;
  options: ChartOptions | null;
}

export interface OutputSpec {
  baseDir: string;
  date: string;
  setlistName: string | null;
  /** Put `[<CCLI number>]` in file names, before the key. */
  includeCcliNumber: boolean;
}

export type PendingReason = "needsMatch" | "noKey";

export interface PlannedFile {
  index: number;
  row: number;
  /** Null for a placeholder (`pending` set). */
  key: string | null;
  /** The file name, or `NN - <Title>` for a placeholder. */
  fileName: string;
  exists: boolean;
  pending: PendingReason | null;
}

export interface PlanPreview {
  dir: string;
  files: PlannedFile[];
}

export type ItemStatus =
  "queued" | "downloading" | "done" | "skipped" | "failed";

export interface Summary {
  dir: string;
  done: number;
  skipped: number;
  failed: number;
  /** Still queued when the run ended (cancelled or stopped). */
  notRun: number;
  cancelled: boolean;
  /** Why the run stopped early, if SongSelect pushed back. */
  stopped: ApiError | null;
}

/** Mirrors `batch::ProgressEvent` (`tag = "event", content = "data"`). */
export type ProgressEvent =
  | {
      event: "started";
      data: { total: number; dir: string; files: string[]; rows: number[] };
    }
  | {
      event: "item";
      data: { index: number; status: ItemStatus; message: string | null };
    }
  | { event: "paused"; data: { reason: ApiError } }
  | { event: "finished"; data: { summary: Summary } };

export const api = {
  sessionState: () => invoke<SessionInfo>("session_state"),
  sessionLogin: () => invoke<void>("session_login"),
  sessionLogout: () => invoke<void>("session_logout"),
  sessionHide: () => invoke<void>("session_hide"),
  searchSongs: (query: string, page: number) =>
    invoke<SearchPage>("search_songs", { query, page }),
  getSong: (songNumber: string, slug: string) =>
    invoke<SongView>("get_song", { songNumber, slug }),
  /** SongSelect's chord chart HTML. Untrusted: parse it with `chordChart`. */
  getChordChart: (songNumber: string, slug: string, key: string) =>
    invoke<string>("get_chord_chart", { songNumber, slug, key }),
  resolveSongNumber: (songNumber: string) =>
    invoke<SongView>("resolve_song_number", { songNumber }),
  defaultServiceDate: () => invoke<string>("default_service_date"),
  previewPlan: (rows: SetlistRowDto[], output: OutputSpec) =>
    invoke<PlanPreview>("preview_plan", { rows, output }),
  downloadSetlist: (
    rows: SetlistRowDto[],
    output: OutputSpec,
    defaults: ChartOptions,
    onEvent: (e: ProgressEvent) => void,
  ) => {
    const channel = new Channel<ProgressEvent>();
    channel.onmessage = onEvent;
    return invoke<Summary>("download_setlist", {
      rows,
      output,
      defaults,
      onEvent: channel,
    });
  },
  cancelDownload: () => invoke<void>("cancel_download"),
  openOutputFolder: () => invoke<void>("open_output_folder"),
};
