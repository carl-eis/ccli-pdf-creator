import type { Theme } from "../settings";
import type { SessionState } from "../useSession";
import { ThemeToggle } from "./Controls";

export type View = "setlist" | "saved" | "logs";

const VIEWS: { value: View; label: string }[] = [
  { value: "setlist", label: "Set List" },
  { value: "saved", label: "Saved Lists" },
  { value: "logs", label: "Logs" },
];

interface Props {
  state: SessionState;
  loggingIn: boolean;
  onLogin: () => void;
  onLogout: () => void;
  theme: Theme;
  onToggleTheme: () => void;
  /** Logging out mid-run would strand the download. */
  logoutDisabled: boolean;
  view: View;
  onView: (v: View) => void;
}

/** The top bar: navigation and the SongSelect session. */
export function SessionBar({
  state,
  loggingIn,
  onLogin,
  onLogout,
  theme,
  onToggleTheme,
  logoutDisabled,
  view,
  onView,
}: Props) {
  const signedIn = state.status === "signedIn";
  return (
    <section
      className={`session-bar${signedIn ? "" : " signed-out"}`}
      aria-label="SongSelect session"
    >
      <nav className="tabs" aria-label="Views">
        {VIEWS.map((v) => (
          <button
            key={v.value}
            className={`tab${view === v.value ? " on" : ""}`}
            aria-current={view === v.value ? "page" : undefined}
            onClick={() => onView(v.value)}
          >
            {v.label}
          </button>
        ))}
      </nav>
      <div className="spacer" />
      <div className="session-dot" />
      {signedIn ? (
        <>
          <span>
            Signed in to SongSelect
            {state.info.personName && (
              <>
                {" "}
                as <strong>{state.info.personName}</strong>
              </>
            )}
          </span>
          {state.info.orgName && (
            <span className="muted">{state.info.orgName}</span>
          )}
        </>
      ) : (
        <span>
          {state.status === "checking"
            ? "Checking SongSelect sign-in…"
            : loggingIn
              ? "Finish signing in in the SongSelect window."
              : "Signed out of SongSelect"}
        </span>
      )}
      <ThemeToggle theme={theme} onToggle={onToggleTheme} />
      {signedIn ? (
        <button
          className="btn btn-ghost"
          onClick={onLogout}
          disabled={logoutDisabled}
        >
          Log out
        </button>
      ) : (
        state.status !== "checking" && (
          <button className="btn btn-ghost" onClick={onLogin}>
            Sign in
          </button>
        )
      )}
    </section>
  );
}
