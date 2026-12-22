// Removes a card's name, cost, level, rules text and stats from its image while
// keeping the design. Coordinates are pixels of the 500x700 card image.
// - Rules text: the panel under the type bar is repainted from a smooth surface
//   fitted to its own background, so letters, yellow cost bubbles, bonus labels
//   and the watermark all go. The frame and stat pills are kept.
// - Name, cost, level, stats: only the characters are masked, then filled from
//   the clean pixels around them. Banner ornaments and the coin's gloss stay.
// - Full-art cards have no panel, so their name and text get boxes.
const W = 500;
const H = 700;
const NAME = { x: 84, y: 22, w: 332, h: 50 };
const PANEL = { x: 20, w: 460, bottom: 657 };
const BOX = { name: { x: 84, y: 22, w: 332, h: 48 }, text: { x: 20, y: 468, w: 460, h: 197 } };
const MASTERY = { name: { x: 20, y: 606, w: 460, h: 66 }, text: { x: 20, y: 380, w: 460, h: 228 } };
// Digits: area to search, brightness (as a share of the brightest pixel, which
// is the digit's white) and the margin around it.
const COST = { x: 33, y: 38, w: 44, h: 30, min: 0.68, seed: 0.92, grow: 4, outline: true, r: 19 };
const LEVEL = { x: 31, y: 34, w: 48, h: 36, min: 0.25, seed: 0.6, grow: 2, r: 21 };
const CHAMP_COST = { x: 42, y: 82, w: 21, h: 21, min: 0.68, seed: 0.9, grow: 3 };

const lum = (d, i) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
const low = (d, i) => Math.min(d[i], d[i + 1], d[i + 2]);
const chroma = (d, i) => Math.max(d[i], d[i + 1], d[i + 2]) - low(d, i);
const idx = (b, s) => ((b.y + Math.floor(s / b.w)) * W + b.x + (s % b.w)) * 4;

// Connected shapes (8-way) of a mask, with their bounds.
function shapes(m, w, h) {
  const seen = new Uint8Array(w * h);
  const out = [];
  for (let s0 = 0; s0 < w * h; s0++) {
    if (!m[s0] || seen[s0]) continue;
    const c = { px: [s0], x0: w, x1: 0, y0: h, y1: 0 };
    seen[s0] = 1;
    for (let k = 0; k < c.px.length; k++) {
      const x = c.px[k] % w;
      const y = (c.px[k] - x) / w;
      c.x0 = Math.min(c.x0, x); c.x1 = Math.max(c.x1, x);
      c.y0 = Math.min(c.y0, y); c.y1 = Math.max(c.y1, y);
      for (let ny = Math.max(0, y - 1); ny <= Math.min(h - 1, y + 1); ny++) {
        for (let nx = Math.max(0, x - 1); nx <= Math.min(w - 1, x + 1); nx++) {
          const t = ny * w + nx;
          if (m[t] && !seen[t]) { seen[t] = 1; c.px.push(t); }
        }
      }
    }
    c.w = c.x1 - c.x0 + 1; c.h = c.y1 - c.y0 + 1;
    out.push(c);
  }
  return out;
}

function grow(m, w, h, r) {
  const out = new Uint8Array(w * h);
  for (let s = 0; s < w * h; s++) {
    if (!m[s]) continue;
    const x = s % w;
    const y = (s - x) / w;
    for (let ny = Math.max(0, y - r); ny <= Math.min(h - 1, y + r); ny++) {
      for (let nx = Math.max(0, x - r); nx <= Math.min(w - 1, x + r); nx++) {
        if ((nx - x) ** 2 + (ny - y) ** 2 <= r * r + 1) out[ny * w + nx] = 1;
      }
    }
  }
  return out;
}

