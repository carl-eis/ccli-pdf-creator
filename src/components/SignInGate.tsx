import type { Theme } from "../settings";
import type { SessionState } from "../useSession";
import { ThemeToggle } from "./Controls";

interface Props {
  state: SessionState;
  loggingIn: boolean;
  onLogin: () => void;
  onRetry: () => void;
  theme: Theme;
  onToggleTheme: () => void;
}

const STEPS = [
  [
    "01",
    "Build the setlist",
    "Song names or CCLI numbers, with the keys you need.",
  ],
  [
    "02",
    "Confirm matches",
    "When a name matches more than one song, pick the right one.",
  ],
  ["03", "Download", "Charts save one at a time, numbered in setlist order."],
] as const;

/** Shown instead of the app until SongSelect says we're signed in. */
export function SignInGate({
  state,
  loggingIn,
  onLogin,
  onRetry,
  theme,
  onToggleTheme,
}: Props) {
  const expired = state.status === "signedOut" && state.expired;
  return (
    <div className="gate">
      <div className="gate-theme">
        <ThemeToggle theme={theme} onToggle={onToggleTheme} />
      </div>
      <section className="gate-intro" aria-label="Sign in">
        <div className="kicker">SongSelect account</div>
        <h1>
          {expired
            ? "Your SongSelect session ended"
            : "Sign in to SongSelect to download charts"}
        </h1>
        <p className="lead">
          You sign in on SongSelect's own page. CCLI Downloader keeps the
          session for next time and never sees your password.
        </p>
        {state.status === "error" && (
          <p className="ink" role="alert">
            Couldn't check your sign-in: {state.message}
          </p>
        )}
        <div className="gate-actions">
          <button className="btn btn-primary btn-large" onClick={onLogin}>
            Open SongSelect sign-in
          </button>
          {state.status === "error" && (
            <button className="btn btn-secondary btn-large" onClick={onRetry}>
              Try again
            </button>
          )}
        </div>
        {loggingIn ? (
          <p className="gate-note">
            Finish signing in in the SongSelect window. This page moves on by
            itself.
          </p>
        ) : (
          <p className="gate-note">
            Your SongSelect plan needs to include chord sheets.
          </p>
        )}
      </section>
      <ol className="gate-steps">
        {STEPS.map(([n, t, d]) => (
          <li key={n} className="gate-step">
            <span className="n">{n}</span>
            <span className="t">{t}</span>
            <span className="d">{d}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}
