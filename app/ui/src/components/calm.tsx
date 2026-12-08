// The calm pieces every owner page is made of (contract 4.6): a headline in Jarvis's voice, rows
// that are a title plus one line, "Technical details" closed by default, a drawer for detail on
// demand, and a segmented switch. Detail lives behind a click, never on the first screen.

import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Icon } from "./Icon";

/** The page's one line, in Jarvis's voice. The page title is for assistive tech only. */
export function Headline({ title, children }: { title: string; children: ReactNode }) {
  return (
    <header className="calm-head">
      <h1 className="visually-hidden">{title}</h1>
      <p className="calm-line voice">{children}</p>
    </header>
  );
}

/** A closed-by-default disclosure ("Technical details", "Breakdown"). */
export function Disclosure({
  label,
  children,
  open: initial = false,
}: {
  label: string;
  children: ReactNode;
  open?: boolean;
}) {
  const [open, setOpen] = useState(initial);
  const id = useId();
  return (
    <div className={`disc ${open ? "open" : ""}`}>
      <button
        type="button"
        className="disc-btn"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <Icon name="chevron" size={14} stroke={2} className="disc-chev" />
        {label}
      </button>
      {open ? (
        <div id={id} className="disc-body">
          {children}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Detail on demand: a panel that slides in from the right over the page. Esc or the close button
 * shuts it, and focus goes back where it came from.
 */
export function Drawer({
  label,
  onClose,
  children,
  head,
}: {
  label: string;
  onClose: () => void;
  children: ReactNode;
  head?: ReactNode;
}) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    close.current?.focus();
    return () => before?.focus?.();
  }, []);
  return (
    <aside
      className="drawer"
      role="dialog"
      aria-label={label}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="drawer-head">
        <div className="drawer-title">{head}</div>
        <button ref={close} type="button" className="btn ghost icon-btn" aria-label="Close" onClick={onClose}>
          <Icon name="cross" size={16} />
        </button>
      </div>
      <div className="drawer-body">{children}</div>
    </aside>
  );
}

/** A small segmented switch (All · Problems · …). */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { id: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <fieldset className="seg">
      <legend className="visually-hidden">{label}</legend>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          className={`seg-btn ${value === o.id ? "on" : ""}`}
          aria-pressed={value === o.id}
          onClick={() => onChange(o.id)}
        >
          {o.label}
        </button>
      ))}
    </fieldset>
  );
}

/** "Show all (13)": lists show a few rows, the rest behind one click. */
export function useShowAll<T>(items: readonly T[], few: number): { shown: readonly T[]; more: ReactNode } {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, few);
  const more =
    items.length > few ? (
      <button type="button" className="link-btn" onClick={() => setAll(!all)}>
        {all ? "Show fewer" : `Show all (${items.length})`}
      </button>
    ) : null;
  return { shown, more };
}
