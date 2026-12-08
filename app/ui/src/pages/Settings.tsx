// Settings: account and house addresses, voice and the wake word, appearance and mode, updates,
// about. Everything the old plain page did is here (sign-in in the browser with the token fallback,
// addresses, the client certificate thumbprint, pipeline id, speak replies, the wake word with its
// model attribution, updates).

import { type FormEvent, useEffect, useState } from "react";
import { Icon } from "../components/Icon";
import { Cap, StatusWord } from "../components/ui";
import { errorText, inTauri } from "../shell/bridge";
import { shell } from "../shell/commands";
import { type HotkeySlot, type HotkeyStatus, MAX_WAKE_SENSITIVITY, type Settings } from "../shell/types";
import { desk } from "../state/desk";
import { setModePref, useMode, useModePref } from "../state/hooks";
import { loadThemePref, type ModePref, type ThemePref } from "../state/prefs";
import { href } from "../state/route";
import { setHotkeys, useAppInfo, useDesk } from "../state/runtime";
import { setTheme } from "../theme";

const SECTIONS = [
  { id: "account", label: "Account & house" },
  { id: "voice", label: "Voice & wake word" },
  { id: "keys", label: "Hotkeys & notifications" },
  { id: "appearance", label: "Appearance & mode" },
  { id: "updates", label: "Updates" },
  { id: "about", label: "About" },
] as const;

type SectionId = (typeof SECTIONS)[number]["id"];

/** A thumbprint as the shell wants it: 40 hex digits, no spaces or colons. Null when empty. */
export function cleanThumbprint(raw: string): { value: string | null; ok: boolean } {
  const v = raw.replace(/[\s:]/g, "").toUpperCase();
  if (!v) return { value: null, ok: true };
  return { value: v, ok: /^[0-9A-F]{40}$/.test(v) };
}

/** An address is fine when empty or an http(s) URL. */
export function addressOk(raw: string): boolean {
  const v = raw.trim();
  if (!v) return true;
  try {
    const u = new URL(v);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

function Field({
  id,
  label,
  help,
  error,
  children,
}: {
  id: string;
  label: string;
  help?: string;
  error?: string | null;
  children: React.ReactNode;
}) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children}
      {error ? (
        <p className="small tone-bad" id={`${id}-error`}>
          {error}
        </p>
      ) : help ? (
        <p className="small dim" id={`${id}-help`}>
          {help}
        </p>
      ) : null}
    </div>
  );
}

