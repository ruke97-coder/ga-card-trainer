// Removes a card's name, cost (and champion level), rules text and stats by
// inpainting: only the ink (letters, digits, icons) is detected and filled
// in from the surrounding background, so borders, frames, shading and the
// cost circle's ring stay exactly as printed.
//
// Coordinates are pixels of the 500x700 card image, measured on PTM, CBL,
// ALC, DOA, FTC, MRC and AMB cards: name bar y 24-70, cost circle centred
// (55,52) r 25, champion cost circle (54,93) r 14, type line y 465-489,
// text box y 492-655, stat pills x 321-395 and 402-472 at y 634-663.

const W = 500;
const H = 700;

const NAME = { x: 84, y: 22, w: 340, h: 50 };
// Circles: r = area to clean; ring = [r0, r1] where the background colour is
// sampled (outside the digit, inside the rim).
const COST = { cx: 55, cy: 52, r: 20, ring: [14, 19] };
const LEVEL = { cx: 55, cy: 52, r: 24, ring: [19, 23] };
const CHAMP_COST = { cx: 52, cy: 93, r: 10, ring: [5, 9] };
const STAT_SLOTS = [
  { x: 320, y: 633, w: 77, h: 31 },
  { x: 400, y: 633, w: 74, h: 31 },
];
const TEXT = { x: 20, y: 491, w: 460, h: 166 };

export const ERASE_TEMPLATES = {
  default: { name: NAME, circles: [COST], text: TEXT, stats: STAT_SLOTS },
  champion: { name: NAME, circles: [LEVEL, CHAMP_COST], text: TEXT, stats: STAT_SLOTS },
  // Token layouts vary (text box starts 77-84% down), so start higher;
  // on some tokens this also clears the type line's words.
  token: { name: NAME, circles: [COST], text: { x: 20, y: 538, w: 460, h: 119 }, stats: STAT_SLOTS },
  // Masteries are full-art: name at the bottom, text over the lower art.
  mastery: { nameBox: { x: 20, y: 606, w: 460, h: 66 }, boxes: [{ x: 20, y: 380, w: 460, h: 228 }] },
};

// Full-art printings (Ultra Rare and promos) print the name and rules text over
// the art, so those are covered with boxes; cost and level digits are still
// cleaned from their circles, which sit in the usual place.
const FULL_ART = {
  nameBox: { x: 84, y: 22, w: 340, h: 50 },
  boxes: [{ x: 20, y: 468, w: 460, h: 197 }], // type line, rules text, flavour and stats
};

const lum = (d, i) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];

// Most common colour among the pixels accepted by `inside` (optionally
// ignoring near-white pixels: digits and glossy highlights on circles).
function modeColor(data, box, inside, skipWhite = false) {
  const buckets = new Map();
  for (let y = box.y; y < box.y + box.h; y++) {
    for (let x = box.x; x < box.x + box.w; x++) {
      if (!inside(x, y)) continue;
      const i = (y * W + x) * 4;
      if (skipWhite && Math.min(data[i], data[i + 1], data[i + 2]) > 190) continue;
      const key = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
      let b = buckets.get(key);
      if (!b) { b = [0, 0, 0, 0]; buckets.set(key, b); }
      b[0] += data[i]; b[1] += data[i + 1]; b[2] += data[i + 2]; b[3]++;
    }
  }
  let best = null;
  for (const b of buckets.values()) if (!best || b[3] > best[3]) best = b;
  return best ? [best[0] / best[3], best[1] / best[3], best[2] / best[3]] : [128, 128, 128];
}

// Push-pull fill: unknown pixels (weight 0) get a smooth blend of the known
// pixels around them, built from a pyramid of averages.
function pushPull(bw, bh, R, G, B, A) {
  const levels = [{ w: bw, h: bh, R, G, B, A }];
  while (levels[levels.length - 1].w > 1 || levels[levels.length - 1].h > 1) {
    const p = levels[levels.length - 1];
    const w = Math.ceil(p.w / 2); const h = Math.ceil(p.h / 2);
    const r = new Float32Array(w * h); const g = new Float32Array(w * h);
    const b = new Float32Array(w * h); const a = new Float32Array(w * h);
    for (let y = 0; y < p.h; y++) {
      for (let x = 0; x < p.w; x++) {
        const s = y * p.w + x; const t = (y >> 1) * w + (x >> 1); const wa = p.A[s];
        r[t] += p.R[s] * wa; g[t] += p.G[s] * wa; b[t] += p.B[s] * wa; a[t] += wa;
      }
    }
    for (let t = 0; t < w * h; t++) {
      if (a[t] > 0) { r[t] /= a[t]; g[t] /= a[t]; b[t] /= a[t]; }
      a[t] = Math.min(1, a[t]);
    }
    levels.push({ w, h, R: r, G: g, B: b, A: a });
  }
  for (let l = levels.length - 2; l >= 0; l--) {
    const p = levels[l]; const c = levels[l + 1];
    for (let y = 0; y < p.h; y++) {
      // bilinear sample of the coarser level
      const fy = Math.min(c.h - 1, Math.max(0, (y + 0.5) / 2 - 0.5));
      const y0 = Math.floor(fy); const y1 = Math.min(c.h - 1, y0 + 1); const ty = fy - y0;
      for (let x = 0; x < p.w; x++) {
        const s = y * p.w + x; const a = p.A[s];
        if (a >= 1) continue;
        const fx = Math.min(c.w - 1, Math.max(0, (x + 0.5) / 2 - 0.5));
        const x0 = Math.floor(fx); const x1 = Math.min(c.w - 1, x0 + 1); const tx = fx - x0;
        const k00 = y0 * c.w + x0; const k01 = y0 * c.w + x1; const k10 = y1 * c.w + x0; const k11 = y1 * c.w + x1;
        const lerp = (arr) => (arr[k00] * (1 - tx) + arr[k01] * tx) * (1 - ty) + (arr[k10] * (1 - tx) + arr[k11] * tx) * ty;
        p.R[s] = a * p.R[s] + (1 - a) * lerp(c.R);
        p.G[s] = a * p.G[s] + (1 - a) * lerp(c.G);
        p.B[s] = a * p.B[s] + (1 - a) * lerp(c.B);
        p.A[s] = 1;
      }
    }
  }
}