// Fill the masked pixels of box b by relaxing from the clean pixels around
// them (smooth, seamless at the edge). skip = pixels that must not bleed in.
function patch(data, b, mask, skip) {
  const n = b.w * b.h;
  const todo = [];
  for (let s = 0; s < n; s++) if (mask[s]) todo.push(s);
  if (!todo.length) return;
  const val = new Float32Array(n * 3);
  const ok = new Uint8Array(n);
  for (let s = 0; s < n; s++) {
    if (mask[s] || (skip && skip[s])) continue;
    ok[s] = 1;
    for (let c = 0; c < 3; c++) val[s * 3 + c] = data[idx(b, s) + c];
  }
  const near = (s) => {
    const x = s % b.w;
    return [x > 0 ? s - 1 : -1, x < b.w - 1 ? s + 1 : -1, s - b.w, s + b.w < n ? s + b.w : -1];
  };
  // first pass: grow inwards ring by ring; then relax to a smooth surface
  let left = todo;
  while (left.length) {
    const ring = [];
    const rest = [];
    for (const s of left) {
      const nb = near(s).filter((t) => t >= 0 && ok[t]);
      if (!nb.length) { rest.push(s); continue; }
      for (let c = 0; c < 3; c++) val[s * 3 + c] = nb.reduce((a, t) => a + val[t * 3 + c], 0) / nb.length;
      ring.push(s);
    }
    if (!ring.length) { // walled in by skipped pixels: use those after all
      const s = left.find((q) => near(q).some((t) => t >= 0 && !mask[t]));
      if (s === undefined) return;
      for (const t of near(s)) if (t >= 0 && !mask[t]) { ok[t] = 1; for (let c = 0; c < 3; c++) val[t * 3 + c] = data[idx(b, t) + c]; }
      continue;
    }
    for (const s of ring) ok[s] = 1;
    left = rest;
  }
  const nbs = todo.map((s) => near(s).filter((t) => t >= 0 && ok[t]));
  for (let it = 0; it < 120; it++) {
    for (let k = 0; k < todo.length; k++) {
      const nb = nbs[k];
      for (let c = 0; c < 3; c++) {
        let a = 0;
        for (const t of nb) a += val[t * 3 + c];
        const p = todo[k] * 3 + c;
        val[p] += 1.6 * (a / nb.length - val[p]);
      }
    }
  }
  for (const s of todo) for (let c = 0; c < 3; c++) data[idx(b, s) + c] = val[s * 3 + c];
}

