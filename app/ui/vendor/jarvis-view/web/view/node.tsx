// One component per schema node. Unknown types (a later minor version) draw their fallback and
// the update line; nothing else about them is believed.

import type { ViewNode } from "../../contracts/view.ts";
import { ComposerView } from "./composer.tsx";
import { ActionsView, ChipsView, InputView, ToggleView } from "./inputs.tsx";
import { GridView, ListView } from "./list.tsx";
import { MediaView } from "./media.tsx";
import { type AnyNode, isKnown } from "./prune.ts";
import { type Move, moves, SectionView } from "./section.tsx";
import { EmptyView, FactsView, ImageView, NoticeView, TextView, UnknownView } from "./text.tsx";
import { ProgressView, StepsView, TimerView } from "./timer.tsx";

function Known(props: { node: ViewNode; move?: Move | undefined }) {
  const n = props.node;
  switch (n.type) {
    case "text":
      return <TextView node={n} />;
    case "facts":
      return <FactsView node={n} />;
    case "section":
      return <SectionView node={n} move={props.move} />;
    case "list":
      return <ListView node={n} />;
    case "item":
      return <ListView node={{ items: [n] }} />;
    case "grid":
      return <GridView node={n} />;
    case "toggle":
      return <ToggleView node={n} />;
    case "chips":
      return <ChipsView node={n} />;
    case "input":
      return <InputView node={n} />;
    case "actions":
      return <ActionsView node={n} />;
    case "progress":
      return <ProgressView node={n} />;
    case "timer":
      return <TimerView node={n} />;
    case "media":
      return <MediaView node={n} />;
    case "image":
      return <ImageView node={n} />;
    case "notice":
      return <NoticeView node={n} />;
    case "empty":
      return <EmptyView node={n} />;
    case "composer":
      return <ComposerView node={n} />;
    case "steps":
      return <StepsView node={n} />;
  }
}

export function Nodes(props: { nodes: readonly AnyNode[] }) {
  const move = moves(props.nodes);
  return (
    <>
      {props.nodes.map((n, i) => {
        const key = typeof n.id === "string" ? n.id : `${n.type}-${i}`;
        return isKnown(n) ? (
          <Known node={n} move={move.get(i)} key={key} />
        ) : (
          <UnknownView node={n} key={key} />
        );
      })}
    </>
  );
}