// Erase the ink inside `box`. `inside(x,y)` limits the area.
// - Strong ink (far from the background colour) forms shapes; faint shading
//   can't link a letter to a border because it isn't strong ink.
// - Shapes that touch the edge of the area and are long (borders, frame
//   edges), or are bigger than maxW x maxH, are kept.
// - Every other shape is erased with its whole bounding box (plus `grow`),
//   which also removes light text inside dark labels such as "Level 1+".
// - The hole is filled from clean background only (pixels within
//   `threshold` of the background colour).
function eraseInk(data, box, inside, { threshold = 90, strong = 200, maxW = 170, maxH = 44, grow = 2, keepEdge = true, bgInside = null } = {}) {
  const bw = box.w; const bh = box.h; const n = bw * bh;
  const bg = modeColor(data, box, bgInside || inside, !!bgInside);
  const region = new Uint8Array(n);
  const dist = new Uint16Array(n);
  for (let y = 0; y < bh; y++) {
    for (let x = 0; x < bw; x++) {
      const X = box.x + x; const Y = box.y + y;
      if (!inside(X, Y)) continue;
      const s = y * bw + x; region[s] = 1;
      const i = (Y * W + X) * 4;
      dist[s] = Math.abs(data[i] - bg[0]) + Math.abs(data[i + 1] - bg[1]) + Math.abs(data[i + 2] - bg[2]);
    }
  }
  const isInk = (s) => region[s] && dist[s] > strong;
  const kept = new Uint8Array(n);
  const erase = new Uint8Array(n);
  const seen = new Uint8Array(n); const stack = [];
  for (let s = 0; s < n; s++) {
    if (!isInk(s) || seen[s]) continue;
    const comp = []; let minx = bw; let maxx = 0; let miny = bh; let maxy = 0;
    stack.push(s); seen[s] = 1;
    while (stack.length) {
      const q = stack.pop(); comp.push(q);
      const qx = q % bw; const qy = (q - qx) / bw;
      if (qx < minx) minx = qx; if (qx > maxx) maxx = qx; if (qy < miny) miny = qy; if (qy > maxy) maxy = qy;
      if (qx > 0 && isInk(q - 1) && !seen[q - 1]) { seen[q - 1] = 1; stack.push(q - 1); }
      if (qx < bw - 1 && isInk(q + 1) && !seen[q + 1]) { seen[q + 1] = 1; stack.push(q + 1); }
      if (qy > 0 && isInk(q - bw) && !seen[q - bw]) { seen[q - bw] = 1; stack.push(q - bw); }
      if (qy < bh - 1 && isInk(q + bw) && !seen[q + bw]) { seen[q + bw] = 1; stack.push(q + bw); }
    }
    let touches = false;
    if (keepEdge) for (const q of comp) {
      const qx = q % bw; const qy = (q - qx) / bw;
      if (qx === 0 || qy === 0 || qx === bw - 1 || qy === bh - 1
        || !region[q - 1] || !region[q + 1] || !region[q - bw] || !region[q + bw]) { touches = true; break; }
    }
    const cw = maxx - minx + 1; const ch = maxy - miny + 1;
    const long = cw > 60 || ch > 50; // borders and frame edges are long; stray letters are not
    if ((touches && long) || cw > maxW || ch > maxH) { for (const q of comp) kept[q] = 1; continue; }
    for (let y = Math.max(0, miny - grow); y <= Math.min(bh - 1, maxy + grow); y++) {
      for (let x = Math.max(0, minx - grow); x <= Math.min(bw - 1, maxx + grow); x++) erase[y * bw + x] = 1;
    }
  }
  const R = new Float32Array(n); const G = new Float32Array(n); const B = new Float32Array(n); const A = new Float32Array(n);
  let any = false; let known = 0;
  for (let s = 0; s < n; s++) {
    if (!region[s] || kept[s]) erase[s] = 0;
    const x = s % bw; const y = (s - x) / bw; const i = ((box.y + y) * W + box.x + x) * 4;
    R[s] = data[i]; G[s] = data[i + 1]; B[s] = data[i + 2];
    A[s] = region[s] && !erase[s] && dist[s] <= threshold ? 1 : 0;
    if (A[s]) known++;
    if (erase[s]) any = true;
  }
  if (!any) return;
  if (!known) { // nothing clean to sample: use the area's main colour
    for (let s = 0; s < n; s++) if (region[s]) { R[s] = bg[0]; G[s] = bg[1]; B[s] = bg[2]; A[s] = 1; }
  }
  pushPull(bw, bh, R, G, B, A);
  for (let s = 0; s < n; s++) {
    if (!erase[s]) continue;
    const x = s % bw; const y = (s - x) / bw; const i = ((box.y + y) * W + box.x + x) * 4;
    data[i] = R[s]; data[i + 1] = G[s]; data[i + 2] = B[s];
  }
}

