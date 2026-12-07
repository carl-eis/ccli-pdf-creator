// Runs the Rust batch and tracks its progress. "Continue" and "Retry failed"
// re-run the same setlist: files already on disk are skipped, so only the
// missing ones are requested again.
import { useCallback, useReducer, useRef, useState } from "react";
import {
  api,
  errorMessage,
  type ChartOptions,
  type OutputSpec,
  type SetlistRowDto,
} from "./api";
import { INITIAL_RUN, runReducer, type RunState } from "./run";

export interface RunRequest {
  rows: SetlistRowDto[];
  output: OutputSpec;
  defaults: ChartOptions;
}

export function useDownload(onFinished?: (run: RunState) => void) {
  const [run, dispatch] = useReducer(runReducer, INITIAL_RUN);
  const [visible, setVisible] = useState(false);
  const last = useRef<RunRequest | null>(null);
  const running = visible && run.phase === "running";

  const start = useCallback(
    async (req: RunRequest) => {
      last.current = req;
      dispatch({ type: "start" });
      setVisible(true);
      // Track the state locally too, so `onFinished` sees the final items.
      let state = runReducer(INITIAL_RUN, { type: "start" });
      const step = (a: Parameters<typeof runReducer>[1]) => {
        state = runReducer(state, a);
        dispatch(a);
      };
      try {
        const summary = await api.downloadSetlist(
          req.rows,
          req.output,
          req.defaults,
          (event) => step({ type: "event", event }),
        );
        step({ type: "finished", summary });
      } catch (e) {
        step({ type: "failed", error: errorMessage(e) });
      }
      onFinished?.(state);
    },
    [onFinished],
  );

  /** Run the last setlist again (continue after a pause, or retry failures). */
  const again = useCallback(() => {
    if (last.current) void start(last.current);
  }, [start]);

  const cancel = useCallback(() => {
    dispatch({ type: "cancelling" });
    void api.cancelDownload();
  }, []);

  const dismiss = useCallback(() => setVisible(false), []);

  /** Give up on a paused run; it stays on screen as finished. */
  const stopHere = useCallback(() => dispatch({ type: "stopHere" }), []);

  return { run, visible, running, start, again, cancel, dismiss, stopHere };
}
