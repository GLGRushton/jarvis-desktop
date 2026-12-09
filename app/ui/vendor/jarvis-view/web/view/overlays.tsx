// The parts the core draws itself, never a plugin (plugin-ui.md 4.2 A5, A6; 4.3): the toast with
// its undo, the confirm, and the sheet or page that holds a sub-view.

import type { ComponentChildren } from "preact";
import { useEffect, useRef } from "preact/hooks";
import type { Confirm } from "../../contracts/controls.ts";
import { useRender } from "./context.ts";
import type { SheetAt } from "./types.ts";

/** A5: a write's result stays 8 s when it can be undone, 4 s when it cannot. */
export const TOAST_MS = { undo: 8000, plain: 4000 } as const;
export const FAILED_TEXT = "That did not work. Try again.";

export function Toast(props: { text: string; onUndo?: (() => void) | undefined }) {
  return (
    <div class="jv-toast" role="status">
      <span>{props.text}</span>
      {props.onUndo === undefined ? null : (
        <button type="button" class="jv-hit jv-toast-undo" onClick={props.onUndo}>
          Undo
        </button>
      )}
    </div>
  );
}

const FOCUSABLE =
  "button:not([disabled]), input:not([disabled]), select, textarea, summary, a[href]";

/**
 * A modal layer takes focus on its first control, keeps Tab inside itself, and gives focus back to
 * whatever opened it when it closes (WCAG 2.4.3).
 */
function useFirstFocus() {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const opener = document.activeElement;
    box.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus();
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);
  return box;
}

/** Tab from the last control goes to the first, Shift+Tab from the first to the last. */
export function trapTab(e: KeyboardEvent, box: HTMLElement | null): void {
  if (e.key !== "Tab" || box === null) return;
  const all = [...box.querySelectorAll<HTMLElement>(FOCUSABLE)];
  const first = all[0];
  const last = all[all.length - 1];
  if (first === undefined || last === undefined) return;
  const at = document.activeElement;
  if (e.shiftKey && (at === first || !box.contains(at))) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && (at === last || !box.contains(at))) {
    e.preventDefault();
    first.focus();
  }
}

export function ConfirmDialog(props: { confirm: Confirm; onAnswer: (yes: boolean) => void }) {
  const c = props.confirm;
  const box = useFirstFocus();
  return (
    <div class="jv-scrim">
      <div
        class="jv-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-label={c.text}
        ref={box}
        onKeyDown={(e) => {
          if (e.key === "Escape") props.onAnswer(false);
          else trapTab(e, box.current);
        }}
      >
        <p class="jv-dialog-text">{c.text}</p>
        <div class="jv-actions">
          <button
            type="button"
            class="jv-hit jv-btn jv-btn-secondary"
            onClick={() => props.onAnswer(false)}
          >
            {c.no ?? "Cancel"}
          </button>
          <button
            type="button"
            class="jv-hit jv-btn jv-btn-primary"
            onClick={() => props.onAnswer(true)}
          >
            {c.yes}
          </button>
        </div>
      </div>
    </div>
  );
}

/** The scrim's and the layer's classes: a page, a bottom sheet, or a side sheet from 900 px. */
export function layerClass(present: "sheet" | "page", at: SheetAt): [string, string] {
  if (present === "page") return ["jv-page-wrap", "jv-page"];
  return at === "side"
    ? ["jv-scrim jv-scrim-side", "jv-sheet jv-sheet-side"]
    : ["jv-scrim", "jv-sheet"];
}

/**
 * A6: a sheet (on a phone at the bottom, on a wide screen docked to the right over the panel, as
 * plugin-ui.md 4.2 says) or a whole page. Escape, or its close button, closes it.
 */
export function Layer(props: {
  present: "sheet" | "page";
  label: string;
  onClose: () => void;
  children: ComponentChildren;
}) {
  const box = useFirstFocus();
  const [scrim, layer] = layerClass(props.present, useRender().sheet);
  const bottom = layer === "jv-sheet";
  return (
    <div class={scrim}>
      <div
        class={layer}
        role="dialog"
        aria-modal="true"
        aria-label={props.label}
        ref={box}
        onKeyDown={(e) => {
          if (e.key === "Escape") props.onClose();
          else trapTab(e, box.current);
        }}
      >
        {bottom ? <span class="jv-grab" aria-hidden="true" /> : null}
        {props.children}
      </div>
    </div>
  );
}