// A slot holds a stat pill if its upper rows (over the light text box) are mostly dark.
function hasPill(data, slot) {
  let dark = 0; let n = 0;
  for (let y = slot.y + 4; y <= slot.y + 14; y += 2) {
    for (let x = slot.x + 8; x < slot.x + slot.w - 8; x += 2) { n++; if (lum(data, (y * W + x) * 4) < 80) dark++; }
  }
  return dark / n > 0.3; // icons and digits cover part of a pill; plain text box is ~0
}

const inRect = (r, x, y) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;

function drawBox(g, img, reg) {
  const r = 10;
  g.save();
  g.beginPath();
  g.moveTo(reg.x + r, reg.y);
  g.arcTo(reg.x + reg.w, reg.y, reg.x + reg.w, reg.y + reg.h, r);
  g.arcTo(reg.x + reg.w, reg.y + reg.h, reg.x, reg.y + reg.h, r);
  g.arcTo(reg.x, reg.y + reg.h, reg.x, reg.y, r);
  g.arcTo(reg.x, reg.y, reg.x + reg.w, reg.y, r);
  g.closePath();
  g.clip();
  g.filter = 'blur(14px)'; g.drawImage(img, 0, 0, W, H); g.filter = 'none';
  g.fillStyle = 'rgba(14,16,22,0.82)'; g.fillRect(reg.x, reg.y, reg.w, reg.h);
  g.strokeStyle = 'rgba(255,255,255,0.18)'; g.lineWidth = 2; g.stroke();
  g.restore();
}

// Draws the erased card onto `canvas`. Returns false if the image pixels
// can't be read (no CORS), so the caller can fall back to another view.
// opts.keepName: leave the name visible (after the name question).
// opts.fullArt: the printing is full-art; cover name and text with boxes.
export function eraseCard(img, canvas, kind, opts = {}) {
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext('2d');
  g.drawImage(img, 0, 0, W, H);
  let imageData;
  try { imageData = g.getImageData(0, 0, W, H); } catch { return false; }
  const data = imageData.data;
  const base = ERASE_TEMPLATES[kind] || ERASE_TEMPLATES.default;
  const t = opts.fullArt && kind !== 'mastery' ? { ...FULL_ART, circles: base.circles } : base;

  // Stat pills: erase light marks (digits, icons) inside each pill present.
  const pills = (t.stats || []).filter((slot) => hasPill(data, slot));
  // Rules text: everything in the text box except the pills.
  if (t.text) {
    const inPill = (x, y) => pills.some((p) => inRect(p, x, y));
    eraseInk(data, t.text, (x, y) => !inPill(x, y), { maxW: 440, maxH: 150 });
  }
  for (const p of pills) {
    const cy = p.y + p.h / 2; const rr = p.h / 2 - 5; // inside the pill's light outline
    const inside = (x, y) => {
      const dx = x < p.x + rr ? p.x + rr - x : x > p.x + p.w - rr ? x - (p.x + p.w - rr) : 0;
      return dx * dx + (y - cy) ** 2 <= rr * rr;
    };
    eraseInk(data, p, inside, { threshold: 70, strong: 120, maxW: 80, maxH: 40, grow: 1, keepEdge: false });
  }
  if (t.name && !opts.keepName) eraseInk(data, t.name, () => true, { maxW: 330, maxH: 44 });
  for (const c of t.circles || []) {
    const box = { x: Math.floor(c.cx - c.r), y: Math.floor(c.cy - c.r), w: Math.ceil(c.r * 2) + 1, h: Math.ceil(c.r * 2) + 1 };
    const d2 = (x, y) => (x - c.cx) ** 2 + (y - c.cy) ** 2;
    eraseInk(data, box, (x, y) => d2(x, y) <= c.r * c.r, {
      threshold: 110, strong: 160, maxW: 60, maxH: 60, grow: 2, keepEdge: false,
      bgInside: (x, y) => d2(x, y) >= c.ring[0] ** 2 && d2(x, y) <= c.ring[1] ** 2,
    });
  }
  g.putImageData(imageData, 0, 0);
  for (const b of t.boxes || []) drawBox(g, img, b);
  if (t.nameBox && !opts.keepName) drawBox(g, img, t.nameBox);
  return true;
}
