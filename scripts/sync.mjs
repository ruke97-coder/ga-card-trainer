#!/usr/bin/env node
// Grand Archive card trainer: data sync.
//
// Pulls card data from the Grand Archive Index API (https://api.gatcg.com),
// trims it to what the quiz needs, adds competitive-play stats from
// Fractal of Insight (https://fractalofin.site/card/), and writes:
//   public/data/cards.json     the snapshot every phone downloads
//   public/data/manifest.json  a tiny file phones check at most once a day
//
// API etiquette (the API publishes no rate limit, so we set our own):
//   - one request at a time, at least REQUEST_GAP_MS apart
//   - a User-Agent that names this app and a contact
//   - back off on 429 / 5xx, honour Retry-After, give up after MAX_RETRIES
//     and keep yesterday's snapshot
//   - full pull at most once a week; on other days, only cards changed since
//     the last sync (usually 1-3 requests)
//
// Usage:
//   node scripts/sync.mjs          delta sync (full if no snapshot or >7 days old)
//   node scripts/sync.mjs --full   force a full pull
//
// Env:
//   SYNC_CONTACT    URL or email put in the User-Agent (default: repo URL if known)
//   FRACTAL=0       skip the Fractal of Insight read
//   ALLOW_SHRINK=1  accept a full pull with far fewer cards than before

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = path.join(ROOT, 'public', 'data');
const CARDS_FILE = path.join(DATA_DIR, 'cards.json');
const MANIFEST_FILE = path.join(DATA_DIR, 'manifest.json');

const API = 'https://api.gatcg.com';
const FRACTAL_CARDS = 'https://fractalofin.site/card/';
const PAGE_SIZE = 50;               // API maximum
const REQUEST_GAP_MS = 1100;        // at least 1 s between requests
const MAX_RETRIES = 5;
const FULL_EVERY_DAYS = 7;
const SCHEMA = 1;
const MIN_KEEP = 0.9;               // refuse a full pull that returns fewer than 90% of the cards we had

// Competitive tiers (from Fractal's "Appearances (~60 days)" column)
const META_TOP = 300;               // top N cards by recent appearances = "meta"
const RECENT_MIN = 10;              // at least this many recent appearances = "seen recently"

const contact = process.env.SYNC_CONTACT
  || (process.env.GITHUB_REPOSITORY ? `https://github.com/${process.env.GITHUB_REPOSITORY}` : 'unofficial fan tool');
const USER_AGENT = `GA-Card-Trainer/1.0 (+${contact})`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let lastRequestAt = 0;
let requestCount = 0;

async function politeFetch(url, { json = true } = {}) {
  for (let attempt = 0; ; attempt++) {
    const wait = lastRequestAt + REQUEST_GAP_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastRequestAt = Date.now();
    requestCount++;
    let res;
    try {
      res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: json ? 'application/json' : 'text/html' } });
    } catch (err) {
      res = null;
      if (attempt >= MAX_RETRIES) throw new Error(`Network error after ${attempt + 1} tries: ${url}: ${err.message}`);
    }
    if (res && res.ok) return json ? res.json() : res.text();
    const status = res ? res.status : 'network';
    const retryable = !res || res.status === 429 || res.status >= 500;
    if (!retryable || attempt >= MAX_RETRIES) throw new Error(`HTTP ${status} for ${url}`);
    const retryAfter = Number(res?.headers.get('retry-after'));
    const backoff = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 2000 * 2 ** attempt;
    console.warn(`  ${status} on ${url}, waiting ${Math.round(backoff / 1000)} s`);
    await sleep(backoff);
  }
}

async function pullSearch(params) {
  const cards = [];
  for (let page = 1; ; page++) {
    const q = new URLSearchParams({ ...params, page: String(page), page_size: String(PAGE_SIZE) });
    const j = await politeFetch(`${API}/cards/search?${q}`);
    cards.push(...(j.data || []));
    process.stdout.write(`  page ${page}/${j.total_pages || '?'} (${cards.length} cards)\r`);
    if (!j.has_more) break;
  }
  process.stdout.write('\n');
  return cards;
}

// ---------- trimming ----------

