// The House & budget summary in one line, and the checks behind it. Pure, so the "all fine" rule is
// tested: normal is silent (contract 4.6), and only something that wants the owner is named.

import type { Budget, Health } from "../data/types";

export interface Check {
  id: "house" | "core" | "safe" | "exposure" | "disk" | "startup";
  label: string;
  ok: boolean;
  /** What is wrong, in plain words, when not ok. */
  detail?: string;
}

export interface Notice {
  title: string;
  detail: string;
}

/** Plain words for the core's startup-audit notices; anything unknown is shown tidied up. */
export function noticeWords(raw: string): Notice {
  const m = /^(\w+)_entity not set$/.exec(raw.trim());
  if (m?.[1] === "weather")
    return {
      title: "Startup: weather entity not set",
      detail: "Until one is picked, I can't answer “will it rain?”",
    };
  if (m?.[1])
    return {
      title: `Startup: ${m[1]} entity not set`,
      detail: `Pick one in Home Assistant so I can use it.`,
    };
  const text = raw.replace(/_/g, " ");
  return { title: `Startup: ${text}`, detail: "Home Assistant has the details." };
}

export function checks(h: Health, connected: boolean): Check[] {
  const disk = h.disk ? h.disk.used < h.disk.alertFraction : true;
  return [
    { id: "house", label: "House", ok: connected, ...(connected ? {} : { detail: "Not connected" }) },
    {
      id: "core",
      label: "Jarvis core",
      ok: (h.heartbeat?.ageS ?? 0) < 300,
      ...((h.heartbeat?.ageS ?? 0) < 300 ? {} : { detail: "No heartbeat for a while" }),
    },
    { id: "safe", label: h.safeMode ? "Safe mode on" : "Safe mode off", ok: !h.safeMode },
    {
      id: "exposure",
      label: "Exposure",
      ok: h.exposure?.ok !== false,
      ...(h.exposure?.ok === false ? { detail: "Something is exposed that should not be" } : {}),
    },
    {
      id: "disk",
      label: "Disk",
      ok: disk,
      ...(disk ? {} : { detail: `${Math.round((h.disk?.used ?? 0) * 100)}% full` }),
    },
  ];
}

export function notices(h: Health): Notice[] {
  if (h.startupAudit?.ok !== false) return [];
  return (h.startupAudit.notices ?? []).map(noticeWords);
}

export interface Summary {
  /** Everything fine and nothing waiting on the owner. */
  fine: boolean;
  /** Jarvis's line for the page head. */
  line: string;
  /** The short form for Home's footer. */
  short: string;
}

/** The fraction of the month's cap spent, 0..1 (more when over). */
export function spentFraction(b: Budget): number {
  return b.capMicroUsd > 0 ? b.totalMicroUsd / b.capMicroUsd : 0;
}

export function summary(
  h: Health | undefined,
  b: Budget | undefined,
  connected: boolean,
  address: string | null,
): Summary {
  const sir = address ? `, ${address}` : "";
  if (!h) return { fine: true, line: `Reading the house${sir}…`, short: "Reading the house…" };
  if (h.safeMode)
    return {
      fine: false,
      line: `I'm in safe mode${sir}. Only you can let me out.`,
      short: "Safe mode is on",
    };
  const bad = checks(h, connected).filter((c) => !c.ok);
  if (bad[0])
    return {
      fine: false,
      line: `${bad[0].label}: ${bad[0].detail ?? "needs a look"}${sir}.`,
      short: `${bad[0].label} needs a look`,
    };
  const rung = b?.rung ?? h.budget?.rung ?? 0;
  if (rung > 0)
    return {
      fine: false,
      line: `I'm saving money${sir}: the budget is past its first mark.`,
      short: "Spending less to stay in budget",
    };
  const n = notices(h);
  if (n[0]) {
    const what = n[0].title.replace(/^Startup: /, "");
    return {
      fine: false,
      line:
        n.length === 1
          ? `All quiet${sir}. One small thing: ${what}.`
          : `All quiet${sir}. ${n.length} small things want setting up.`,
      short: n.length === 1 ? "One small thing to set up" : `${n.length} small things to set up`,
    };
  }
  return { fine: true, line: `All quiet${sir}.`, short: "House, budget and Jarvis's health: all fine" };
}
