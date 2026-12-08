// Connection and trust states on the Home stage: each says what happened, in words, and offers one
// way forward (prototype board "Connection and trust states").

import { useState } from "react";
import { errorText } from "../shell/bridge";
import { shell } from "../shell/commands";
import type { Status } from "../shell/types";
import { navigate } from "../state/route";
import { Icon } from "./Icon";

/** Reconnect now: saving the same settings makes the shell restart its connection. */
export async function retryConnection(): Promise<void> {
  const s = await shell.getSettings();
  await shell.saveSettings(s);
}

export function TrustCard({ status }: { status: Status }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const run = async (fn: () => Promise<void>, doing: string) => {
    setBusy(true);
    setNote(doing);
    try {
      await fn();
      setNote(null);
    } catch (e) {
      setNote(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (status === "signed_out") {
    return (
      <div className="trust panel" role="alert">
        <div className="cap tone-warn">Signed out</div>
        <h2>Your Home Assistant sign-in has expired</h2>
        <p>Voice, approvals and history are paused until you sign in. Nothing on this PC was deleted.</p>
        <div className="row">
          <button
            type="button"
            className="btn pri"
            disabled={busy}
            onClick={() => run(() => shell.signIn(), "Finish signing in in your browser.")}
          >
            <Icon name="user" size={16} />
            Sign in again
          </button>
        </div>
        <p className="small dim">
          {note ??
            "Opens the house's sign-in page in your browser. No browser on this PC? Use a token in Settings."}
        </p>
      </div>
    );
  }
  if (status === "unreachable") {
    return (
      <div className="trust panel" role="alert">
        <div className="cap tone-bad">No connection</div>
        <h2>Can't reach the house</h2>
        <p>
          Home Assistant isn't answering at the addresses in Settings. Jarvis Desk keeps trying by itself, and
          the satellites in the house still work.
        </p>
        <div className="row">
          <button
            type="button"
            className="btn pri"
            disabled={busy}
            onClick={() => run(retryConnection, "Trying now…")}
          >
            <Icon name="refresh" size={16} />
            Retry now
          </button>
        </div>
        {note ? <p className="small dim">{note}</p> : null}
      </div>
    );
  }
  if (status === "certificate_refused") {
    return (
      <div className="trust panel" role="alert">
        <div className="cap tone-warn">Away · refused</div>
        <h2>The house turned this PC away</h2>
        <p>
          Away from home, the tunnel asks every device for its certificate, and it refused this one (or found
          none). At home on the house's network none is needed.
        </p>
        <div className="row">
          <button type="button" className="btn pri" onClick={() => navigate("/settings/account")}>
            <Icon name="key" size={16} />
            Check the certificate
          </button>
        </div>
        <p className="small dim">
          The certificate stays in your Windows certificate store. Its key never leaves it.
        </p>
      </div>
    );
  }
  return null;
}
