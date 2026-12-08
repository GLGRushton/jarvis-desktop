// Line icons (24 px grid, currentColor). Paths from the desktop prototype and the identity's glyphs.

const PATHS = {
  monitor: "M3 4h18v12H3zM8 20h8M12 16v4",
  home: "M12 4a8 8 0 1 0 .01 0zM12 10a2 2 0 1 0 .01 0z",
  chat: "M4 5h16v11H9l-5 4z",
  hourglass: "M7 3h10M7 21h10M8 3c0 5 8 5 8 9s-8 4-8 9M16 3c0 5-8 5-8 9",
  pulse: "M3 12h4l3-7 4 14 3-7h4",
  up: "M12 19V5M6 11l6-6 6 6",
  house: "M3 11 12 4l9 7v9H3z",
  plug: "M9 3v4M15 3v4M6 7h12v5a6 6 0 0 1-12 0zM12 18v3",
  bulb: "M12 4a5 5 0 0 0-5 5c0 2 1 3 1 5v2h8v-2c0-2 1-3 1-5a5 5 0 0 0-5-5zM9 20h6",
  gear: "M12 9a3 3 0 1 0 .01 0zM12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1",
  grid: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  search: "M11 4a7 7 0 1 0 .01 0zM20 20l-3.5-3.5",
  mic: "M9 3h6v11H9zM5 11a7 7 0 0 0 14 0M12 18v3",
  micOff:
    "m3 3 18 18M9 9v2a3 3 0 0 0 5 2M15 10V6a3 3 0 0 0-6-1M5 11a7 7 0 0 0 11 5M19 11a7 7 0 0 1-.5 2.5M12 18v3",
  stop: "M6 6h12v12H6z",
  send: "M4 12 20 4l-6 16-3-7z",
  check: "m5 12 5 5 9-10",
  cross: "m6 6 12 12M18 6 6 18",
  ring: "M12 4a8 8 0 1 0 .01 0z",
  tri: "M12 3 22 20H2z",
  diamond: "M12 2 22 12 12 22 2 12z",
  octagon: "M8 2h8l6 6v8l-6 6H8l-6-6V8z",
  shield: "M12 3 4 6v6c0 4.5 3.4 8 8 9 4.6-1 8-4.5 8-9V6z",
  info: "M12 4a8 8 0 1 0 .01 0zM12 11v5M12 8v.01",
  external: "M14 4h6v6M20 4l-9 9M18 14v6H4V6h6",
  arrowRight: "M5 12h14M13 6l6 6-6 6",
  back: "M19 12H5M11 6l-6 6 6 6",
  moon: "M20 14A8 8 0 1 1 10 4a6 6 0 0 0 10 10z",
  wave: "M3 12h2M7 8v8M11 5v14M15 8v8M19 11v2",
  power: "M12 3v8M6.5 6.5a8 8 0 1 0 11 0",
  refresh: "M20 11a8 8 0 0 0-14-5L4 8M4 4v4h4M4 13a8 8 0 0 0 14 5l2-2M20 20v-4h-4",
  user: "M12 4a4 4 0 1 0 .01 0zM4 21a8 8 0 0 1 16 0",
  key: "M15 3a5 5 0 1 0 .01 0zM11 12l-8 8M6 17l2 2M8 15l2 2",
  clock: "M12 4a8 8 0 1 0 .01 0zM12 8v4l3 2",
  bars: "M7 9v6M12 6v12M17 9v6",
  dot: "M12 10a2 2 0 1 0 .01 0z",
  minimise: "M6 12h12",
  maximise: "M6 6h12v12H6z",
  restore: "M8 9h10v10H8zM6 15V6h9",
  spark: "M12 3c.8 4.5 4.5 8.2 9 9-4.5.8-8.2 4.5-9 9-.8-4.5-4.5-8.2-9-9 4.5-.8 8.2-4.5 9-9z",
  cart: "M3 4h2l2.4 11h11l2-8H6.2M9 19.5a1 1 0 1 0 .01 0zM17 19.5a1 1 0 1 0 .01 0z",
  music: "M9 18V5l11-2v13M9 18a3 3 0 1 1-.01 0zM20 16a3 3 0 1 1-.01 0z",
  timer: "M12 7a7 7 0 1 0 .01 0zM12 10v4M9 2h6",
  book: "M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h11",
  bin: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13",
  cloud: "M7 18h10a4 4 0 0 0 .5-8A6 6 0 0 0 6 9a4.5 4.5 0 0 0 1 9z",
  chevron: "m9 6 6 6-6 6",
  flask: "M9 3h6M10 3v6L4 19a1.5 1.5 0 0 0 1.3 2h13.4a1.5 1.5 0 0 0 1.3-2L14 9V3",
  undo: "M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3",
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({
  name,
  size = 18,
  stroke = 1.6,
  className,
  label,
}: {
  name: IconName;
  size?: number;
  stroke?: number;
  className?: string;
  /** Give a label only when the icon is the only thing saying what it means. */
  label?: string;
}) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <path d={PATHS[name]} />
    </svg>
  );
}
