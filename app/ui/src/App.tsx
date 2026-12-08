import { useEffect, useState } from "react";
import { Summon } from "./ambient/Summon";
import { NavRail, SafeModeBanner, TitleBar, UpdateBanner } from "./components/Chrome";
import { ActivityPage } from "./pages/Activity";
import { ApprovalsPage } from "./pages/Approvals";
import { ConversationsPage } from "./pages/Conversations";
import { FirstRun } from "./pages/FirstRun";
import { HomePage } from "./pages/Home";
import { HousePage } from "./pages/House";
import { JarvisPage } from "./pages/Jarvis";
import { SettingsPage } from "./pages/Settings";
import { ThingsPage } from "./pages/Things";
import ThisPc from "./pages/ThisPc";
import { SimpleHome } from "./simple/SimpleHome";
import { useMode } from "./state/hooks";
import { navigate, type Route } from "./state/route";
import { useDesk } from "./state/runtime";

const TITLES: Record<string, string> = {
  home: "Home",
  approvals: "Needs you",
  conversations: "Conversations",
  activity: "Activity",
  jarvis: "Jarvis",
  house: "House & budget",
  things: "Your things",
  thispc: "This PC",
  settings: "Settings",
};

function Page({ route }: { route: Route }) {
  switch (route.page) {
    case "approvals":
      return <ApprovalsPage selected={route.param} />;
    case "conversations":
      return <ConversationsPage selected={route.param} />;
    case "activity":
      return <ActivityPage selected={route.param} />;
    case "jarvis":
      return <JarvisPage tab={route.tab ?? "upgrades"} selected={route.param} />;
    case "house":
      return <HousePage />;
    case "things":
      return <ThingsPage plugin={route.param} />;
    case "thispc":
      return <ThisPc />;
    case "settings":
      return <SettingsPage section={route.param} />;
    default:
      return <HomePage />;
  }
}

export function App({ route }: { route: Route }) {
  const status = useDesk((s) => s.status);
  const { mode } = useMode();
  const [summon, setSummon] = useState(false);

  useEffect(() => {
    document.title = `${TITLES[route.page] ?? "Home"} · Jarvis Desk`;
  }, [route.page]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSummon((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (status === "not_set_up") return <FirstRun />;
  if (mode === "simple") return <SimpleHome route={route} />;

  return (
    <div className="app calm">
      <a className="skip" href="#main-content">
        Skip to the page
      </a>
      <TitleBar onSummon={() => setSummon(true)} />
      <SafeModeBanner onWhy={() => navigate("/house")} />
      <UpdateBanner />
      <div className="body">
        <NavRail page={route.page} />
        <main id="main-content" className={`page page-${route.page}`} tabIndex={-1}>
          <Page route={route} />
        </main>
      </div>
      {summon ? <Summon onClose={() => setSummon(false)} inWindow /> : null}
    </div>
  );
}
