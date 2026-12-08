// Draws the app icons (a dial: 270-degree gauge, three quarters filled) and writes PNG files.
// Run: node tools/make-icons.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets');
const ACCENT = [42, 167, 163];
const TRACK = [150, 160, 172];
const SS = 4; // supersampling per axis

/** Coverage colour of one sub-pixel, or undefined when it is outside the drawing. */
function sample(x, y, size) {
  const c = size / 2;
  const dx = x - c;
  const dy = y - c;
  const r = Math.hypot(dx, dy);
  const outer = size * 0.46;
  const inner = size * 0.3;
  if (r <= size * 0.11) return ACCENT;
  if (r < inner || r > outer) return undefined;
  // Angle measured clockwise from the lower-left start of the gauge (225 degrees in screen space).
  let a = (Math.atan2(dy, dx) * 180) / Math.PI; // -180..180, 0 = right, 90 = down
  a = (a - 135 + 360) % 360; // 0 at lower-left, increasing clockwise
  if (a > 270) return undefined; // the open gap at the bottom
  return a <= 202 ? ACCENT : TRACK;
}

function draw(size) {
  const data = Buffer.alloc(size * (size * 4 + 1));
  for (let py = 0; py < size; py++) {
    const row = py * (size * 4 + 1);
    data[row] = 0; // filter: none
    for (let px = 0; px < size; px++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let hits = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const colour = sample(px + (sx + 0.5) / SS, py + (sy + 0.5) / SS, size);
          if (!colour) continue;
          r += colour[0];
          g += colour[1];
          b += colour[2];
          hits++;
        }
      }
      const i = row + 1 + px * 4;
      if (hits) {
        data[i] = Math.round(r / hits);
        data[i + 1] = Math.round(g / hits);
        data[i + 2] = Math.round(b / hits);
        data[i + 3] = Math.round((255 * hits) / (SS * SS));
      }
    }
  }
  return data;
}

function chunk(type, body) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length, 0);
  head.write(type, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])) >>> 0, 0);
  return Buffer.concat([head, body, crc]);
}

function png(size) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr.set([8, 6, 0, 0, 0], 8); // 8-bit RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(draw(size), { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

mkdirSync(out, { recursive: true });
for (const [name, size] of [
  ['tray.png', 32],
  ['icon.png', 256],
]) {
  writeFileSync(join(out, name), png(size));
  console.log(`wrote assets/${name} (${size}x${size})`);
}