export function AccountSection({ firstRun }: { firstRun?: boolean }) {
  const status = useDesk((s) => s.status);
  const [s, setS] = useState<Settings | null>(null);
  const [home, setHome] = useState("");
  const [away, setAway] = useState("");
  const [cert, setCert] = useState("");
  const [pipeline, setPipeline] = useState("");
  const [token, setToken] = useState("");
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    shell
      .getSettings()
      .then((v) => {
        setS(v);
        setHome(v.addresses[0] ?? "");
        setAway(v.addresses[1] ?? "");
        setCert(v.client_certificate ?? "");
        setPipeline(v.pipeline ?? "");
      })
      .catch((e: unknown) => setNote({ text: errorText(e), bad: true }));
  }, []);

  const thumb = cleanThumbprint(cert);
  const homeOk = addressOk(home);
  const awayOk = addressOk(away);
  const valid = thumb.ok && homeOk && awayOk && (home.trim() !== "" || away.trim() !== "");

  const save = async (): Promise<boolean> => {
    if (!s) return false;
    if (!valid) {
      setNote({ text: "Fix the fields marked above first.", bad: true });
      return false;
    }
    const next: Settings = {
      ...s,
      addresses: [home, away].map((v) => v.trim()).filter(Boolean),
      client_certificate: thumb.value,
      pipeline: pipeline.trim() || null,
    };
    await shell.saveSettings(next);
    setS(next);
    return true;
  };

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setNote({ text: errorText(e), bad: true });
    } finally {
      setBusy(false);
    }
  };

  const onSave = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      if (await save()) setNote({ text: "Saved. Reconnecting with the new settings." });
    });
  };

  const signedIn =
    status === "connected" ||
    status === "connecting" ||
    status === "unreachable" ||
    status === "certificate_refused";

  return (
    <form className="settings-form" onSubmit={onSave} noValidate>
      {firstRun ? null : (
        <div className="panel account-row">
          <span className="avatar" aria-hidden="true">
            <Icon name="user" size={16} />
          </span>
          <div>
            <b>{signedIn ? "Signed in" : "Not signed in"}</b>
            <div className="small dim">
              The sign-in is kept in Windows Credential Manager, never in a file.
            </div>
          </div>
          {signedIn ? (
            <button type="button" className="btn" disabled={busy} onClick={() => run(() => shell.signOut())}>
              Sign out
            </button>
          ) : null}
        </div>
      )}
      <h3 className="cap tick">House addresses</h3>
      <Field
        id="addr-home"
        label="At home"
        help="Home Assistant on your own network, for example http://192.0.2.10:8123. Tried first."
        error={homeOk ? null : "That isn't a web address. Start it with http:// or https://."}
      >
        <input
          id="addr-home"
          type="url"
          inputMode="url"
          value={home}
          onChange={(e) => setHome(e.target.value)}
          placeholder="http://homeassistant.local:8123"
          aria-invalid={!homeOk}
        />
      </Field>
      <Field
        id="addr-away"
        label="Away (optional)"
        help="Your house's public address through the tunnel. Tried when the home one doesn't answer."
        error={awayOk ? null : "That isn't a web address. Start it with https://."}
      >
        <input
          id="addr-away"
          type="url"
          inputMode="url"
          value={away}
          onChange={(e) => setAway(e.target.value)}
          placeholder="https://ha.example.org"
          aria-invalid={!awayOk}
        />
      </Field>
      <h3 className="cap tick">Certificate for away</h3>
      <Field
        id="cert"
        label="Client certificate thumbprint (away only)"
        help="40 hex digits, from the certificate in your Windows store (Current user › Personal). The key never leaves the store."
        error={thumb.ok ? null : "A thumbprint is 40 hex digits (0 to 9, A to F)."}
      >
        <input
          id="cert"
          type="text"
          className="mono"
          value={cert}
          onChange={(e) => setCert(e.target.value)}
          placeholder="40 hex digits"
          spellCheck={false}
          autoComplete="off"
          aria-invalid={!thumb.ok}
        />
      </Field>
      <h3 className="cap tick">Assistant</h3>
      <Field
        id="pipeline"
        label="Pipeline id (optional)"
        help="Leave empty to use your preferred Assist pipeline in Home Assistant."
      >
        <input
          id="pipeline"
          type="text"
          className="mono"
          value={pipeline}
          onChange={(e) => setPipeline(e.target.value)}
          placeholder="Your preferred pipeline"
          spellCheck={false}
        />
      </Field>
      <div className="row">
        <button type="submit" className="btn" disabled={busy || !s}>
          Save
        </button>
        <button
          type="button"
          className="btn pri"
          disabled={busy || !s}
          onClick={() =>
            run(async () => {
              if (!(await save())) return;
              setNote({ text: "Finish signing in in your browser." });
              await shell.signIn();
              setNote({ text: "Signed in." });
            })
          }
        >
          <Icon name="external" size={15} />
          Sign in in the browser
        </button>
      </div>
      <details className="token">
        <summary>No browser on this PC?</summary>
        <Field
          id="token"
          label="Long-lived token"
          help="Make one in Home Assistant under your profile › Security. It is stored in Windows Credential Manager."
        >
          <input
            id="token"
            type="password"
            autoComplete="off"
            value={token}
            onChange={(e) => setToken(e.target.value)}
          />
        </Field>
        <button
          type="button"
          className="btn"
          disabled={busy || !token}
          onClick={() =>
            run(async () => {
              if (!(await save())) return;
              await shell.signInWithToken(token);
              setToken("");
              setNote({ text: "Signed in with the token." });
            })
          }
        >
          Sign in with the token
        </button>
      </details>
      {note ? (
        <p className={`small ${note.bad ? "tone-bad" : ""}`} role={note.bad ? "alert" : "status"}>
          {note.text}
        </p>
      ) : null}
    </form>
  );
}

