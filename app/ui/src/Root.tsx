import { useEffect } from "react";
import { App } from "./App";
import { Flyout } from "./ambient/Flyout";
import { Pill } from "./ambient/Pill";
import { SummonWindow } from "./ambient/Summon";
import { listen } from "./shell/bridge";
import { navigate, useRoute } from "./state/route";
import { useAppInfo } from "./state/runtime";

export function Root() {
  const route = useRoute();
  const { material } = useAppInfo();

  useEffect(() => {
    document.documentElement.dataset.surface = route.surface;
  }, [route.surface]);

  // D48: the main window is transparent. Under Mica the page leaves its background see-through;
  // anywhere else ("none": Windows 10, a browser) it paints it opaque, or the desktop shows through.
  useEffect(() => {
    document.documentElement.dataset.material = material;
  }, [material]);

  useEffect(() => {
    if (route.surface !== "main") return;
    return listen("navigate", (p) => {
      if (p && typeof p.path === "string") navigate(p.path);
    });
  }, [route.surface]);

  switch (route.surface) {
    case "pill":
      return <Pill />;
    case "summon":
      return <SummonWindow />;
    case "flyout":
      return <Flyout />;
    default:
      return <App route={route} />;
  }
}
