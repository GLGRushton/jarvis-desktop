// What every drawn surface shares (a screen, a row of tiles): the render context, and the parts
// only the core draws (the confirm, the toast with its undo, the sheet or page of an `open`).

import type { ComponentChildren, VNode } from "preact";
import { useEffect, useState } from "preact/hooks";
import type { Action, ArgValue, CallAction, Confirm } from "../../contracts/controls.ts";
import { type Render, RenderContext } from "./context.ts";
import { HeaderView } from "./header.tsx";
import { Nodes } from "./node.tsx";
import { ConfirmDialog, FAILED_TEXT, Layer, TOAST_MS, Toast } from "./overlays.tsx";
import { type AnyNode, drawable, prune, pruneNodes } from "./prune.ts";
import { safePath } from "./safe.ts";
import { ErrorCard } from "./text.tsx";
import type { Mode, RenderOptions, Theme, ViewHost, ViewLoad } from "./types.ts";

type Asking = { confirm: Confirm; answer: (yes: boolean) => void };
type Opened = { present: "sheet" | "page"; label: string; load: ViewLoad | null };
type Toasting = { text: string; undo?: CallAction | undefined };

export type SurfaceProps = RenderOptions & {
  host: ViewHost;
  /** Scopes a theme to this tree (the desktop, the snapshots). The page sets it on <html>. */
  theme?: Theme | undefined;
  /** Something on the surface moves on its own: tick once a second. */
  moving: boolean;
  class: string;
  children: ComponentChildren;
};

export function Surface(props: SurfaceProps) {
  const { host, mode } = props;
  const [now, setNow] = useState(() => host.now());
  const [asking, setAsking] = useState<Asking | null>(null);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [toast, setToast] = useState<Toasting | null>(null);

  useEffect(() => {
    if (!props.moving) return;
    const t = setInterval(() => setNow(host.now()), 1000);
    return () => clearInterval(t);
  }, [props.moving, host]);
  useEffect(() => {
    if (toast === null) return;
    const t = setTimeout(() => setToast(null), toast.undo ? TOAST_MS.undo : TOAST_MS.plain);
    return () => clearTimeout(t);
  }, [toast]);

  const ask = (confirm: Confirm) =>
    new Promise<boolean>((resolve) => {
      const answer = (yes: boolean) => {
        setAsking(null);
        resolve(yes);
      };
      setAsking({ confirm, answer });
    });

  const call = async (action: CallAction, value?: ArgValue): Promise<boolean> => {
    if (action.confirm !== undefined && !(await ask(action.confirm))) return false;
    const out = value === undefined ? await host.act(action) : await host.act(action, value);
    if (!out.ok) setToast({ text: FAILED_TEXT });
    else if (out.result.toast !== undefined) {
      setToast({ text: out.result.toast, undo: out.result.undo });
    }
    return out.ok;
  };

  const run = async (action: Action, value?: ArgValue): Promise<boolean> => {
    if ("call" in action) return call(action, value);
    setOpened({ present: action.present, label: action.label ?? "Details", load: null });
    const load = await host.open(action);
    setOpened((o) => (o === null ? null : { ...o, load }));
    return load.ok;
  };

  const r: Render = {
    mode,
    size: props.size,
    sheet: props.sheet ?? "bottom",
    stale: props.stale === true,
    now,
    run,
    image: (ref) => safePath(host.imageUrl(ref)),
    preview: host.preview,
    dictate: host.dictate,
    nodes: (nodes) => <Nodes nodes={nodes} />,
  };
  const close = () => setOpened(null);
  const undo = toast?.undo;

  return (
    <RenderContext.Provider value={r}>
      <div class={props.class} data-theme={props.theme}>
        {props.children}
        {opened === null ? null : (
          <Layer present={opened.present} label={opened.label} onClose={close}>
            <SubView load={opened.load} mode={mode} onClose={close} />
          </Layer>
        )}
        {asking === null ? null : (
          <ConfirmDialog confirm={asking.confirm} onAnswer={asking.answer} />
        )}
        {toast === null ? null : (
          <Toast
            text={toast.text}
            onUndo={undo === undefined ? undefined : () => void call(undo)}
          />
        )}
      </div>
    </RenderContext.Provider>
  );
}

function SubView(props: { load: ViewLoad | null; mode: Mode; onClose: () => void }): VNode {
  const { load } = props;
  if (load === null) {
    return (
      <p class="jv-loading" role="status">
        Loading
      </p>
    );
  }
  if (!load.ok || !drawable(load.view.schema)) return <ErrorCard />;
  const header = prune(load.view, props.mode).header;
  return (
    <>
      <HeaderView header={header} onBack={props.onClose} backLabel="Close" level={2} />
      <Nodes nodes={pruneNodes(load.view.body as AnyNode[], props.mode)} />
    </>
  );
}
