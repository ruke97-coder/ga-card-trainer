// Erases a card's name, cost (and champion level), rules text and stats,
// keeping the art, frame, element, type line and footer. Each region is
// filled with its own most common colour, so it reads as an empty frame.
//
// Coordinates are pixels of the 500x700 card image, measured on PTM, CBL
// and ALC cards: name bar y 24-70, cost circle centred (55,52) r 25,
// champion cost circle (54,93) r 14, type line y 465-489, text box
// y 492-655, stat pills x 321-395 and 402-472 at y 634-663.

const W = 500;
const H = 700;

const NAME = { x: 84, y: 24, w: 338, h: 46, r: 8 };
// Circles: fill radius, and a ring (r0..r1) to sample the body colour from,
// avoiding the digit in the middle.
const COST = { cx: 55, cy: 52, fill: 25, r0: 15, r1: 22 };
const CHAMP_COST = { cx: 54, cy: 93, fill: 14, r0: 9, r1: 12 };
// Stat pills (power, life, durability) sit in two slots over the bottom
// edge of the text box. A slot is erased only if a dark pill is there.
const STAT_SLOTS = [
  { x: 320, y: 633, w: 77, h: 31 },
  { x: 400, y: 633, w: 74, h: 31 },
];
const TEXT = { x: 22, y: 492, w: 456, h: 163, r: 6 };

export const ERASE_TEMPLATES = {
  default: { name: NAME, circles: [COST], text: TEXT, stats: STAT_SLOTS },
  champion: { name: NAME, circles: [COST, CHAMP_COST], text: TEXT, stats: STAT_SLOTS },
  // Token layouts vary (text box starts 77-84% down), so erase from higher up;
  // this can also cover a token's type line.
  token: { name: NAME, circles: [COST], text: { x: 22, y: 538, w: 456, h: 117, r: 6 }, stats: STAT_SLOTS },
  // Masteries are full-art with text over the lower art: darken that band.
  mastery: { name: { x: 20, y: 606, w: 460, h: 66, r: 8, dim: true }, text: { x: 20, y: 380, w: 460, h: 228, r: 8, dim: true } },
};

const lum = (d, i) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];

function modeColor(data, x0, y0, w, h, round) {
  const buckets = new Map();
  const cx = x0 + w / 2; const cy = y0 + h / 2; const r2 = (w / 2) ** 2;
  for (let y = Math.max(0, Math.floor(y0)); y < Math.min(H, y0 + h); y += 1) {
    for (let x = Math.max(0, Math.floor(x0)); x < Math.min(W, x0 + w); x += 2) {
      if (round && (x - cx) ** 2 + (y - cy) ** 2 > r2) continue;
      const i = (y * W + x) * 4;
      const key = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
      let b = buckets.get(key);
      if (!b) { b = [0, 0, 0, 0]; buckets.set(key, b); }
      b[0] += data[i]; b[1] += data[i + 1]; b[2] += data[i + 2]; b[3]++;
    }
  }
  let best = null;
  for (const b of buckets.values()) if (!best || b[3] > best[3]) best = b;
  if (!best) return 'rgb(128,128,128)';
  return `rgb(${Math.round(best[0] / best[3])},${Math.round(best[1] / best[3])},${Math.round(best[2] / best[3])})`;
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

// A slot holds a pill if its upper rows (over the light text box) are mostly dark.
function hasPill(data, slot) {
  let dark = 0; let n = 0;
  for (let y = slot.y + 4; y <= slot.y + 14; y += 2) {
    for (let x = slot.x + 8; x < slot.x + slot.w - 8; x += 2) { n++; if (lum(data, (y * W + x) * 4) < 80) dark++; }
  }
  return dark / n > 0.45;
}

function ringColor(data, c) {
  let r = 0; let g = 0; let b = 0; const buckets = new Map();
  for (let y = c.cy - c.r1; y <= c.cy + c.r1; y++) {
    for (let x = c.cx - c.r1; x <= c.cx + c.r1; x++) {
      const d2 = (x - c.cx) ** 2 + (y - c.cy) ** 2;
      if (d2 < c.r0 ** 2 || d2 > c.r1 ** 2) continue;
      const i = (y * W + x) * 4;
      const key = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
      let bk = buckets.get(key);
      if (!bk) { bk = [0, 0, 0, 0]; buckets.set(key, bk); }
      bk[0] += data[i]; bk[1] += data[i + 1]; bk[2] += data[i + 2]; bk[3]++;
    }
  }
  // Average the three most common colours, so the fill keeps the circle's shading.
  const top = [...buckets.values()].sort((p, q) => q[3] - p[3]).slice(0, 3);
  let n = 0;
  for (const t of top) { r += t[0]; g += t[1]; b += t[2]; n += t[3]; }
  return n ? `rgb(${Math.round(r / n)},${Math.round(g / n)},${Math.round(b / n)})` : 'rgb(40,40,40)';
}

// Draws the erased card onto `canvas`. Returns false if the image pixels
// can't be read (no CORS), so the caller can fall back to another view.
export function eraseCard(img, canvas, kind) {
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext('2d');
  g.drawImage(img, 0, 0, W, H);
  let data;
  try { data = g.getImageData(0, 0, W, H).data; } catch { return false; }
  const t = ERASE_TEMPLATES[kind] || ERASE_TEMPLATES.default;

  const fillRect = (reg) => {
    if (reg.dim) {
      g.save(); roundRect(g, reg.x, reg.y, reg.w, reg.h, reg.r); g.clip();
      g.filter = 'blur(12px)'; g.drawImage(img, 0, 0, W, H); g.filter = 'none';
      g.fillStyle = 'rgba(12,14,20,0.85)'; g.fill(); g.restore();
      return;
    }
    g.fillStyle = modeColor(data, reg.x, reg.y, reg.w, reg.h, false);
    roundRect(g, reg.x, reg.y, reg.w, reg.h, reg.r);
    g.fill();
  };

  // Stats need the original pixels, so check the slots before painting.
  const pills = (t.stats || []).filter((slot) => hasPill(data, slot));
  const pillColors = pills.map((slot) => modeColor(data, slot.x, slot.y + 4, slot.w, 12, false));
  if (t.text) fillRect(t.text);
  pills.forEach((slot, k) => {
    g.fillStyle = pillColors[k];
    roundRect(g, slot.x, slot.y, slot.w, slot.h, slot.h / 2);
    g.fill();
  });
  if (t.name) fillRect(t.name);
  for (const c of t.circles || []) {
    g.fillStyle = ringColor(data, c);
    g.beginPath(); g.arc(c.cx, c.cy, c.fill, 0, Math.PI * 2); g.fill();
  }
  return true;
}
