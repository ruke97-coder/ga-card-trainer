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

export function renderEffect(fx, selfName = null) {
  if (!fx) return '<p class="muted">No rules text.</p>';
  let s = applyCorrections(fx).replace(/CARDNAME/g, selfName || 'this card');
  s = esc(s);
  s = s.replace(/\[([^\]\n]+)\]/g, (_, inner) => {
    const key = inner.trim().toUpperCase();
    if (/^[A-Z]+$/.test(inner.trim()) && ICONS[key]) return `<span class="ic">${ICONS[key]}</span>`;
    if (/^[A-Z]+$/.test(inner.trim())) return `<span class="ic">${inner.trim().toLowerCase()}</span>`;
    return `<span class="bubble">${inner}</span>`;
  });
  s = s.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/\*([^*]+)\*/g, '<i>$1</i>');
  return s.split(/\n{2,}/).map((p) => `<p>${p.replace(/\n/g, '<br>')}</p>`).join('');
}

// Plain text, used to compare effects (length matching, duplicate detection).
export function plainEffect(fx) {
  return applyCorrections(fx || '')
    .replace(/CARDNAME/g, 'this card')
    .replace(/\*+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