// Smooth background of a box: a cubic surface per colour channel, fitted to the
// most common colour and refined while ignoring everything that isn't it.
function surface(data, b) {
  const { w, h } = b;
  // the 10 cubic terms, precomputed per column and row
  const U = new Float64Array(w); const V = new Float64Array(h);
  for (let x = 0; x < w; x++) U[x] = (2 * x) / w - 1;
  for (let y = 0; y < h; y++) V[y] = (2 * y) / h - 1;
  const bins = new Map();
  const cap = Math.ceil(w / 2) * Math.ceil(h / 2);
  const F = new Float64Array(cap * 10); const P = new Float64Array(cap * 3);
  let np = 0;
  for (let y = 0; y < h; y += 2) {
    for (let x = 0; x < w; x += 2) {
      const i = ((b.y + y) * W + b.x + x) * 4; const u = U[x]; const v = V[y]; const o = np * 10;
      F[o] = 1; F[o + 1] = u; F[o + 2] = v; F[o + 3] = u * u; F[o + 4] = u * v; F[o + 5] = v * v;
      F[o + 6] = u * u * u; F[o + 7] = u * u * v; F[o + 8] = u * v * v; F[o + 9] = v * v * v;
      P[np * 3] = data[i]; P[np * 3 + 1] = data[i + 1]; P[np * 3 + 2] = data[i + 2]; np++;
      const key = ((data[i] >> 4) << 8) | ((data[i + 1] >> 4) << 4) | (data[i + 2] >> 4);
      let e = bins.get(key); if (!e) { e = [0, 0, 0, 0]; bins.set(key, e); }
      e[0] += data[i]; e[1] += data[i + 1]; e[2] += data[i + 2]; e[3]++;
    }
  }
  const means = [...bins.values()].map((e) => [e[0] / e[3], e[1] / e[3], e[2] / e[3], e[3]]);
  const support = (m) => means.reduce((a, o) => a + (Math.abs(o[0] - m[0]) + Math.abs(o[1] - m[1]) + Math.abs(o[2] - m[2]) < 45 ? o[3] : 0), 0);
  const top = means.sort((p, q) => q[3] - p[3]).slice(0, 12).map((m) => [m, support(m)]).sort((p, q) => q[1] - p[1])[0][0];
  const C = [0, 1, 2].map((c) => { const k = new Float64Array(10); k[0] = top[c]; return k; });
  let limit = 45; let spread = 6;
  const ds = new Float64Array(np); const M = new Float64Array(130);
  for (let it = 0; it < 6; it++) {
    M.fill(0); let nd = 0;
    const [A, B, D] = C;
    for (let p = 0; p < np; p++) {
      const o = p * 10; let s0 = 0; let s1 = 0; let s2 = 0;
      for (let j = 0; j < 10; j++) { const f = F[o + j]; s0 += A[j] * f; s1 += B[j] * f; s2 += D[j] * f; }
      const r0 = P[p * 3]; const r1 = P[p * 3 + 1]; const r2 = P[p * 3 + 2];
      const d = Math.abs(r0 - s0) + Math.abs(r1 - s1) + Math.abs(r2 - s2);
      if (d > limit) continue;
      ds[nd++] = d;
      for (let r = 0; r < 10; r++) {
        const f = F[o + r]; const m = r * 13;
        for (let c = r; c < 10; c++) M[m + c] += f * F[o + c];
        M[m + 10] += f * r0; M[m + 11] += f * r1; M[m + 12] += f * r2;
      }
    }
    if (nd < 40) break;
    for (let r = 0; r < 10; r++) { for (let c = 0; c < r; c++) M[r * 13 + c] = M[c * 13 + r]; M[r * 14] += 1e-3 * nd; }
    for (let c = 0; c < 10; c++) for (let r = 0; r < 10; r++) {
      if (r === c) continue;
      const q = M[r * 13 + c] / M[c * 14];
      for (let k = c; k < 13; k++) M[r * 13 + k] -= q * M[c * 13 + k];
    }
    for (let c = 0; c < 3; c++) for (let r = 0; r < 10; r++) C[c][r] = M[r * 13 + 10 + c] / M[r * 14];
    const sorted = ds.slice(0, nd).sort();
    spread = Math.max(3, sorted[nd >> 1]);
    limit = it < 3 ? 45 : Math.min(45, Math.max(14, spread * 3.5));
  }
  const n = w * h; const val = new Float32Array(n * 3); const dist = new Float32Array(n);
  for (let y = 0; y < h; y++) {
    const v = V[y];
    for (let c = 0; c < 3; c++) {
      const k = C[c]; // along a row the surface is a cubic in u
      const a0 = k[0] + v * (k[2] + v * (k[5] + v * k[9])); const a1 = k[1] + v * (k[4] + v * k[8]); const a2 = k[3] + v * k[7]; const a3 = k[6];
      for (let x = 0; x < w; x++) {
        const s = y * w + x; const u = U[x]; const z = a0 + u * (a1 + u * (a2 + u * a3));
        val[s * 3 + c] = z; dist[s] += Math.abs(data[((b.y + y) * W + b.x + x) * 4 + c] - val[s * 3 + c]);
      }
    }
  }
  return { val, dist, spread };
}

// Bottom edge of the type bar: a dark line all the way under it, just above the
// rules text. Its height differs on tokens; full-art cards don't have one.
function findTypeBar(data) {
  for (let y = 482; y < 605; y++) {
    let hit = 0;
    for (let x = 62; x < 190; x += 2) {
      const here = lum(data, (y * W + x) * 4);
      const above = lum(data, ((y - 4) * W + x) * 4);
      // a bonus label can start 4px under the line
      const below = Math.max(lum(data, ((y + 2) * W + x) * 4), lum(data, ((y + 3) * W + x) * 4));
      if (Math.min(above, below) - here > 35) hit++;
    }
    if (hit >= 52) return y; // of 64; the first line of text can sit right under it
  }
  return -1;
}

// Is there a real text panel under the type bar? On a framed card over half of
// it is plain background; where text sits on the art it's about a third at most.
function plainPanel(data, bar) {
  const b = { x: 34, y: bar + 24, w: 430, h: 606 - bar };
  const { dist } = surface(data, b);
  let plain = 0;
  for (const d of dist) if (d < 24) plain++;
  return plain > dist.length * 0.43;
}

