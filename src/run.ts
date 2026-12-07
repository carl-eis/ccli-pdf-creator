// State of a download run, fed by the Rust batch's progress events.
import type { ApiError, ItemStatus, ProgressEvent, Summary } from "./api";
import type { Row } from "./setlist";

export interface RunItem {
  fileName: string;
  status: ItemStatus;
  message: string | null;
}

export interface RunState {
  phase: "running" | "finished";
  dir: string | null;
  items: RunItem[];
  /** Set once the batch has finished (from the command's result). */
  summary: Summary | null;
  /** The run stopped to protect the account; the user must act. */
  paused: ApiError | null;
  cancelling: boolean;
  /** The command itself failed (bad plan, a run already going, …). */
  error: string | null;
}

export type RunAction =
  | { type: "start" }
  | { type: "event"; event: ProgressEvent }
  | { type: "cancelling" }
  | { type: "finished"; summary: Summary }
  | { type: "failed"; error: string };

export const INITIAL_RUN: RunState = {
  phase: "running",
  dir: null,
  items: [],
  summary: null,
  paused: null,
  cancelling: false,
  error: null,
};

export function runReducer(state: RunState, action: RunAction): RunState {
  switch (action.type) {
    case "start":
      return INITIAL_RUN;
    case "cancelling":
      return { ...state, cancelling: true };
    case "failed":
      return {
        ...state,
        phase: "finished",
        cancelling: false,
        error: action.error,
      };
    case "finished":
      return {
        ...state,
        phase: "finished",
        cancelling: false,
        summary: action.summary,
        paused: action.summary.stopped,
        dir: action.summary.dir,
      };
    case "event":
      return applyEvent(state, action.event);
  }
}

function applyEvent(state: RunState, e: ProgressEvent): RunState {
  switch (e.event) {
    case "started":
      return {
        ...state,
        dir: e.data.dir,
        items: e.data.files.map((fileName) => ({
          fileName,
          status: "queued",
          message: null,
        })),
      };
    case "item": {
      const { index, status, message } = e.data;
      if (index < 0 || index >= state.items.length) return state;
      const items = state.items.map((it, i) =>
        i === index ? { ...it, status, message } : it,
      );
      return { ...state, items };
    }
    case "paused":
      return { ...state, paused: e.data.reason };
    case "finished":
      // The command's own result also carries the summary; take whichever
      // arrives first.
      return runReducer(state, { type: "finished", summary: e.data.summary });
  }
}

/** Items that are no longer waiting or in flight. */
export function completedCount(items: RunItem[]): number {
  return items.filter(
    (i) =>
      i.status === "done" || i.status === "skipped" || i.status === "failed",
  ).length;
}

export function summaryText(s: Summary): string {
  const parts = [`${s.done} downloaded`];
  if (s.skipped) parts.push(`${s.skipped} already there`);
  if (s.failed) parts.push(`${s.failed} failed`);
  if (s.notRun) parts.push(`${s.notRun} not run`);
  return parts.join(", ");
}

/** Rows SongSelect has already said won't download, for the up-front warning. */
export function chordWarnings(
  rows: Row[],
): { number: number; title: string; message: string }[] {
  return rows.flatMap((r, i) =>
    r.song?.chordsProblem
      ? [
          {
            number: i + 1,
            title: r.song.title,
            message: r.song.chordsProblem.message,
          },
        ]
      : [],
  );
}
