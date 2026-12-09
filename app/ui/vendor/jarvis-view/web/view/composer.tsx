// A4: the add field. Its preview comes from the plugin's `ui` tool, debounced 250 ms; its
// suggestions appear only while the field has focus (the calm rules).

import { useEffect, useState } from "preact/hooks";
import type { ComposerPreview } from "../../contracts/tile.ts";
import type { ComposerNode } from "../../contracts/view.ts";
import { Icon } from "../icons/index.ts";
import { useRender } from "./context.ts";
import { ChipTap } from "./controls.tsx";

export const PREVIEW_DEBOUNCE_MS = 250;

function usePreview(tool: string | undefined, text: string): ComposerPreview | null {
  const r = useRender();
  const [preview, setPreview] = useState<ComposerPreview | null>(null);
  useEffect(() => {
    const ask = r.preview;
    if (tool === undefined || ask === undefined || text.trim() === "") {
      setPreview(null);
      return;
    }
    let live = true;
    const t = setTimeout(() => {
      void ask(tool, text).then((p) => {
        if (live) setPreview(p);
      });
    }, PREVIEW_DEBOUNCE_MS);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [tool, text, r.preview]);
  return preview;
}

/** Dictation is the host's (the page's Talk, W-11); without it no microphone is drawn. */
function Mic(props: { onText: (text: string) => void }) {
  const r = useRender();
  const listen = async () => {
    const heard = await r.dictate?.();
    if (heard) props.onText(heard);
  };
  return (
    <button
      type="button"
      class="jv-hit jv-icon-btn"
      aria-label="Speak"
      disabled={r.stale}
      onClick={() => void listen()}
    >
      <Icon name="mic" />
    </button>
  );
}

export function ComposerView(props: { node: ComposerNode }) {
  const n = props.node;
  const r = useRender();
  const [text, setText] = useState("");
  const [focused, setFocused] = useState(false);
  const preview = usePreview(n.preview_tool, text);
  const submit = async (e: Event) => {
    e.preventDefault();
    if (text.trim() === "") return;
    if (await r.run(n.submit, text)) setText("");
  };
  return (
    <form
      class="jv-composer"
      onSubmit={(e) => void submit(e)}
      onFocusIn={() => setFocused(true)}
      onFocusOut={(e) => {
        const next = e.relatedTarget;
        if (!(next instanceof Node && e.currentTarget.contains(next))) setFocused(false);
      }}
    >
      {preview === null ? null : (
        <p class="jv-preview" aria-live="polite">
          {preview.text}
          {(preview.chips ?? []).map((c, i) => (
            <span class="jv-tag" key={i}>
              {c.label}
            </span>
          ))}
        </p>
      )}
      {!focused || n.suggest === undefined ? null : (
        <div class="jv-chips">
          {n.suggest.map((c, i) => (
            <ChipTap chip={c} key={i} />
          ))}
        </div>
      )}
      <div class="jv-composer-field">
        <input
          class="jv-hit jv-field"
          type="text"
          aria-label={n.label}
          placeholder={n.placeholder ?? n.label}
          value={text}
          disabled={r.stale}
          onInput={(e) => setText(e.currentTarget.value)}
        />
        {text.trim() === "" ? null : (
          <button type="submit" class="jv-hit jv-btn jv-btn-primary jv-btn-sm" disabled={r.stale}>
            Add
          </button>
        )}
        {n.mic && r.dictate !== undefined ? <Mic onText={setText} /> : null}
      </div>
    </form>
  );
}
