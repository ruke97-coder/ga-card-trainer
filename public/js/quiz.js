// Quiz logic: card pool, which printing to show, art windows, wrong answers,
// and Leitner scheduling. No DOM code here.

import { plainEffect, effectFeatures } from './effect.js';

export const IMAGE_BASE = 'https://api.gatcg.com/cards/images/';
export const imageUrl = (id) => `${IMAGE_BASE}${id}.jpg`;

// ---------- card kinds ----------

export function kindOf(c) {
  const t = c.t;
  if (t.includes('CHAMPION')) return 'champion';
  if (t.includes('TOKEN')) return 'token';
  if (t.includes('MASTERY')) return 'mastery';
  if (t.includes('REGALIA')) return 'regalia';
  for (const k of ['ALLY', 'ACTION', 'ATTACK', 'ITEM', 'WEAPON', 'DOMAIN', 'PHANTASIA']) if (t.includes(k)) return k.toLowerCase();
  return (t[0] || 'other').toLowerCase();
}

// ---------- art windows ----------
// Insets (percent of the 500x700 card image) of the part that stays sharp.
// Calibrated on ALC, CBL and PTM cards: name bar ends ~11%, type line starts ~66%.
export const ART_WINDOWS = {
  default: { top: 11.5, right: 3.5, bottom: 34.5, left: 3.5 },
  token: { top: 11.5, right: 3.5, bottom: 22, left: 3.5 },
  mastery: { top: 2, right: 3, bottom: 48, left: 3 },
};
// Bottom-right stats strip (power, life, durability) for "Art + stats" mode.
export const STATS_WINDOW = { top: 90, right: 3.5, bottom: 4.5, left: 40 };

export const artWindow = (c) => ART_WINDOWS[kindOf(c)] || ART_WINDOWS.default;

// Ultra Rare (5) and promo/collector printings (6+) can be full-art. First-edition
// Ultra Rares from Mortal Ambition on mostly are, most others aren't, so the
// eraser checks the picture.
export const mayBeFullArt = (ed) => ed.r >= 5;
export const insetCss = (w) => `inset(${w.top}% ${w.right}% ${w.bottom}% ${w.left}% round 2%)`;

// ---------- sets ----------

export const setKey = (prefix) => prefix.replace(/ 1st$/, '');
const SPECIAL_PRINT = /Alter|^P\d\d$|^SP\d|^DEMO|^SLC$|^PRXY$|^GSC$|^KSP$|^EVP$|LGS$|OS$/;

// Pick the printing to show. Prefer a normal-frame printing (rarity C to UR,
// not an alter or promo), in the chosen sets if any.
export function quizEdition(card, setFilter, setDates) {
  const eds = card.ed.filter((e) => !e.cf);
  const normal = (e) => e.r >= 1 && e.r <= 5 && !SPECIAL_PRINT.test(e.p);
  let pool = eds;
  if (setFilter && setFilter.size) {
    const inSet = eds.filter((e) => setFilter.has(setKey(e.p)));
    if (inSet.length) pool = inSet;
  }
  // Common to Super Rare always use the standard frame; Ultra Rare and promos may not.
  const framed = pool.filter((e) => normal(e) && e.r <= 4);
  const good = pool.filter(normal);
  const pick = (list) => list.find((e) => e.d) || [...list].sort((a, b) => (setDates[setKey(b.p)] || '').localeCompare(setDates[setKey(a.p)] || ''))[0];
  return (framed.length && pick(framed)) || (good.length && pick(good)) || pick(pool) || eds[0] || card.ed[0];
}

// ---------- pool ----------

// Smallest question card. 15% is about as small as a card in play on a stream.
export const CARD_SIZE_MIN = 15;

export const DEFAULT_SETTINGS = {
  standardOnly: true,
  tokens: false,
  masteries: false,
  excludeChampions: false,
  sets: [],
  tier: 'any',          // any | recent | meta
  elements: [],
  view: 'erase',        // erase | art
  hard: false,          // hard mode: no choices until you ask for a hint
  cardSize: 100,        // question card size, % of full (CARD_SIZE_MIN to 100)
  length: 20,
  newPerDay: 20,
  haptics: true,
};