/** "Ctrl+Alt+J" as the keys read: "Ctrl Alt J". */
export function keysWords(k: string | null): string {
  return k ? k.replace(/\+/g, " ") : "off";
}

/** The two global hotkeys (D40) and a test toast (D45). */
export function KeysSection() {
  const [h, setH] = useState<HotkeyStatus | null>(null);
  const [summon, setSummon] = useState("");
  const [talk, setTalk] = useState("");
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const dnd = useDesk((s) => s.doNotDisturb);
  useEffect(() => {
    shell.getHotkeys().then(
      (got) => {
        setH(got);
        setSummon(got.summon.keys ?? "");
        setTalk(got.talk.keys ?? "");
      },
      (e: unknown) => setNote({ text: errorText(e), bad: true }),
    );
  }, []);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const got = await shell.setHotkeys(summon.trim() || null, talk.trim() || null);
      setH(got);
      setHotkeys(got);
      const held = [got.summon, got.talk].some((slot) => slot.keys && !slot.registered);
      setNote(
        held
          ? { text: "Saved, but another app holds one of these keys. Pick another.", bad: true }
          : { text: "Saved." },
      );
    } catch (err) {
      setNote({ text: errorText(err), bad: true });
    }
  };
  const slotHelp = (slot: HotkeySlot | undefined, what: string) =>
    slot?.keys && !slot.registered ? `Another app holds ${keysWords(slot.keys)}. ${what}` : what;
  return (
    <div className="settings-form">
      <form onSubmit={save} autoComplete="off">
        <Field
          id="hk-summon"
          label="Summon bar"
          help={slotHelp(
            h?.summon,
            "Opens the bar over any app: ask, jump to a page, or hold Space to talk. Empty turns it off.",
          )}
        >
          <input
            id="hk-summon"
            type="text"
            value={summon}
            onChange={(e) => setSummon(e.target.value)}
            placeholder="Ctrl+Alt+J"
          />
        </Field>
        <Field
          id="hk-talk"
          label="Push to talk"
          help={slotHelp(
            h?.talk,
            "Press to talk, press again to send, press while Jarvis speaks to stop him. Empty turns it off.",
          )}
        >
          <input
            id="hk-talk"
            type="text"
            value={talk}
            onChange={(e) => setTalk(e.target.value)}
            placeholder="Ctrl+Alt+Space"
          />
        </Field>
        <p className="small dim">Each needs Ctrl, Alt, Shift or the Windows key, and the two must differ.</p>
        <button type="submit" className="btn pri">
          Save hotkeys
        </button>
        {note ? (
          <p className={`small ${note.bad ? "tone-bad" : ""}`} role={note.bad ? "alert" : "status"}>
            {note.text}
          </p>
        ) : null}
      </form>
      <h3 className="cap tick">Notifications</h3>
      <p className="small dim">
        Jarvis tells you when an approval waits, an upgrade is ready or a long job ends. While Windows says
        you are busy{dnd ? ", or do not disturb is on," : ""} they wait and arrive afterwards.
      </p>
      <div className="row">
        <button
          type="button"
          className="btn"
          onClick={async () => {
            try {
              const got = await shell.toastTest();
              setToast(
                got === "shown"
                  ? "Sent. It should be in the corner of the screen now."
                  : got === "held"
                    ? "Held: Windows says you are busy, or do not disturb is on. It arrives afterwards."
                    : "Windows did not show it. Check that notifications are on for Jarvis Desk.",
              );
            } catch (err) {
              setToast(errorText(err));
            }
          }}
        >
          Send a test notification
        </button>
      </div>
      {toast ? (
        <p className="small" role="status">
          {toast}
        </p>
      ) : null}
    </div>
  );
}

