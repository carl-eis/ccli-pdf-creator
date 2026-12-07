// SongSelect login state, kept in sync with the hidden session window.
import { listen } from "@tauri-apps/api/event";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, errorMessage, isApiError, type SessionInfo } from "./api";

export type SessionState =
  | { status: "checking" }
  | { status: "signedIn"; info: SessionInfo }
  | { status: "signedOut"; expired: boolean }
  | { status: "error"; message: string };

interface PageEvent {
  finished: boolean;
  onSongselect: boolean;
}

export function useSession() {
  const [state, setState] = useState<SessionState>({ status: "checking" });
  const [loggingIn, setLoggingIn] = useState(false);
  const loggingInRef = useRef(false);
  const checking = useRef(false);

  const onInfo = useCallback((info: SessionInfo) => {
    if (info.signedIn) {
      setState({ status: "signedIn", info });
      if (loggingInRef.current) {
        loggingInRef.current = false;
        setLoggingIn(false);
        void api.sessionHide();
      }
    } else {
      setState((s) => ({
        status: "signedOut",
        expired: s.status === "signedOut" && s.expired,
      }));
    }
  }, []);

  const onError = useCallback((e: unknown) => {
    if (isApiError(e) && e.kind === "sessionExpired") {
      setState({ status: "signedOut", expired: true });
    } else {
      setState({ status: "error", message: errorMessage(e) });
    }
  }, []);

  const check = useCallback((): Promise<void> => {
    if (checking.current) return Promise.resolve();
    checking.current = true;
    return api
      .sessionState()
      .then(onInfo, onError)
      .finally(() => {
        checking.current = false;
      });
  }, [onInfo, onError]);

  useEffect(() => {
    void check();
    // Re-check whenever a SongSelect page finishes loading in the session
    // window: after signing in, signing out, or the app's first page load.
    const unlisten = listen<PageEvent>("session-page", (e) => {
      if (e.payload.finished && e.payload.onSongselect) void check();
    });
    return () => {
      unlisten.then((f) => f()).catch(() => {});
    };
  }, [check]);

  const login = useCallback(async () => {
    loggingInRef.current = true;
    setLoggingIn(true);
    try {
      await api.sessionLogin();
    } catch (e) {
      setState({ status: "error", message: errorMessage(e) });
    }
  }, []);

  const logout = useCallback(async () => {
    setState({ status: "checking" });
    try {
      await api.sessionLogout();
    } catch (e) {
      setState({ status: "error", message: errorMessage(e) });
    }
  }, []);

  /** Another call found the session gone: show the expired prompt. */
  const markExpired = useCallback(() => {
    setState({ status: "signedOut", expired: true });
  }, []);

  return { state, loggingIn, check, login, logout, markExpired };
}
