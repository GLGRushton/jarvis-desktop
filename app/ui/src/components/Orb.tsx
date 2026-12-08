import { useEffect, useRef } from "react";
import type { OrbState } from "../state/caption";
import { LumenRenderer } from "./lumen";

/** The Lumen on a canvas. Decorative: the state is said in words beside it (role="status"). */
export function Orb({ state, size, scale }: { state: OrbState; size: number; scale?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const renderer = useRef<LumenRenderer | null>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let r: LumenRenderer | null = null;
    try {
      r = new LumenRenderer(canvas, scale === undefined ? {} : { scale });
    } catch {
      // No 2D canvas (very old webview or tests): the label still carries the state.
    }
    renderer.current = r;
    return () => {
      r?.destroy();
      renderer.current = null;
    };
  }, [scale]);

  useEffect(() => {
    renderer.current?.set(state);
  }, [state]);

  return (
    // biome-ignore lint/a11y/noAriaHiddenOnFocusable: a canvas is not focusable; the state is announced in words next to it.
    <canvas
      ref={ref}
      className={`orb orb-${state}`}
      data-orb-state={state}
      width={size}
      height={size}
      aria-hidden="true"
      style={{ width: size, height: size }}
    />
  );
}

const GLYPH: Record<OrbState, string> = {
  idle: "M12 10.5a1.5 1.5 0 1 0 .01 0z",
  listening: "M12 8a4 4 0 1 0 .01 0z",
  thinking: "M8 12a4 4 0 0 1 4-4",
  speaking: "M9 10v4M12 8v8M15 10v4",
  held: "M9.5 8h5M9.5 16h5M10 8c0 2 4 2 4 4s-4 2-4 4M14 8c0 2-4 2-4 4",
  muted: "m8 8 8 8",
  error: "m9.5 9.5 5 5M14.5 9.5l-5 5",
  safe: "M12 7.5 9 8.7v2.6c0 2 1.3 3.4 3 3.8 1.7-.4 3-1.8 3-3.8V8.7z",
};

/** A small state glyph: one thick ring plus the state's own shape, readable at 16 to 44 px. */
export function StateGlyph({ state, size = 44 }: { state: OrbState; size?: number }) {
  return (
    <svg
      className={`glyph glyph-${state}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle
        cx="12"
        cy="12"
        r="9.5"
        strokeWidth="2.2"
        strokeDasharray={state === "error" ? "52 8" : state === "safe" ? "3 2.4" : undefined}
        transform={state === "error" ? "rotate(-79 12 12)" : undefined}
      />
      <path d={GLYPH[state]} strokeWidth={state === "idle" ? 3 : 1.8} />
    </svg>
  );
}