function erasePanel(data, top) {
  const b = { x: PANEL.x, y: top, w: PANEL.w, h: PANEL.bottom - top };
  const n = b.w * b.h;
  const { val, dist, spread } = surface(data, b);
  const strong = dist.map((d) => (d > Math.max(70, spread * 8) ? 1 : 0));
  // Frame and pills are the large shapes that reach the edge of the area.
  const frame = new Uint8Array(n);
  for (const c of shapes(strong, b.w, b.h)) {
    const edge = c.x0 === 0 || c.y0 === 0 || c.x1 === b.w - 1 || c.y1 === b.h - 1;
    if (edge && (c.w > 60 || c.h > b.h * 0.45)) for (const s of c.px) frame[s] = 1;
  }
  const near = grow(frame, b.w, b.h, 2);
  const soft = grow(frame, b.w, b.h, 3);
  // inside the border lines only text can reach the frame: always repaint
  for (let y = 3; y < 632 - top; y++) {
    for (let x = y < 20 ? 24 : 13; x < (y < 20 ? 410 : 448); x++) near[y * b.w + x] = soft[y * b.w + x] = 0;
  }
  const grain = Math.min(3, spread * 0.6);
  for (let s = 0; s < n; s++) {
    if (near[s]) continue;
    const a = soft[s] ? 0.5 : 1;
    const h = Math.sin(s * 12.9898) * 43758.5453;
    const g = (h - Math.floor(h) - 0.5) * 2 * grain;
    for (let c = 0; c < 3; c++) data[idx(b, s) + c] = data[idx(b, s) + c] * (1 - a) + (val[s * 3 + c] + g) * a;
  }
}