const imageId = (p) => (p || '').replace(/^.*\/cards\/images\//, '').replace(/\.jpg$/i, '');

export function trimCard(c) {
  const isStandard = !(c.legality && c.legality.STANDARD && c.legality.STANDARD.limit === 0);
  const out = {
    id: c.uuid,
    n: c.name,
    s: c.slug,
    fx: c.effect || '',
    t: c.types || [],
    c: c.classes || [],
    el: c.elements || (c.element ? [c.element] : []),
    std: isStandard ? 1 : 0,
    ed: (c.editions || []).map((e) => ({
      i: imageId(e.image),
      p: e.set?.prefix || '',
      r: e.rarity ?? 0,
      d: e.is_default ? 1 : 0,
      cf: e.configuration && e.configuration !== 'default' ? e.configuration : undefined,
    })),
  };
  if (c.level != null) out.lv = c.level;
  return out;
}

// Snapshots made before Dec 2026 also held fields the app never used.
const UNUSED = ['st', 'co', 'pw', 'lf', 'du', 'sp', 'lim', 'u'];
function dropUnused(card) {
  let dropped = false;
  for (const k of UNUSED) if (k in card) { delete card[k]; dropped = true; }
  if (card.fr && ('a' in card.fr || 'w' in card.fr)) { delete card.fr.a; delete card.fr.w; dropped = true; }
  return dropped;
}

function collectSets(rawCards, existingSets = []) {
  const map = new Map(existingSets.map((s) => [s.p, s]));
  for (const c of rawCards) {
    for (const e of c.editions || []) {
      const s = e.set;
      if (s?.prefix && !map.has(s.prefix)) map.set(s.prefix, { p: s.prefix, n: s.name, d: (s.release_date || '').slice(0, 10) });
    }
  }
  return [...map.values()].sort((a, b) => (b.d || '').localeCompare(a.d || ''));
}

// ---------- Fractal of Insight ----------

export const normName = (s) => s.toLowerCase()
  .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

const decode = (s) => s.replace(/&amp;/g, '&').replace(/&#39;|&#x27;|&apos;/g, "'").replace(/&quot;/g, '"')
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));

export function parseFractal(html) {
  const rows = [];
  // <tr><td><a href="/card/abnegation.html">Abnegation</a></td><td>3999</td><td>50.9%</td><td>691</td><td>52.4%</td>...
  const re = /<tr>\s*<td><a href="\/card\/([^"]+)\.html">([^<]+)<\/a><\/td>\s*<td>(\d+)<\/td>\s*<td>([^<]*)<\/td>\s*<td>(\d+)<\/td>\s*<td>([^<]*)<\/td>/g;
  let m;
  while ((m = re.exec(html))) {
    rows.push({ slug: m[1], name: decode(m[2]).trim(), all: +m[3], recent: +m[5], wr: parseFloat(m[6]) || null });
  }
  return rows;
}

function applyFractal(cards, rows) {
  const byName = new Map(cards.map((c) => [normName(c.n), c]));
  const ranked = [...rows].sort((a, b) => b.recent - a.recent);
  const metaCut = ranked[Math.min(META_TOP, ranked.length) - 1]?.recent ?? Infinity;
  let matched = 0;
  const unmatched = [];
  for (const c of cards) delete c.fr;
  for (const r of rows) {
    const c = byName.get(normName(r.name));
    if (!c) { unmatched.push(r.name); continue; }
    matched++;
    const tier = r.recent >= metaCut && r.recent > 0 ? 2 : r.recent >= RECENT_MIN ? 1 : 0;
    c.fr = { r: r.recent, k: tier, s: r.slug };
  }
  return { matched, unmatched, metaCut };
}

// ---------- main ----------

async function loadExisting() {
  if (!existsSync(CARDS_FILE)) return null;
  try { return JSON.parse(await readFile(CARDS_FILE, 'utf8')); } catch { return null; }
}

