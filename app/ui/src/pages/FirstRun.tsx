// First run: no address yet. One card: where the house is, then sign in.

import { ConnectionChip, WindowControls, Wordmark } from "../components/Chrome";
import { Cap } from "../components/ui";
import { AccountSection } from "./Settings";

export function FirstRun() {
  return (
    <div className="app first-run">
      <header className="topbar" data-tauri-drag-region>
        <Wordmark />
        <ConnectionChip />
        <span className="topbar-mid" data-tauri-drag-region />
        <WindowControls />
      </header>
      <main id="main-content" className="first-run-body">
        <Cap className="dim center">Set up Jarvis Desk · about three minutes</Cap>
        <h1 className="center">Where is your house?</h1>
        <ol className="stepper first-steps" aria-label="Steps">
          <li className="now" aria-current="step">
            <span className="step-dot" aria-hidden="true">
              1
            </span>
            <span className="small">Find your house</span>
          </li>
          <li>
            <span className="step-dot" aria-hidden="true">
              2
            </span>
            <span className="small">Sign in</span>
          </li>
          <li>
            <span className="step-dot" aria-hidden="true">
              3
            </span>
            <span className="small">Talk</span>
          </li>
        </ol>
        <div className="panel first-card">
          <p>
            Type your Home Assistant address, then sign in with your own Home Assistant account in your
            browser. Away from home, the tunnel also needs this PC's certificate; you can add that later.
          </p>
          <AccountSection firstRun />
          <p className="small dim">You can change all of this later in Settings.</p>
        </div>
      </main>
    </div>
  );
}
