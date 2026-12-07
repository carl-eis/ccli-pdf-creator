import type { SessionState } from "../useSession";

interface Props {
  state: SessionState;
  loggingIn: boolean;
  onLogin: () => void;
  onLogout: () => void;
  onRetry: () => void;
}

export function SessionBar({
  state,
  loggingIn,
  onLogin,
  onLogout,
  onRetry,
}: Props) {
  return (
    <section
      className={`session-bar session-${state.status}`}
      aria-label="SongSelect session"
    >
      {state.status === "checking" && <span>Checking SongSelect login…</span>}

      {state.status === "signedIn" && (
        <>
          <span>
            Signed in to SongSelect
            {state.info.personName && <> as {state.info.personName}</>}
            {state.info.orgName && <> ({state.info.orgName})</>}
            {state.info.subscriptionLevel && (
              <span className="muted"> · {state.info.subscriptionLevel}</span>
            )}
          </span>
          <button onClick={onLogout}>Log out</button>
        </>
      )}

      {state.status === "signedOut" && (
        <>
          <span>
            {state.expired
              ? "Your SongSelect session has expired. Log in again to continue."
              : "Not signed in to SongSelect."}
            {loggingIn && (
              <span className="muted">
                {" "}
                Finish signing in in the SongSelect window.
              </span>
            )}
          </span>
          <button className="primary" onClick={onLogin}>
            Log in
          </button>
        </>
      )}

      {state.status === "error" && (
        <>
          <span>Could not check the login: {state.message}</span>
          <button onClick={onRetry}>Retry</button>
          <button onClick={onLogin}>Open SongSelect</button>
        </>
      )}
    </section>
  );
}