// Letters are near-black, letter-sized and share one line; ornaments are
// coloured, off the line, or larger. Returns false if no name was found.
function eraseName(data) {
  const b = NAME;
  const n = b.w * b.h;
  const { val, dist, spread } = surface(data, b);
  const dark = new Uint8Array(n);
  for (let s = 0; s < n; s++) {
    const i = idx(b, s);
    dark[s] = lum(data, i) < 85 && chroma(data, i) < 45 && lum(val, s * 3) - lum(data, i) > 60 ? 1 : 0;
  }
  // drop the banner's edge lines, so a "g" that touches one stays a letter
  for (let y = 0; y < b.h; y++) {
    let k = 0;
    for (let x = 60; x < b.w - 60; x++) k += dark[y * b.w + x];
    if (k > (b.w - 120) * (y < 10 || y > 39 ? 0.25 : 0.6)) dark.fill(0, y * b.w, (y + 1) * b.w);
  }
  const all = shapes(dark, b.w, b.h).filter((c) => c.px.length >= 3 && c.w <= 60 && c.h <= 32);
  const body = all.filter((c) => c.h >= 9 && c.y0 >= 10 && c.y1 <= 43 && c.x1 > b.w * 0.2 && c.x0 < b.w * 0.8);
  if (!body.length) return false;
  const mid = (list) => list.sort((p, q) => p - q)[list.length >> 1];
  const y0 = mid(body.map((c) => c.y0));
  const y1 = mid(body.map((c) => c.y1));
  // Ornaments run in from the banner's ends. Looking only at the rows between
  // the line's top and baseline keeps a "y" that touches the banner's bottom
  // edge from being taken for one.
  const orn = new Uint8Array(n);
  const inRows = (s) => { const y = Math.floor(s / b.w); return y >= y0 && y <= y1; };
  for (const c of shapes(dist.map((d, s) => (d > 150 && inRows(s) ? 1 : 0)), b.w, b.h)) {
    if (c.x0 === 0 || c.x1 === b.w - 1) for (const s of c.px) orn[s] = 1;
  }
  const onLine = all.filter((c) => !c.px.some((s) => orn[s]) && c.y0 >= y0 - 9 && c.y1 <= y1 + 9 && c.y0 <= y1 + 3 && c.y1 >= y0 - 8);
  // letters run outwards from the middle; gaps between words are up to 12px
  const centre = b.w / 2;
  const gap = (c) => Math.max(0, c.x0 - centre, centre - c.x1);
  const run = [onLine.sort((p, q) => gap(p) - gap(q))[0]];
  if (!run[0] || gap(run[0]) > 60) return false;
  let { x0, x1 } = run[0];
  // Near the ends, only shapes standing on the baseline count as letters. A
  // letter can be split into parts, so its whole column of ink is measured.
  const stands = (c) => {
    let t = c.y0;
    let u = c.y1;
    for (const o of onLine) {
      const over = Math.min(o.x1, c.x1) - Math.max(o.x0, c.x0) + 1;
      if (over >= Math.min(o.w, c.w) * 0.6) { t = Math.min(t, o.y0); u = Math.max(u, o.y1); }
    }
    return u - t >= 8 && t <= y0 + 4 && u >= y1 - 2;
  };
  onLine.sort((p, q) => gap(p) - gap(q));
  for (const c of onLine) {
    const end = c.x0 < 45 || c.x1 > b.w - 45;
    const max = end ? 14 : 30;
    if (c === run[0] || c.x0 > x1 + max || c.x1 < x0 - max || (end && !stands(c))) continue;
    run.push(c); x0 = Math.min(x0, c.x0); x1 = Math.max(x1, c.x1);
  }
  // then dots and marks between them
  for (const c of onLine) if (!run.includes(c) && c.x0 >= x0 && c.x1 <= x1) run.push(c);
  const core = new Uint8Array(n);
  for (const c of run) for (const s of c.px) core[s] = 1;
  const mask = grow(core, b.w, b.h, 3);
  // add thin strokes and soft edges next to a letter; keep everything else
  const far = dist.map((d) => (d > Math.max(24, spread * 3) ? 1 : 0));
  const reach = grow(core, b.w, b.h, 6);
  for (const c of shapes(far, b.w, b.h)) {
    const letter = c.px.some((s) => core[s]);
    if (letter) { for (const s of c.px) if (reach[s]) mask[s] = 1; } else if (c.px.length > 25) for (const s of c.px) mask[s] = 0;
  }
  // stop at the banner's edge lines
  const line = (y) => {
    let k = 0;
    for (let x = x0; x <= x1; x++) if (dist[y * b.w + x] > 60) k++;
    return k > (x1 - x0) * 0.75;
  };
  let lo = y0 - 3;
  let hi = y1 + 3;
  while (lo > 0 && !line(lo)) lo--;
  while (hi < b.h - 1 && !line(hi)) hi++;
  const skip = grow(dist.map((d) => (d > 130 ? 1 : 0)), b.w, b.h, 2);
  for (let s = 0; s < n; s++) {
    const y = Math.floor(s / b.w);
    if (y <= lo || y >= hi || (!core[s] && (y === lo + 1 || y === hi - 1))) mask[s] = 0;
    if (mask[s]) skip[s] = 0;
  }
  patch(data, b, mask, skip);
  // where a descender crossed the edge line, restore the line's own colour
  for (let y = Math.max(0, hi - 2); y <= Math.min(b.h - 1, hi + 2); y++) {
    for (let x = x0; x <= x1; x++) {
      if (!core[(hi - 3) * b.w + x] && !core[y * b.w + x]) continue;
      for (let k = Math.max(0, x - 2); k <= Math.min(b.w - 1, x + 2); k++) {
        let l = k;
        while (l > 0 && (core[(hi - 3) * b.w + l] || core[y * b.w + l] || Math.abs(l - x) < 5)) l--;
        for (let c = 0; c < 3; c++) data[idx(b, y * b.w + k) + c] = data[idx(b, y * b.w + l) + c];
      }
    }
  }
  return true;
}

function eraseDigits(data, b) {
  const n = b.w * b.h;
  const core = new Uint8Array(n);
  let white = 0;
  for (let s = b.w * 8; s < n; s++) white = Math.max(white, low(data, idx(b, s))); // below the gloss
  for (let s = 0; s < n; s++) {
    const inside = !b.r || (b.x + (s % b.w) - 55) ** 2 + (b.y + Math.floor(s / b.w) - 52) ** 2 < b.r * b.r;
    core[s] = inside && low(data, idx(b, s)) > b.min * white ? 1 : 0;
  }
  // search box plus margin, so there is clean colour all around the digit
  const o = { x: b.x - 6, y: b.y - 6, w: b.w + 12, h: b.h + 12 };
  const m = new Uint8Array(o.w * o.h);
  for (const c of shapes(core, b.w, b.h)) {
    if (c.px.length < 4 || !c.px.some((s) => low(data, idx(b, s)) > b.seed * white)) continue;
    for (const s of c.px) m[(Math.floor(s / b.w) + 6) * o.w + (s % b.w) + 6] = 1;
  }
  const mask = grow(m, o.w, o.h, b.grow);
  if (b.outline) { // the digit's dark outline and shadow
    const reach = grow(m, o.w, o.h, 8);
    const dark = mask.map((v, s) => (reach[s] && s < o.w * (o.h - 9) && lum(data, idx(o, s)) < 95 ? 1 : 0));
    grow(dark, o.w, o.h, 1).forEach((v, s) => { if (v) mask[s] = 1; });
  }
  patch(data, o, mask);
}

