// A React element that holds one Preact island (decision D101). React owns the <div>; the island
// owns everything inside it, and is drawn again whenever its props change.

import { island } from "jarvis-island";
import { useEffect, useRef } from "react";
import type { PanelProps, TilesProps } from "./island-api";

type Props =
  | { kind: "tiles"; props: TilesProps; className?: string }
  | { kind: "panel"; props: PanelProps; className?: string };

export function Island(p: Props) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (p.kind === "tiles") island.tiles(el, p.props);
    else island.panel(el, p.props);
  }, [p.kind, p.props]);
  useEffect(() => {
    const el = ref.current;
    return () => {
      if (el) island.unmount(el);
    };
  }, []);
  return <div ref={ref} className={p.className} />;
}
