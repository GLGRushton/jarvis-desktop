// The window's clock. In the app it is the PC's clock; with fixtures it starts at the fixtures'
// "now" so countdowns and "4 min ago" read as they were written. Tests set it directly.

let offsetMs = 0;

export function now(): number {
  return Date.now() + offsetMs;
}

/** Make `now()` read `at` at this instant and run on from there. */
export function setClock(at: number): void {
  offsetMs = at - Date.now();
}

const pad = (n: number) => String(n).padStart(2, "0");

/** "19:42" in the PC's time zone. */
export function hhmm(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** "19:42:04". */
export function hhmmss(ms: number): string {
  const d = new Date(ms);
  return `${hhmm(ms)}:${pad(d.getSeconds())}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "7 Dec". */
export function dayMonth(ms: number): string {
  const d = new Date(ms);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

/** "19:42" today, "Yesterday 21:15", or "7 Dec". */
export function when(ms: number, at: number = now()): string {
  const a = new Date(ms);
  const b = new Date(at);
  const sameDay = a.toDateString() === b.toDateString();
  if (sameDay) return hhmm(ms);
  const y = new Date(at - 86_400_000);
  if (a.toDateString() === y.toDateString()) return `Yesterday ${hhmm(ms)}`;
  return dayMonth(ms);
}

/** "1:49", "20 h 37 m", or "0:00" once passed. */
export function countdown(msLeft: number): string {
  if (msLeft <= 0) return "0:00";
  const s = Math.floor(msLeft / 1000);
  if (s >= 3600) return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} m`;
  return `${Math.floor(s / 60)}:${pad(s % 60)}`;
}

/** "40 s ago", "4 min ago", "3 h ago", "2 days ago". */
export function ago(ms: number, at: number = now()): string {
  const s = Math.max(0, Math.round((at - ms) / 1000));
  if (s < 60) return `${s} s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

/** "Monday 8 December". */
export function longDate(ms: number): string {
  const d = new Date(ms);
  const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const months = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
  ];
  return `${days[d.getDay()]} ${d.getDate()} ${months[d.getMonth()]}`;
}

/** "Good morning", "Good afternoon" or "Good evening". */
export function greeting(ms: number): string {
  const h = new Date(ms).getHours();
  if (h < 12) return "Good morning";
  if (h < 18) return "Good afternoon";
  return "Good evening";
}
