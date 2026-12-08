// The Lumen: Jarvis's orb. A ring of fine light filaments round a soft core, drawn on a canvas. Ported
// from the identity style guide's reference renderer (Canvas 2D, DPR capped at 2, 60 fps when
// active, 30 when resting, paused when hidden). With reduced motion it draws one still frame per
// state: the ring and the label carry the state, nothing moves.

import type { OrbState } from "../state/caption";

type RGB = [number, number, number];

function hex(h: string): RGB | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(h.trim());
  if (!m?.[1]) return null;
  const n = Number.parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** A speech-like envelope: syllables with pauses. Stands in for the live level the shell lacks. */
export function envelope(t: number): number {
  const syl = Math.max(0, Math.sin(t * 13.0)) * 0.7 + Math.max(0, Math.sin(t * 5.3 + 1)) * 0.3;
  const phrase = Math.sin(t * 0.9) > -0.6 ? 1 : 0.08;
  return Math.min(1, syl * phrase * (0.6 + 0.4 * Math.sin(t * 2.1) ** 2));
}

export interface LumenOptions {
  /** Ring radius as a share of the smaller side. */
  scale?: number;
  filaments?: number;
}

export class LumenRenderer {
  private readonly ctx: CanvasRenderingContext2D;
  private state: OrbState = "idle";
  private col: RGB = [63, 224, 240];
  private target: RGB = [63, 224, 240];
  private held: RGB = [143, 168, 255];
  private light = false;
  private lvl = 0;
  private W = 1;
  private H = 1;
  private dpr = 1;
  private t0 = performance.now();
  private enterT = 0;
  private last = 0;
  private lastColourRead = 0;
  private raf = 0;
  private shown = true;
  private calm = false;
  private readonly ro: ResizeObserver;
  private readonly io: IntersectionObserver;
  private readonly motion: MediaQueryList;
  private readonly scale: number;
  private readonly n: number;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    opts: LumenOptions = {},
  ) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no 2D canvas");
    this.ctx = ctx;
    this.scale = opts.scale ?? 0.34;
    this.n = opts.filaments ?? 96;
    this.motion = matchMedia("(prefers-reduced-motion: reduce)");
    this.ro = new ResizeObserver(() => this.size());
    this.ro.observe(canvas);
    this.io = new IntersectionObserver((e) => {
      this.shown = e[0]?.isIntersecting ?? true;
    });
    this.io.observe(canvas);
    this.size();
    this.readColours(true);
    this.raf = requestAnimationFrame(this.frame);
  }

  set(state: OrbState): void {
    if (state === this.state) return;
    this.state = state;
    this.enterT = performance.now();
    this.readColours(false);
  }

  destroy(): void {
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.io.disconnect();
  }

  private size(): void {
    const r = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.W = Math.max(1, r.width);
    this.H = Math.max(1, r.height);
    this.canvas.width = Math.round(this.W * this.dpr);
    this.canvas.height = Math.round(this.H * this.dpr);
  }

  private readColours(snap: boolean): void {
    const cs = getComputedStyle(this.canvas);
    const want = hex(cs.getPropertyValue(`--st-${this.state}`)) ?? this.target;
    this.target = want;
    this.held = hex(cs.getPropertyValue("--st-held")) ?? this.held;
    this.light = Number.parseFloat(cs.getPropertyValue("--glow-strength") || "1") === 0;
    if (snap) this.col = [...want];
  }

  private frame = (now: number): void => {
    this.raf = requestAnimationFrame(this.frame);
    if (!this.shown || document.hidden) return;
    const st = this.state;
    const calm = this.calm || this.motion.matches;
    const resting = st === "idle" || st === "muted" || st === "safe" || st === "held" || st === "error";
    const fps = calm ? 4 : resting ? 30 : 60;
    if (now - this.last < 1000 / fps - 1) return;
    this.last = now;
    if (now - this.lastColourRead > 1000) {
      this.lastColourRead = now;
      this.readColours(false);
    }
    this.draw(now, calm);
  };

  private draw(now: number, calm: boolean): void {
    const { ctx, W, H, state: st, light } = this;
    const t = calm ? 0 : (now - this.t0) / 1000;
    for (let i = 0; i < 3; i++) {
      const c = this.col[i] ?? 0;
      this.col[i] = calm ? (this.target[i] ?? 0) : c + ((this.target[i] ?? 0) - c) * 0.08;
    }
    const want = calm
      ? 0.5
      : st === "speaking"
        ? envelope(t)
        : st === "listening"
          ? envelope(t + 3) * 0.7
          : 0;
    this.lvl += (want - this.lvl) * (want > this.lvl ? 0.35 : 0.06);
    const L = st === "listening" || st === "speaking" ? this.lvl : 0;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const cx = W / 2;
    const cy = H / 2;
    const R = Math.min(W, H) * this.scale;
    const breath =
      st === "idle" || st === "held"
        ? 1 + 0.025 * Math.sin((t * 2 * Math.PI) / 5.2)
        : st === "listening"
          ? 0.9 + 0.02 * Math.sin((t * 2 * Math.PI) / 1.4)
          : st === "thinking"
            ? 0.94
            : st === "muted"
              ? 0.96
              : 1;
    const rgb = `${this.col[0] | 0},${this.col[1] | 0},${this.col[2] | 0}`;

    if (!light) {
      const g = ctx.createRadialGradient(cx, cy, R * 0.2, cx, cy, R * 1.7);
      const a = st === "muted" ? 0.04 : 0.1 + L * 0.12;
      g.addColorStop(0, `rgba(${rgb},${a})`);
      g.addColorStop(1, `rgba(${rgb},0)`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }
    if (st === "safe") {
      ctx.save();
      ctx.setLineDash([3, 7]);
      ctx.lineDashOffset = -t * 6;
      ctx.strokeStyle = `rgba(${rgb},.55)`;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(cx, cy, R * 1.32, 0, 7);
      ctx.stroke();
      ctx.restore();
    }
    ctx.strokeStyle = `rgba(${rgb},${light ? 0.25 : 0.18})`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, R * breath, 0, 7);
    ctx.stroke();

    const comet = ((t * 2 * Math.PI) / 2.4) % (2 * Math.PI);
    const notch = ((t * 2 * Math.PI) / 9) % (2 * Math.PI);
    let shake = 0;
    if (st === "error") {
      const e = (now - this.enterT) / 1000;
      if (e < 0.5 && !calm) shake = Math.sin(e * 40) * (1 - e / 0.5) * R * 0.04;
    }
    ctx.lineCap = "round";
    for (let i = 0; i < this.n; i++) {
      const a = (i / this.n) * Math.PI * 2 - Math.PI / 2;
      let len = 0.1;
      let inward = 0;
      let alpha = 0.55;
      const rip = Math.sin(a * 3 + t * 0.7) * 0.5 + Math.sin(a * 5 - t * 0.45) * 0.5;
      if (st === "idle" || st === "held") {
        len = 0.09 + 0.035 * rip;
      } else if (st === "listening") {
        const band = Math.max(0, Math.sin(a * 4 + t * 3.1) * 0.5 + Math.sin(a * 7 - t * 2.3) * 0.5);
        inward = 0.06 + L * (0.18 + 0.22 * band);
        len = 0.05;
        alpha = 0.65;
      } else if (st === "thinking") {
        len = 0.05 + 0.015 * rip;
        const d = Math.abs(((a + Math.PI / 2 - comet + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
        const d2 = Math.abs(((a + Math.PI / 2 - comet - Math.PI + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
        const k = Math.exp(-d * d * 5);
        const k2 = Math.exp(-d2 * d2 * 8) * 0.35;
        len += k * 0.12 + k2 * 0.05;
        alpha = 0.3 + 0.7 * Math.max(k, k2);
      } else if (st === "speaking") {
        const band = Math.max(
          0,
          Math.sin(a * 2 + t * 5.3) * 0.4 +
            Math.sin(a * 6 - t * 3.7) * 0.35 +
            Math.sin(a * 11 + t * 7.9) * 0.25,
        );
        len = 0.06 + L * (0.12 + 0.34 * band);
        alpha = 0.6 + L * 0.4;
      } else if (st === "muted") {
        len = 0.025;
        alpha = 0.35;
      } else if (st === "error") {
        const d = Math.abs(((a + Math.PI / 2 + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
        if (d < 0.38) continue;
        len = 0.06;
        alpha = 0.75;
      } else if (st === "safe") {
        len = 0.05 + 0.01 * rip;
        alpha = 0.5;
      }
      const r0 = R * breath - R * inward;
      const r1 = R * breath + R * len;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const x = cx + shake;
      if (!light) {
        ctx.strokeStyle = `rgba(${rgb},${alpha * 0.22})`;
        ctx.lineWidth = Math.max(2.6, R * 0.022);
        ctx.beginPath();
        ctx.moveTo(x + ca * r0, cy + sa * r0);
        ctx.lineTo(x + ca * r1, cy + sa * r1);
        ctx.stroke();
      }
      ctx.strokeStyle = `rgba(${rgb},${Math.min(1, alpha + (light ? 0.25 : 0))})`;
      ctx.lineWidth = Math.max(1, R * 0.008);
      ctx.beginPath();
      ctx.moveTo(x + ca * r0, cy + sa * r0);
      ctx.lineTo(x + ca * r1, cy + sa * r1);
      ctx.stroke();
    }
    if (st === "held") {
      const a = notch - Math.PI / 2;
      const r = R * 1.2;
      const h = this.held.join(",");
      ctx.fillStyle = `rgb(${h})`;
      ctx.beginPath();
      ctx.arc(cx + Math.cos(a) * r, cy + Math.sin(a) * r, Math.max(2.5, R * 0.03), 0, 7);
      ctx.fill();
      ctx.strokeStyle = `rgba(${h},.35)`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, r, a - 0.5, a);
      ctx.stroke();
    }
    if (st !== "muted") {
      const cr =
        R *
        (0.16 + (st === "speaking" ? L * 0.07 : st === "listening" ? L * 0.03 : 0)) *
        (st === "thinking" ? 0.8 : 1);
      const g = ctx.createRadialGradient(cx + shake, cy, 0, cx + shake, cy, cr * 2.4);
      if (light) {
        g.addColorStop(0, `rgba(${rgb},.95)`);
        g.addColorStop(0.4, `rgba(${rgb},.5)`);
        g.addColorStop(1, `rgba(${rgb},0)`);
      } else {
        g.addColorStop(0, "rgba(255,255,255,.95)");
        g.addColorStop(0.18, `rgba(${rgb},.9)`);
        g.addColorStop(0.5, `rgba(${rgb},.22)`);
        g.addColorStop(1, `rgba(${rgb},0)`);
      }
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx + shake, cy, cr * 2.4, 0, 7);
      ctx.fill();
    }
  }
}
