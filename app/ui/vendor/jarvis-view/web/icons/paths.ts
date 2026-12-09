// The core's icon set: the names a plugin manifest's `icon` may use (plugin-ui.md section 3). One
// closed list, drawn here, so a plugin never supplies a picture. 24 x 24, stroked with
// currentColor (so forced-colors and both themes work), no fills that carry meaning.

export const ICON_PATHS = {
  alert: "M12 3 2.5 20h19L12 3Zm0 6v5m0 3v.5",
  back: "M15 18l-6-6 6-6",
  bell: "M6 17V11a6 6 0 0 1 12 0v6l2 2H4l2-2Zm4 4h4",
  book: "M5 4h10a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3V4Zm3 13h10",
  calendar: "M4 6h16v14H4V6Zm0 5h16M8 3v4m8-4v4",
  cart: "M3 4h2l2.4 11.2a2 2 0 0 0 2 1.6h7.7a2 2 0 0 0 2-1.5L21 8H6m4 11.5a.8.8 0 1 0 0 1.6.8.8 0 0 0 0-1.6Zm7 0a.8.8 0 1 0 0 1.6.8.8 0 0 0 0-1.6Z",
  check: "M5 12.5l4.5 4.5L19 7.5",
  chat: "M4 5h16v11H9l-5 4V5Z",
  chevron: "M9 6l6 6-6 6",
  clock: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 5v4.5l3 2",
  close: "M6 6l12 12M18 6 6 18",
  cloud: "M7 18a4 4 0 0 1-.6-8 6 6 0 0 1 11.6 1.5A3.3 3.3 0 0 1 17.5 18Z",
  "cloud-rain": "M7 18a4 4 0 0 1-.6-8 6 6 0 0 1 11.6 1.5A3.3 3.3 0 0 1 17.5 18ZM9 21l1-2m3 2 1-2",
  "cloud-snow":
    "M7 16a4 4 0 0 1-.6-8 6 6 0 0 1 11.6 1.5A3.3 3.3 0 0 1 17.5 16ZM9 19.5v.5m3 1v.5m3-1.5v.5",
  "cloud-sun":
    "M8 2.5V4M3 7.5h1.5m.3-3.7 1.1 1.1M12.4 6A4 4 0 0 0 5.6 9.6M9 20a3.5 3.5 0 0 1-.5-7 5 5 0 0 1 9.7 1.3A3 3 0 0 1 17.8 20Z",
  down: "M6 9l6 6 6-6",
  forward: "M21 12a9 9 0 1 1-3-6.7L21 8m0-5v5h-5",
  fan: "M12 12m-1.5 0a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0M12 10.5C12 6 14 4 16 4s2 3-1 5m-1.5 3C18 12 20 14 20 16s-3 2-5-1M12 13.5C12 18 10 20 8 20s-2-3 1-5m1.5-3C6 12 4 10 4 8s3-2 5 1",
  fog: "M4 8h16M3 12h18M5 16h14M8 20h8",
  home: "M4 11l8-7 8 7v9h-5v-6H9v6H4v-9Z",
  info: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 8v6m0-9v.5",
  light:
    "M9 18h6m-5 3h4M12 3a6 6 0 0 0-3.5 10.9c.4.4.5.8.5 1.1v1h6v-1c0-.3.1-.7.5-1.1A6 6 0 0 0 12 3Z",
  lock: "M6 11h12v9H6v-9Zm2 0V8a4 4 0 0 1 8 0v3",
  mic: "M9 6a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0V6Zm-4 5a7 7 0 0 0 14 0m-7 7v3",
  minus: "M5 12h14",
  moon: "M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z",
  more: "M12 3.8a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4Zm0 7a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4Zm0 7a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4Z",
  music:
    "M9 18V5l11-2v13M9 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Zm11-2a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z",
  pause: "M8 5v14M16 5v14",
  person: "M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM4 20c0-4 3.5-6 8-6s8 2 8 6",
  play: "M8 5v14l11-7L8 5Z",
  plus: "M12 5v14M5 12h14",
  recipe:
    "M4 11h16v3a6 6 0 0 1-6 6h-4a6 6 0 0 1-6-6v-3Zm-2 0h20M9 4c-1 1.5 1 2.5 0 4m6-4c-1 1.5 1 2.5 0 4",
  replay: "M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5",
  settings:
    "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Zm0-6v3m0 12v3M3 12h3m12 0h3M5.6 5.6l2.1 2.1m8.6 8.6 2.1 2.1m0-12.8-2.1 2.1M7.7 16.3l-2.1 2.1",
  shield: "M12 3l7 3v5c0 5-3 8.5-7 10-4-1.5-7-5-7-10V6l7-3Z",
  skip: "M5 5l9 7-9 7V5Zm12 0v14",
  stop: "M7 6h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1Z",
  storm: "M7 16a4 4 0 0 1-.6-8 6 6 0 0 1 11.6 1.5A3.3 3.3 0 0 1 17.5 16M13 14l-2 3.5h3L12 21",
  sun: "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Zm0-5v2m0 14v2M3 12h2m14 0h2M5.6 5.6 7 7m10 10 1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4",
  temperature: "M10 14V5a2 2 0 0 1 4 0v9a4 4 0 1 1-4 0Z",
  timer: "M12 9v4l2.5 2.5M9 2h6M12 5a8 8 0 1 0 0 16 8 8 0 0 0 0-16Z",
  volume: "M4 9h4l5-4v14l-5-4H4V9Z",
  wind: "M3 8h11a3 3 0 1 0-3-3M3 12h15a3 3 0 1 1-3 3M3 16h7",
} as const;

export type IconName = keyof typeof ICON_PATHS;

export const ICON_NAMES = Object.keys(ICON_PATHS).sort() as readonly IconName[];

export function isIconName(name: string): name is IconName {
  return Object.hasOwn(ICON_PATHS, name);
}
