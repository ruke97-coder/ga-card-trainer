// Renders Grand Archive effect templates (the API's `effect` field) as HTML.
//
// Template syntax (from the API FAQ): **bold**, *italic*, [bubble text],
// CARDNAME for the card's own name, icons such as [LIFE] [POWER] [REST],
// and correction markers %error%correction% and %%addition%.

const ICONS = {
  REST: '↷ rest',
  POWER: '⚔ power',
  LIFE: '♥ life',
  DURABILITY: '◆ durability',
  MEMORY: 'memory',
  RESERVE: 'reserve',
};

const esc = (s) => s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

// Apply API corrections: %error%correction% -> correction, %%addition% -> addition.
export const applyCorrections = (fx) => (fx || '').replace(/%([^%\n]*)%([^%\n]*)%/g, '$2');

const escRe = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Names to hide for a card: its full name, and for "Short, Epithet" names the
// short part too (e.g. "Alice" in "Alice Lineage"). The short part is left
// alone after "of " so other cards' names ("Crystal of Argus") stay readable.
export function namesOf(card) {
  const out = [card.n];
  const [short, ...rest] = card.n.split(',');
  if (rest.length) {
    if (short.trim().length >= 3) out.push(short.trim());
    const epithet = rest.join(',').trim();
    if (epithet.length >= 6) out.push(epithet); // "Eight of Spades" in "Chance, Eight of Spades"
  }
  return out;
}

const REDACT = '\u0001';

// Replace names with a marker before escaping, so they render as a redaction.
function censor(text, names) {
  let s = text;
  const sorted = [...new Set(names)].sort((a, b) => b.length - a.length);
  for (const n of sorted) {
    const full = n.includes(',') || n.includes(' ');
    const re = new RegExp(`${full ? '' : '(?<!\\bof )'}(?<![\\w'’])${escRe(n)}(?![\\w])`, 'g');
    s = s.replace(re, REDACT);
  }
  return s;
}

// **bold**, *italic* and mixes such as ***Label* - more bold:** Each run of
// asterisks switches styles on or off; anything left open ends with the paragraph.
function emphasis(text) {
  let bold = false; let italic = false;
  const parts = text.split(/(\*+)/);
  let out = '';
  for (const part of parts) {
    if (/^\*+$/.test(part)) {
      if (Math.floor(part.length / 2) % 2) bold = !bold; // **** ends one bold and starts the next
      if (part.length % 2) italic = !italic;
    } else if (part) {
      out += `${bold ? '<b>' : ''}${italic ? '<i>' : ''}${part}${italic ? '</i>' : ''}${bold ? '</b>' : ''}`;
    }
  }
  return out;
}

// fx: effect template. selfName: the card's own name for CARDNAME (null = "this card").
// hide: names to redact (used in effect questions).
export function renderEffect(fx, selfName = null, hide = []) {
  if (!fx) return '<p class="muted">No rules text.</p>';
  let s = applyCorrections(fx).replace(/CARDNAME/g, selfName || 'this card');
  if (hide.length) s = censor(s, hide);
  s = esc(s);
  s = s.replace(/\[([^\]\n]+)\]/g, (_, inner) => {
    const key = inner.trim().toUpperCase();
    if (/^[A-Z]+$/.test(inner.trim()) && ICONS[key]) return `<span class="ic">${ICONS[key]}</span>`;
    if (/^[A-Z]+$/.test(inner.trim())) return `<span class="ic">${inner.trim().toLowerCase()}</span>`;
    return `<span class="bubble">${inner}</span>`;
  });
  s = s.split(REDACT).join('<span class="redact" title="name hidden">name</span>');
  return s.split(/\n{2,}/).map((p) => `<p>${emphasis(p).replace(/\n/g, '<br>')}</p>`).join('');
}

// Structural features of an effect, used to pick look-alike wrong answers.
// bub: bonus bubbles with the champion kept ("Bonus:Alice"); gen: the same
// with every champion bonus as "Champion Bonus"; labels: bold ability labels
// ("on enter", "banish x"); kws: bold keywords (buff, distant, ...).
export function effectFeatures(fx) {
  const bub = new Set(); const gen = new Set(); const labels = new Set(); const kws = new Set();
  for (const m of (fx || '').matchAll(/\[([^\]\n]+)\]/g)) {
    let k = m[1].trim().replace(/:$/, '');
    if (/^[A-Z]+$/.test(k)) continue; // icons
    k = k.replace(/\s+\d+\+?$/, '');   // "Level 2+" -> "Level", "Sheen 8+" -> "Sheen"
    if (/ Bonus$/.test(k) && !/^(Class|Element) Bonus$/.test(k)) {
      bub.add(`Bonus:${k.replace(/ Bonus$/, '')}`); gen.add('Champion Bonus');
    } else { bub.add(k); gen.add(k); }
  }
  for (const m of (fx || '').matchAll(/\*\*([^*]+?)\*\*/g)) {
    const raw = m[1].trim();
    const k = raw.replace(/CARDNAME/g, 'x').replace(/\d+/g, 'n').replace(/[:—–-]+$/, '').trim().toLowerCase();
    if (!k) continue;
    if (/^[A-Z]/.test(raw)) labels.add(k); else kws.add(k);
  }
  return { bub: [...bub].sort().join('|'), gen: [...gen].sort().join('|'), bubSet: bub, genSet: gen, labels, kws };
}

// Plain text, used to compare effects (length matching, duplicate detection).
export function plainEffect(fx) {
  return applyCorrections(fx || '')
    .replace(/CARDNAME/g, 'this card')
    .replace(/\*+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