// Numbers and "Fast"/"Slow": white shapes sitting in a pill's black.
function eraseStats(data) {
  const b = { x: 300, y: 624, w: 188, h: 46 };
  const n = b.w * b.h;
  const white = new Uint8Array(n);
  const notBlack = new Uint8Array(n);
  for (let s = 0; s < n; s++) {
    const i = idx(b, s);
    white[s] = lum(data, i) > 110 ? 1 : 0;
    notBlack[s] = lum(data, i) > 40 ? 1 : 0;
  }
  const core = new Uint8Array(n);
  let y0 = b.h;
  let y1 = 0;
  for (const c of shapes(white, b.w, b.h)) {
    if (c.h < 9 || c.h > 28 || c.w > 60 || c.x0 < 3 || c.y0 < 3 || c.x1 > b.w - 4 || c.y1 > b.h - 4) continue;
    let black = 0;
    let all = 0;
    for (let y = c.y0 - 3; y <= c.y1 + 3; y++) {
      for (let x = c.x0 - 3; x <= c.x1 + 3; x++) {
        all++; if (lum(data, idx(b, y * b.w + x)) < 20) black++;
      }
    }
    // characters are whitish in pure black (over 55% of the area); icons are
    // tinted, in a brown disc (under 10%)
    const plain = c.px.filter((s) => chroma(data, idx(b, s)) < 60).length / c.px.length;
    if (black / all < 0.3 || plain < 0.5) continue;
    y0 = Math.min(y0, c.y0); y1 = Math.max(y1, c.y1);
    for (const s of c.px) core[s] = 1;
  }
  const mask = grow(core, b.w, b.h, 3);
  const reach = grow(core, b.w, b.h, 5);
  for (let s = 0; s < n; s++) {
    const y = Math.floor(s / b.w);
    if (reach[s] && lum(data, idx(b, s)) > 30) mask[s] = 1; // the character's dimmer edge
    if (y < y0 - 1 || y > y1 + 1) mask[s] = 0; // not the pill's rim
  }
  patch(data, b, mask, notBlack);
}

function drawBox(g, img, r) {
  g.save();
  g.beginPath();
  g.roundRect(r.x, r.y, r.w, r.h, 10);
  g.clip();
  g.filter = 'blur(14px)'; g.drawImage(img, 0, 0, W, H); g.filter = 'none';
  g.fillStyle = 'rgba(14,16,22,0.82)'; g.fillRect(r.x, r.y, r.w, r.h);
  g.strokeStyle = 'rgba(255,255,255,0.18)'; g.lineWidth = 2; g.stroke();
  g.restore();
}

// Draws the erased card onto `canvas`. Returns false if the image's pixels
// can't be read (no CORS), so the caller can fall back to plain covers.
// opts.keepName: leave the name (after the name question).
// opts.fullArt: this printing may be full-art; the picture decides.
export function eraseCard(img, canvas, kind, opts = {}) {
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0, W, H);
  let image;
  try { image = g.getImageData(0, 0, W, H); } catch { return false; }
  const { data } = image;
  const boxes = [];
  if (kind === 'mastery') {
    boxes.push(MASTERY.text);
    if (!opts.keepName) boxes.push(MASTERY.name);
  } else {
    let bar = findTypeBar(data);
    if (opts.fullArt && bar > 0 && !plainPanel(data, bar)) bar = -1;
    const fullArt = opts.fullArt && bar < 0;
    if (bar > 0) {
      eraseStats(data);
      erasePanel(data, bar);
    } else boxes.push(BOX.text);
    if (!opts.keepName && (fullArt || !eraseName(data))) boxes.push(BOX.name);
    for (const d of kind === 'champion' ? [LEVEL, CHAMP_COST] : [COST]) eraseDigits(data, d);
  }
  g.putImageData(image, 0, 0);
  for (const r of boxes) drawBox(g, img, r);
  return true;
}
