// Draw the Idea Tryouts mark and write every icon file from it.
//
//   npm run icons
//
// The mark: a tower rising into view, two of its windows cut out so that it looks back at you. A
// city and an agent in four flat shapes and two colours, no gradient, no shadow (decision 489).
//
// Every size is drawn for itself: each edge is moved onto a whole pixel, and both halves by the
// same amount, so the tower stays even and its edges sharp. The shapes are rounded rectangles,
// filled 8 x 8 samples a pixel and written as PNG with node:zlib; there is no image library.
//
// Writes, under client/public (Vite copies them into the build):
//   agent-city.ico               16 to 256 px, every taskbar scale included: the taskbar and
//                                Start menu (scripts/shortcut.ps1, scripts/window-icon.ps1) and
//                                the pages' tab icon, which picks the size made for its screen
//   icon-192.png, icon-512.png   the web app manifest's icons, and the README's
//   icon-maskable-512.png        green to the edges, the roof and the windows inside the 80%
//                                circle a launcher may crop to
//   icon.svg                     the top of the page in a narrow window, and whatever wants a
//                                scalable file
import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "client", "public");

const GREEN = "#12775c";
const CREAM = "#fff6e3";
/** The drawing's own grid. */
const GRID = 96;
const TILE_CORNER = 21.5;

/**
 * The mark as rounded rectangles, back to front, for a tile `n` pixels wide. `share` draws the
 * tower smaller about the middle (the maskable icon); its wall always runs off the bottom.
 */
function shapes(n, { share = 1, corner = TILE_CORNER, snap = true } = {}) {
  const u = (n / GRID) * share;
  const whole = snap ? Math.round : (v) => v;
  const mid = n / 2;
  const down = (y) => whole(mid + (y - GRID / 2) * u);
  const across = (half, y1, y2, r, fill) => {
    const k = whole(half * u);
    return { x: mid - k, y: y1, w: 2 * k, h: y2 - y1, r: r * u, fill };
  };
  const roof = down(24);
  const under = Math.max(roof + 2, down(39));
  // A window: its inner edge, its width and its height, each at least what a pixel can show.
  const inner = Math.max(1, whole(6 * u));
  const wide = Math.max(2, whole(12 * u));
  const top = down(52);
  const tall = Math.max(3, whole(22 * u));
  const pane = (x) => ({ x, y: top, w: wide, h: tall, r: wide / 2, fill: GREEN });
  return [
    { x: 0, y: 0, w: n, h: n, r: (corner * n) / GRID, fill: GREEN },
    across(28, under - 1, n, 0, CREAM),
    across(36, roof, under, 5, CREAM),
    pane(mid - inner - wide),
    pane(mid + inner),
  ];
}

const rgb = (hex) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));

function inside({ x, y, w, h, r }, px, py) {
  if (px < x || py < y || px > x + w || py > y + h) return false;
  const dx = Math.max(x + r - px, px - (x + w - r), 0);
  const dy = Math.max(y + r - py, py - (y + h - r), 0);
  return dx * dx + dy * dy <= r * r || dx === 0 || dy === 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

const SAMPLES = 8;

function png(n, options) {
  const list = shapes(n, options).map((s) => ({ ...s, colour: rgb(s.fill) }));
  const [tile, ...marks] = list;
  const rows = Buffer.alloc(n * (n * 4 + 1));
  for (let y = 0; y < n; y += 1) {
    for (let x = 0; x < n; x += 1) {
      const sum = [0, 0, 0];
      let hit = 0;
      for (let s = 0; s < SAMPLES * SAMPLES; s += 1) {
        const px = x + ((s % SAMPLES) + 0.5) / SAMPLES;
        const py = y + (Math.floor(s / SAMPLES) + 0.5) / SAMPLES;
        if (!inside(tile, px, py)) continue;
        hit += 1;
        const { colour } = marks.findLast((m) => inside(m, px, py)) ?? tile;
        for (const i of [0, 1, 2]) sum[i] += colour[i];
      }
      const at = y * (n * 4 + 1) + 1 + x * 4;
      for (const i of [0, 1, 2]) rows[at + i] = hit > 0 ? Math.round(sum[i] / hit) : 0;
      rows[at + 3] = Math.round((255 * hit) / (SAMPLES * SAMPLES));
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(n, 0);
  header.writeUInt32BE(n, 4);
  header[8] = 8; // bits per channel
  header[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** An .ico of PNG images (Windows Vista and later read these at every size). */
function ico(sizes) {
  const images = sizes.map((size) => png(size));
  const head = Buffer.alloc(6 + 16 * sizes.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(sizes.length, 4);
  let offset = head.length;
  sizes.forEach((size, i) => {
    const at = 6 + 16 * i;
    head[at] = size >= 256 ? 0 : size;
    head[at + 1] = size >= 256 ? 0 : size;
    head.writeUInt16LE(1, at + 4); // planes
    head.writeUInt16LE(32, at + 6); // bits per pixel
    head.writeUInt32LE(images[i].length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += images[i].length;
  });
  return Buffer.concat([head, ...images]);
}

function svg() {
  const f = (v) => String(Math.round(v * 100) / 100);
  const [tile, ...marks] = shapes(GRID, { snap: false });
  const rect = (s) =>
    `<rect x="${f(s.x)}" y="${f(s.y)}" width="${f(s.w)}" height="${f(s.h)}" rx="${f(s.r)}" fill="${s.fill}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${GRID} ${GRID}" role="img"><title>Idea Tryouts</title><clipPath id="tile"><rect width="${GRID}" height="${GRID}" rx="${f(tile.r)}"/></clipPath><g clip-path="url(#tile)">${rect(tile)}${marks.map(rect).join("")}</g></svg>\n`;
}

// The taskbar at 100, 125, 150 and 200% (24, 30, 36, 48), the window and list sizes around them,
// and 256 for large views.
writeFileSync(path.join(out, "agent-city.ico"), ico([16, 20, 24, 30, 32, 36, 40, 48, 64, 256]));
writeFileSync(path.join(out, "icon-192.png"), png(192));
writeFileSync(path.join(out, "icon-512.png"), png(512));
writeFileSync(path.join(out, "icon-maskable-512.png"), png(512, { share: 0.84, corner: 0 }));
writeFileSync(path.join(out, "icon.svg"), svg());
process.stdout.write(`Icons written to ${path.relative(root, out)}\n`);