export function inPool(c, s) {
  const k = kindOf(c);
  if (s.standardOnly && !c.std) return false;
  if (!s.tokens && k === 'token') return false;
  if (!s.masteries && k === 'mastery') return false;
  if (s.excludeChampions && k === 'champion') return false;
  if (s.tier === 'meta' && !(c.fr && c.fr.k >= 2)) return false;
  if (s.tier === 'recent' && !(c.fr && c.fr.k >= 1)) return false;
  if (s.sets.length && !c.ed.some((e) => s.sets.includes(setKey(e.p)))) return false;
  if (s.elements.length && !c.el.some((e) => s.elements.includes(e))) return false;
  return true;
}

export const buildPool = (cards, s) => cards.filter((c) => inPool(c, s));

// ---------- random helpers ----------

export function shuffle(a) {
  const arr = [...a];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
const sample = (arr, n) => shuffle(arr).slice(0, n);
const overlap = (a, b) => a.some((x) => b.includes(x));
const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
// Memoised plain-text effect (computed once per card).
const pe = (c) => (c._plain ??= plainEffect(c.fx));
const nn = (c) => (c._name ??= norm(c.n));

// ---------- wrong answers ----------

const START_TIER = { hard: 0, normal: 1, easy: 2 };

// Fill `need` slots from tier lists, closest tier first, then widen.
// `used` holds names, because different cards can share one ("Nameless Champion").
function fillFromTiers(tiers, need, used) {
  const picked = [];
  for (const tier of tiers) {
    if (picked.length >= need) break;
    for (const c of shuffle(tier)) {
      if (picked.length >= need) break;
      const name = nn(c);
      if (used.has(name)) continue;
      picked.push(c); used.add(name);
    }
  }
  return picked;
}

export function nameChoices(card, all, difficulty, avoid = new Set()) {
  const k = kindOf(card);
  const n = nn(card);
  const base = all.filter((c) => c.id !== card.id && nn(c) !== n);
  const sameKind = base.filter((c) => kindOf(c) === k);
  const sameEl = sameKind.filter((c) => overlap(c.el, card.el));
  const t1 = sameEl.filter((c) => overlap(c.c, card.c) && (k !== 'champion' || Math.abs((c.lv ?? 0) - (card.lv ?? 0)) <= 1));
  const tiers = [t1, sameEl, sameKind, base].slice(START_TIER[difficulty] ?? 1);
  const used = new Set([n]);
  // Avoid repeating last time's wrong answers for this card when we can.
  const firstPass = fillFromTiers(tiers.map((t) => t.filter((c) => !avoid.has(c.id))), 3, used);
  const rest = firstPass.length < 3 ? fillFromTiers(tiers, 3 - firstPass.length, used) : [];
  return shuffle([card, ...firstPass, ...rest]);
}

// Memoised effect features (bonus bubbles, ability labels, keywords).
const fe = (c) => (c._fe ??= effectFeatures(c.fx));
const inter = (a, b) => { let n = 0; for (const x of a) if (b.has(x)) n++; return n; };

// How many of the closest candidates to choose from, by difficulty.
const TOP_K = { hard: 5, normal: 10, easy: 30 };

// Wrong effects that look like the right one: first the same bonus bubbles
// exactly (Class Bonus, the same champion's bonus, Level, Element, Sheen...),
// then the same bubbles with any champion's bonus, then the rest. Within a
// tier, rank by same card kind, shared ability labels ("On Enter",
// "Banish this card"), shared keywords, element, class and text length.
export function effectChoices(card, all, difficulty, avoid = new Set()) {
  const k = kindOf(card);
  const f = fe(card);
  const mine = pe(card);
  const len = mine.length || 1;
  const seen = new Set([mine.toLowerCase()]);
  const tierOf = (c) => {
    const g = fe(c);
    if (g.bub === f.bub) return 0;
    if (g.gen === f.gen) return 1;
    if (f.genSet.size && inter(g.genSet, f.genSet) === f.genSet.size) return 2; // has all of ours, plus more
    if (inter(g.genSet, f.genSet) > 0 || (!f.genSet.size && !g.genSet.size)) return 3;
    return 4;
  };
  const score = (c) => {
    const g = fe(c);
    return (kindOf(c) === k ? 4 : 0)
      + 3 * Math.min(3, inter(g.labels, f.labels))
      + Math.min(3, inter(g.kws, f.kws))
      + (overlap(c.el, card.el) ? 1 : 0)
      + (overlap(c.c, card.c) ? 1 : 0)
      + 2 * (1 - Math.min(1, Math.abs(pe(c).length - len) / len))
      - (g.labels.size && !f.labels.size ? 1 : 0);
  };
  // Same element set first (this also matches Exalted). If there aren't
  // enough, fall back to cards with the same Exalted status.
  const elKey = (c) => [...c.el].sort().join('+');
  const exalted = (c) => c.el.includes('EXALTED');
  const mineEl = elKey(card); const mineEx = exalted(card);
  const tiers = [[], [], [], [], [], [], [], [], [], []];
  for (const c of all) {
    if (c.id === card.id || !c.fx) continue;
    if (exalted(c) !== mineEx) continue;
    if (seen.has(pe(c).toLowerCase())) continue;
    const t = tierOf(c) + (elKey(c) === mineEl ? 0 : 5);
    tiers[t].push({ c, s: score(c) + Math.random() * 0.5 });
  }
  const K = TOP_K[difficulty] ?? 10;
  const picked = [];
  for (const tier of tiers) {
    if (picked.length >= 3) break;
    const ranked = tier.sort((a, b) => b.s - a.s);
    const fresh = ranked.filter((x) => !avoid.has(x.c.id));
    const pool = (fresh.length >= 3 - picked.length ? fresh : ranked).slice(0, Math.max(K, 3 - picked.length));
    for (const { c } of shuffle(pool)) {
      if (picked.length >= 3) break;
      const p = pe(c).toLowerCase();
      if (seen.has(p)) continue;
      seen.add(p); picked.push(c);
    }
  }
  return shuffle([card, ...picked]);
}

// ---------- Leitner scheduling ----------
// Box 1: back later this session. Box 2: 1 day. 3: 3 days. 4: 7 days. 5: 21 days.

const DAY = 864e5;
export const BOX_DAYS = { 1: 0, 2: 1, 3: 3, 4: 7, 5: 21 };

export const newFact = () => ({ box: 0, due: 0, right: 0, wrong: 0 });

// A right answer only moves up a box when that fact was due. A card comes back
// early when its other fact was missed, and that shouldn't count as learning.
export function grade(fact, correct, now = Date.now()) {
  const f = { ...fact };
  if (correct) {
    f.right++;
    if (f.box > 0 && f.due > now) return f;
    f.box = Math.min(5, Math.max(1, f.box) + 1);
  } else { f.wrong++; f.box = 1; }
  f.due = now + BOX_DAYS[f.box] * DAY;
  return f;
}

// A card is "new" for Review until it has been graded in Review
// (Practice answers count for stats but don't schedule the card).
export const isNewRec = (rec) => !rec || ((rec.n?.box ?? 0) === 0 && (rec.e?.box ?? 0) === 0);

export function isDue(rec, now = Date.now()) {
  if (!rec) return false;
  return (rec.n && rec.n.box > 0 && rec.n.due <= now) || (rec.e && rec.e.box > 0 && rec.e.due <= now);
}

export function dueAt(rec) {
  return Math.min(rec.n?.box ? rec.n.due : Infinity, rec.e?.box ? rec.e.due : Infinity);
}

// Review: due cards first (oldest first), then new cards up to the daily limit.
export function buildReviewQueue(pool, progress, length, newAllowed, now = Date.now()) {
  const due = pool.filter((c) => isDue(progress.get(c.id), now)).sort((a, b) => dueAt(progress.get(a.id)) - dueAt(progress.get(b.id)));
  const fresh = shuffle(pool.filter((c) => isNewRec(progress.get(c.id)))).slice(0, Math.max(0, newAllowed));
  return [...due, ...fresh].slice(0, length);
}

export const buildPracticeQueue = (pool, length) => sample(pool, length);
