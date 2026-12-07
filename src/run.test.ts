import { describe, expect, it } from "vitest";
import type { ProgressEvent, Summary } from "./api";
import {
  chordWarnings,
  completedCount,
  INITIAL_RUN,
  rowRunLabel,
  runReducer,
  summaryText,
  type RunState,
} from "./run";
import { newRow } from "./setlist";

const summary = (over: Partial<Summary> = {}): Summary => ({
  dir: "/out/2026-12-13",
  done: 2,
  skipped: 1,
  failed: 0,
  notRun: 0,
  cancelled: false,
  stopped: null,
  ...over,
});

function play(events: ProgressEvent[]): RunState {
  return events.reduce(
    (s, event) => runReducer(s, { type: "event", event }),
    runReducer(INITIAL_RUN, { type: "start" }),
  );
}

const started: ProgressEvent = {
  event: "started",
  data: {
    total: 3,
    dir: "/out/2026-12-13",
    files: ["01 - A (G).pdf", "02.1 - B (A).pdf", "02.2 - B (Bb).pdf"],
    rows: [0, 1, 1],
  },
};

describe("runReducer", () => {
  it("labels items from the started event and tracks their status", () => {
    const s = play([
      started,
      {
        event: "item",
        data: { index: 0, status: "skipped", message: "already downloaded" },
      },
      { event: "item", data: { index: 1, status: "done", message: null } },
      {
        event: "item",
        data: { index: 2, status: "failed", message: "not found" },
      },
    ]);
    expect(s.dir).toBe("/out/2026-12-13");
    expect(s.items.map((i) => i.status)).toEqual(["skipped", "done", "failed"]);
    expect(s.items[2]).toMatchObject({
      fileName: "02.2 - B (Bb).pdf",
      message: "not found",
    });
    expect(completedCount(s.items)).toBe(3);
    expect(s.phase).toBe("running");
  });

  it("ignores items it does not know", () => {
    const s = play([
      started,
      { event: "item", data: { index: 9, status: "done", message: null } },
    ]);
    expect(s.items.every((i) => i.status === "queued")).toBe(true);
  });

  it("records the pause reason and finishes with the summary", () => {
    const reason = { kind: "sessionExpired" as const, message: "expired" };
    let s = play([started, { event: "paused", data: { reason } }]);
    expect(s.paused).toEqual(reason);
    s = runReducer(s, {
      type: "finished",
      summary: summary({ stopped: reason, notRun: 2 }),
    });
    expect(s.phase).toBe("finished");
    expect(s.paused).toEqual(reason);
    expect(s.summary?.notRun).toBe(2);
  });

  it("finishes from the finished event as well", () => {
    const s = play([
      started,
      { event: "finished", data: { summary: summary() } },
    ]);
    expect(s.phase).toBe("finished");
  });

  it("cancelling then finishing clears the flag", () => {
    let s = runReducer(play([started]), { type: "cancelling" });
    expect(s.cancelling).toBe(true);
    s = runReducer(s, {
      type: "finished",
      summary: summary({ cancelled: true }),
    });
    expect(s.cancelling).toBe(false);
  });

  it("start resets a previous run", () => {
    const s = runReducer(
      runReducer(play([started]), { type: "failed", error: "x" }),
      { type: "start" },
    );
    expect(s).toEqual(INITIAL_RUN);
  });
});

describe("rowRunLabel", () => {
  it("sums up each row's files", () => {
    let s = play([
      started,
      { event: "item", data: { index: 0, status: "skipped", message: null } },
      { event: "item", data: { index: 1, status: "done", message: null } },
      {
        event: "item",
        data: { index: 2, status: "downloading", message: null },
      },
    ]);
    expect(rowRunLabel(s, 0)).toBe("Skipped");
    expect(rowRunLabel(s, 1)).toBe("Downloading");
    expect(rowRunLabel(s, 5)).toBeNull();
    s = runReducer(s, {
      type: "event",
      event: {
        event: "item",
        data: { index: 2, status: "queued", message: null },
      },
    });
    expect(rowRunLabel(s, 1)).toBe("Queued");
    s = runReducer(s, { type: "finished", summary: summary({ notRun: 1 }) });
    expect(rowRunLabel(s, 1)).toBe("Not run");
  });

  it("stopping after a pause clears it", () => {
    const reason = { kind: "rateLimited" as const, message: "slow down" };
    const s = runReducer(
      runReducer(play([started]), {
        type: "finished",
        summary: summary({ stopped: reason }),
      }),
      { type: "stopHere" },
    );
    expect(s.paused).toBeNull();
  });
});

describe("summaryText", () => {
  it("lists only non-zero extras", () => {
    expect(summaryText(summary())).toBe("2 downloaded, 1 already there");
    expect(summaryText(summary({ skipped: 0, failed: 1, notRun: 3 }))).toBe(
      "2 downloaded, 1 failed, 3 not run",
    );
  });
});

describe("chordWarnings", () => {
  it("lists resolved rows SongSelect won't serve", () => {
    const ok = newRow("a");
    const bad = {
      ...newRow("b"),
      song: {
        title: "Blocked",
        slug: "blocked",
        songNumber: "1",
        authors: [],
        defaultKey: "G",
        keyOptions: ["G"],
        chordsProblem: {
          kind: "notAuthorized" as const,
          message: "your SongSelect plan does not include chord charts",
        },
        lyrics: [],
        cachedAt: null,
      },
    };
    expect(chordWarnings([ok, bad])).toEqual([
      {
        number: 2,
        title: "Blocked",
        message: "your SongSelect plan does not include chord charts",
      },
    ]);
  });
});