export function VoiceSection() {
  const { talkHotkey: hotkey, attribution } = useAppInfo();
  const [s, setS] = useState<Settings | null>(null);
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    shell.getSettings().then(setS, (e: unknown) => setNote({ text: errorText(e), bad: true }));
  }, []);
  const update = async (patch: Partial<Settings>) => {
    if (!s) return;
    const next = { ...s, ...patch };
    setS(next);
    try {
      await shell.saveSettings(next);
      setNote({ text: "Saved." });
    } catch (e) {
      setNote({ text: errorText(e), bad: true });
    }
  };
  if (!s) return <p className="loading">Reading the settings…</p>;
  return (
    <div className="settings-form">
      <h3 className="cap tick">Talking</h3>
      <p>
        Push to talk: <kbd>{hotkey ? keysWords(hotkey) : "off"}</kbd>{" "}
        <span className="small dim">
          {hotkey
            ? "Press to talk, press again to send, press while Jarvis speaks to stop him."
            : "No hotkey: another app holds it, or it is switched off. The Talk button still works."}
        </span>
      </p>
      <label className="check">
        <input
          type="checkbox"
          checked={s.speak_replies}
          onChange={(e) => void update({ speak_replies: e.target.checked })}
        />
        Speak replies (otherwise they only show here)
      </label>
      <h3 className="cap tick">Wake word</h3>
      <label className="check">
        <input
          type="checkbox"
          checked={s.wake_word}
          disabled={busy}
          onChange={async (e) => {
            const on = e.target.checked;
            setBusy(true);
            setNote({
              text: on
                ? "Turning the wake word on (the first time downloads its models)…"
                : "Turning it off…",
            });
            try {
              await shell.setWakeWord(on);
              setS({ ...s, wake_word: on });
              desk.dispatch({ type: "wake", wake: on ? "listening" : "off" });
              setNote({ text: on ? 'Wake word on. Say "Hey Jarvis".' : "Wake word off." });
            } catch (err) {
              setNote({ text: errorText(err), bad: true });
            } finally {
              setBusy(false);
            }
          }}
        />
        "Hey Jarvis" on this PC. It listens here, and nothing leaves the PC until it hears it.
      </label>
      <Field
        id="wake-sens"
        label={`Sensitivity: ${Math.round((s.wake_sensitivity / MAX_WAKE_SENSITIVITY) * 100)}%`}
        help="Higher wakes more easily, and more often by mistake."
      >
        <input
          id="wake-sens"
          type="range"
          min={0.1}
          max={MAX_WAKE_SENSITIVITY}
          step={0.05}
          value={s.wake_sensitivity}
          onChange={(e) => setS({ ...s, wake_sensitivity: Number(e.target.value) })}
          onPointerUp={() => void update({ wake_sensitivity: s.wake_sensitivity })}
          onKeyUp={() => void update({ wake_sensitivity: s.wake_sensitivity })}
        />
      </Field>
      {attribution ? <p className="small dim attribution">{attribution}</p> : null}
      {note ? (
        <p className={`small ${note.bad ? "tone-bad" : ""}`} role={note.bad ? "alert" : "status"}>
          {note.text}
        </p>
      ) : null}
    </div>
  );
}

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { v: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <fieldset className="segmented">
      <legend className="visually-hidden">{label}</legend>
      {options.map((o) => (
        <label key={o.v} className={value === o.v ? "on" : ""}>
          <input
            type="radio"
            name={label}
            value={o.v}
            checked={value === o.v}
            onChange={() => onChange(o.v)}
          />
          {o.label}
        </label>
      ))}
    </fieldset>
  );
}