async function main() {
  const forceFull = process.argv.includes('--full');
  const existing = await loadExisting();
  const now = new Date();
  const lastFull = existing?.lastFull ? new Date(existing.lastFull) : null;
  const doFull = forceFull || !existing || existing.schema !== SCHEMA || !lastFull
    || (now - lastFull) / 864e5 >= FULL_EVERY_DAYS;

  console.log(`User-Agent: ${USER_AGENT}`);
  let cards;
  let sets;
  let changed = 0;

  if (doFull) {
    console.log('Full pull of /cards/search …');
    const raw = await pullSearch({});
    // Never replace good data with an empty or cut-off reply.
    const before = existing?.cards?.length || 0;
    if (!raw.length) throw new Error('the API returned no cards');
    if (raw.length < before * MIN_KEEP && process.env.ALLOW_SHRINK !== '1') {
      throw new Error(`the API returned ${raw.length} cards but we had ${before}; keeping the old data (set ALLOW_SHRINK=1 if this is right)`);
    }
    // Keep the last competitive stats until new ones are read below.
    const oldStats = new Map((existing?.cards || []).filter((c) => c.fr).map((c) => [c.id, c.fr]));
    cards = raw.map(trimCard);
    for (const c of cards) if (oldStats.has(c.id)) c.fr = oldStats.get(c.id);
    for (const c of cards) dropUnused(c);
    sets = collectSets(raw);
    changed = cards.length;
  } else {
    // Delta: cards or editions updated since the last sync (one day of overlap for safety).
    const since = new Date(new Date(existing.generatedAt) - 864e5).toISOString().slice(0, 10);
    console.log(`Delta pull since ${since} …`);
    const a = await pullSearch({ last_update: since });
    const b = await pullSearch({ edition_last_update: since });
    const raw = [...a, ...b];
    for (const c of existing.cards) if (dropUnused(c)) changed++;
    const byId = new Map(existing.cards.map((c) => [c.id, c]));
    for (const c of raw) {
      const t = trimCard(c);
      const old = byId.get(t.id);
      if (old?.fr) t.fr = old.fr;
      if (!old || JSON.stringify({ ...old, fr: undefined }) !== JSON.stringify({ ...t, fr: undefined })) changed++;
      byId.set(t.id, t);
    }
    cards = [...byId.values()];
    sets = collectSets(raw, existing.sets);
  }

  let fractalInfo = existing?.fractal || null;
  // Weekly, and again the next night if the last weekly read failed.
  const statsAge = fractalInfo ? (now - new Date(fractalInfo.at)) / 864e5 : Infinity;
  if (process.env.FRACTAL !== '0' && (doFull || statsAge >= FULL_EVERY_DAYS)) {
    try {
      console.log('Reading Fractal of Insight card stats (1 request) …');
      const html = await politeFetch(FRACTAL_CARDS, { json: false });
      const rows = parseFractal(html);
      if (rows.length < Math.min(100, cards.length * 0.5)) throw new Error(`only ${rows.length} rows parsed; page layout may have changed`);
      const r = applyFractal(cards, rows);
      fractalInfo = { at: now.toISOString(), rows: rows.length, matched: r.matched, metaTop: META_TOP, metaMinRecent: r.metaCut, recentMin: RECENT_MIN };
      console.log(`  ${rows.length} rows, ${r.matched} matched, meta cut = ${r.metaCut} recent appearances`);
      if (r.unmatched.length) console.log(`  unmatched (${r.unmatched.length}): ${r.unmatched.slice(0, 15).join(' | ')}${r.unmatched.length > 15 ? ' …' : ''}`);
      changed++;
    } catch (err) {
      console.warn(`  Fractal read skipped: ${err.message}. Keeping previous competitive data.`);
    }
  }

  if (!changed && existing) {
    console.log(`No changes. ${requestCount} requests.`);
    return;
  }

  cards.sort((x, y) => x.n.localeCompare(y.n));
  const snapshot = {
    schema: SCHEMA,
    generatedAt: now.toISOString(),
    lastFull: doFull ? now.toISOString() : existing.lastFull,
    source: 'Grand Archive Index (api.gatcg.com); competitive stats from Fractal of Insight (fractalofin.site)',
    fractal: fractalInfo,
    sets,
    cards,
  };
  const body = JSON.stringify(snapshot);
  const version = `${now.toISOString().replace(/[-:T]/g, '').slice(0, 12)}-${cards.length}`;
  await mkdir(DATA_DIR, { recursive: true });
  await writeFile(CARDS_FILE, body);
  await writeFile(MANIFEST_FILE, JSON.stringify({
    schema: SCHEMA, version, generatedAt: snapshot.generatedAt, cardCount: cards.length,
    bytes: Buffer.byteLength(body), competitive: !!fractalInfo,
  }, null, 2));
  console.log(`Wrote ${cards.length} cards (${(Buffer.byteLength(body) / 1024).toFixed(0)} KB), version ${version}. ${requestCount} requests.`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((err) => {
    console.error(`Sync failed: ${err.message}`);
    console.error('The previous snapshot (if any) was left unchanged.');
    process.exit(1);
  });
}
