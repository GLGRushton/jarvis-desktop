// Generates a 1024x1024 arc-reactor source PNG (no image deps) for `tauri icon`.
// Run: node scripts/make-icon.mjs   ->   app/src-tauri/icons/icon-source.png, then
// `cargo tauri icon app/src-tauri/icons/icon-source.png -o app/src-tauri/icons`.
// Carried over unchanged in look from the earlier desktop app (design lesson 11).
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const SIZE = 1024;
const CENTER = SIZE / 2;

const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));

function pixel(x, y) {
  const d = Math.hypot(x - CENTER, y - CENTER);
  // Void background.
  let r = 2;
  let g = 6;
  let b = 10;
  // Central glow (cyan).
  const glow = Math.max(0, 1 - d / 320);
  r += glow * glow * 18;
  g += glow * glow * 120;
  b += glow * glow * 150;
  // Hot core, white fading to cyan.
  if (d < 90) {
    const t = 1 - d / 90;
    r = r * (1 - t) + 255 * t;
    g = g * (1 - t) + 244 * t;
    b = b * (1 - t) + 250 * t;
  }
  // Two thin reactor rings.
  const ring1 = Math.exp(-((d - 360) ** 2) / (2 * 16 * 16));
  const ring2 = Math.exp(-((d - 440) ** 2) / (2 * 10 * 10));
  const ring = ring1 + ring2 * 0.6;
  r += ring * 40;
  g += ring * 210;
  b += ring * 235;
  return [clamp(r), clamp(g), clamp(b), 255];
}

// Build raw RGBA scanlines (filter byte 0 per row).
const raw = Buffer.alloc(SIZE * (1 + SIZE * 4));
let o = 0;
for (let y = 0; y < SIZE; y++) {
  raw[o++] = 0;
  for (let x = 0; x < SIZE; x++) {
    const [r, g, b, a] = pixel(x, y);
    raw[o++] = r;
    raw[o++] = g;
    raw[o++] = b;
    raw[o++] = a;
  }
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // RGBA
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk("IHDR", ihdr),
  chunk("IDAT", deflateSync(raw, { level: 9 })),
  chunk("IEND", Buffer.alloc(0)),
]);

const out = fileURLToPath(new URL("../app/src-tauri/icons/icon-source.png", import.meta.url));
writeFileSync(out, png);
console.log(`wrote ${out} (${png.length} bytes)`);