export function AppearanceSection() {
  const pref = useModePref();
  const { mode, who } = useMode();
  const [theme, setThemeState] = useState<ThemePref>(loadThemePref);
  return (
    <div className="settings-form">
      <h3 className="cap tick">Mode</h3>
      <Segmented<ModePref>
        label="Mode"
        value={pref}
        options={[
          { v: "auto", label: "Automatic" },
          { v: "full", label: "Full" },
          { v: "simple", label: "Simple" },
        ]}
        onChange={setModePref}
      />
      <p className="small dim">
        Simple mode is the orb, an ask bar, a few tiles and your own approvals. Automatic picks full for the
        owner and simple for everyone else
        {who ? ` (that is ${who.is_owner ? "full" : "simple"} for you)` : ""}. Showing: {mode}.
      </p>
      <h3 className="cap tick">Theme</h3>
      <Segmented<ThemePref>
        label="Theme"
        value={theme}
        options={[
          { v: "dark", label: "Dark" },
          { v: "light", label: "Daylight" },
          { v: "auto", label: "Follow Windows" },
        ]}
        onChange={(v) => {
          setThemeState(v);
          setTheme(v);
        }}
      />
    </div>
  );
}

const UPDATE_WORDS: Record<string, string> = {
  checking: "Checking for updates…",
  up_to_date: "Jarvis Desk is up to date.",
};

export function UpdatesSection() {
  const { version } = useAppInfo();
  const update = useDesk((s) => s.update);
  return (
    <div className="settings-form">
      <p>
        Jarvis Desk <span className="mono">{version || "?"}</span>
      </p>
      <p className="small dim">
        Updates are signed, checked when the app starts, and installed only when you say.
      </p>
      <div className="row">
        <button type="button" className="btn" onClick={() => void shell.checkForUpdate()}>
          <Icon name="refresh" size={15} />
          Check for updates
        </button>
        {update?.kind === "available" ? (
          <button type="button" className="btn pri" onClick={() => void shell.installUpdate()}>
            Install {update.version} and restart
          </button>
        ) : null}
      </div>
      {update ? (
        <p className="small" role="status">
          {update.kind === "available"
            ? `Version ${update.version} is ready.`
            : update.kind === "installing"
              ? `Installing ${update.version}. Jarvis Desk will restart.`
              : update.kind === "failed"
                ? `Update check failed: ${update.message}`
                : UPDATE_WORDS[update.kind]}
        </p>
      ) : null}
    </div>
  );
}

function AboutSection() {
  const { version, attribution } = useAppInfo();
  return (
    <div className="settings-form">
      <p>
        Jarvis Desk <span className="mono">{version || "?"}</span>
      </p>
      <p className="small">
        Everything goes through Home Assistant as you: voice through Assist, and Jarvis's pages through Home
        Assistant's ingress. This window never talks to Jarvis's core directly.
      </p>
      <p className="small dim">
        {inTauri() ? "Running in the app." : "Running in a browser with sample data. Nothing here is real."}
      </p>
      {attribution ? <p className="small dim attribution">{attribution}</p> : null}
    </div>
  );
}

export function SettingsPage({ section }: { section: string | null }) {
  const current: SectionId = (SECTIONS.find((s) => s.id === section)?.id ?? "account") as SectionId;
  const status = useDesk((s) => s.status);
  return (
    <div className="settings">
      <nav className="settings-nav" aria-label="Settings">
        <Cap className="dim">Settings</Cap>
        {SECTIONS.map((s) => (
          <a
            key={s.id}
            className={`nav ${current === s.id ? "on" : ""}`}
            href={href("settings", s.id)}
            aria-current={current === s.id ? "page" : undefined}
          >
            {s.label}
          </a>
        ))}
      </nav>
      <div className="settings-body">
        <h1>{SECTIONS.find((s) => s.id === current)?.label}</h1>
        {current === "account" ? (
          <>
            <p className="dim">Who you are signed in as, and how Jarvis Desk reaches your house.</p>
            {status === "certificate_refused" ? (
              <p>
                <StatusWord tone="warn">
                  The tunnel refused this PC's certificate. Check the thumbprint below.
                </StatusWord>
              </p>
            ) : null}
            <AccountSection />
          </>
        ) : current === "voice" ? (
          <VoiceSection />
        ) : current === "keys" ? (
          <KeysSection />
        ) : current === "appearance" ? (
          <AppearanceSection />
        ) : current === "updates" ? (
          <UpdatesSection />
        ) : (
          <AboutSection />
        )}
      </div>
    </div>
  );
}
