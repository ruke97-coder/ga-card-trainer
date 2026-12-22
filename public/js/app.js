// GA Card Trainer: screens and session flow.

import { kvGet, kvSet, progressAll, progressPut, progressClear, progressReplace } from './store.js';
import { renderEffect, namesOf } from './effect.js';
import { erased, erasedNow } from './painter.js';
import * as Q from './quiz.js';

const DAY = 864e5;
const app = document.getElementById('app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const fmt = (n) => Number(n).toLocaleString();
// The date where the person is, so daily limits reset at their midnight.
const today = () => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-'); };

const state = {
  snapshot: null,
  version: null,
  cards: [],
  byId: new Map(),
  setDates: {},
  setsInfo: [],
  elements: [],
  settings: { ...Q.DEFAULT_SETTINGS },
  progress: new Map(),
  reports: [],
  newToday: { date: today(), count: 0 },
  status: '',
  statusWarn: false,
  noStorage: false, // browser storage is blocked: play works, nothing is saved
  view: 'home',
  session: null,
  lastWrong: new Map(), // card id -> Set of distractor ids used last time
};

// ---------- boot ----------

async function boot() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  try {
    const [settings, prog, reports, newToday, snap, version] = await Promise.all([
      kvGet('settings'), progressAll(), kvGet('reports'), kvGet('newToday'), kvGet('snapshot'), kvGet('version'),
    ]);
    state.settings = { ...Q.DEFAULT_SETTINGS, ...(settings || {}) };
    if (state.settings.view !== 'art') state.settings.view = 'erase'; // older blur modes
    applyCardSize();
    state.progress = new Map((prog || []).map((r) => [r.id, r]));
    state.reports = reports || [];
    if (newToday && newToday.date === today()) state.newToday = newToday;
    if (snap) { prepare(snap); state.version = version || null; }
  } catch (err) {
    state.noStorage = true;
  }
  renderHome();
  checkForUpdate(false);
}

function prepare(snap) {
  state.snapshot = snap;
  state.cards = snap.cards;
  state.byId = new Map(snap.cards.map((c) => [c.id, c]));
  // Sets: merge "X 1st" into "X".
  const info = new Map();
  for (const s of snap.sets || []) {
    const key = Q.setKey(s.p);
    const name = s.n.replace(/ First Edition$/, '');
    const cur = info.get(key);
    const date = s.d && !s.d.startsWith('1970') ? s.d : '';
    if (!cur) info.set(key, { key, name, date, count: 0 });
    else if (date && (!cur.date || date < cur.date)) cur.date = date;
    if (cur && key === s.p) cur.name = name;
  }
  for (const c of snap.cards) {
    for (const k of new Set(c.ed.map((e) => Q.setKey(e.p)))) { const i = info.get(k); if (i) i.count++; }
  }
  state.setsInfo = [...info.values()].filter((s) => s.count > 0).sort((a, b) => (b.date || '').localeCompare(a.date || '') || a.name.localeCompare(b.name));
  state.setDates = Object.fromEntries(state.setsInfo.map((s) => [s.key, s.date]));
  const els = new Map();
  for (const c of snap.cards) for (const e of c.el) els.set(e, (els.get(e) || 0) + 1);
  state.elements = [...els.entries()].sort((a, b) => b[1] - a[1]).map(([e]) => e);
}

async function checkForUpdate(force) {
  const lastCheck = (await kvGet('lastCheck').catch(() => 0)) || 0;
  if (!force && state.snapshot && Date.now() - lastCheck < DAY) {
    setStatus(dataLine());
    return;
  }
  if (!navigator.onLine && state.snapshot) { setStatus(`Offline: using card data from ${dataDate()}.`); return; }
  try {
    setStatus(state.snapshot ? 'Checking for new card data…' : 'Downloading card data…');
    const m = await fetch('data/manifest.json', { cache: 'no-store' }).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); });
    if (state.snapshot && state.version === m.version) { await kvSet('lastCheck', Date.now()).catch(() => {}); setStatus(dataLine()); return; }
    setStatus(`Downloading card data (${Math.round((m.bytes || 0) / 1024)} KB)…`);
    const snap = await fetch('data/cards.json', { cache: 'no-store' }).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); });
    if (!snap.cards?.length) throw new Error('the card list is empty');
    state.version = m.version;
    prepare(snap);
    // Counts as checked only once the new data is stored; otherwise try again next time.
    try {
      await kvSet('snapshot', snap);
      await kvSet('version', m.version);
      await kvSet('lastCheck', Date.now());
    } catch { /* storage full or blocked: this visit still works */ }
    setStatus(dataLine());
    if (state.view === 'home' || state.view === 'setup') rerender();
  } catch (err) {
    if (state.snapshot) setStatus(`Offline: using card data from ${dataDate()}.`);
    else setStatus(`Couldn't load card data (${err.message}). Connect to the internet and reload.`, true);
  }
}

const dataDate = () => (state.snapshot ? new Date(state.snapshot.generatedAt).toLocaleDateString() : 'never');
const dataLine = () => `${fmt(state.cards.length)} cards · data from ${dataDate()}${state.noStorage ? ". Your browser is blocking storage, so progress won't be saved." : ''}`;

function setStatus(text, warn = false) {
  state.status = text;
  state.statusWarn = warn;
  const el = document.getElementById('status');
  if (el) { el.textContent = text; el.classList.toggle('warn', warn); }
}

const saveSettings = () => kvSet('settings', state.settings).catch(() => {});

// Question cards shrink to this size (the reveal always shows the full card).
function applyCardSize() {
  const s = state.settings;
  s.cardSize = Math.min(100, Math.max(Q.CARD_SIZE_MIN, Number(s.cardSize) || 100));
  document.documentElement.style.setProperty('--card-scale', s.cardSize / 100);
}

function rerender() {
  if (state.view === 'home') renderHome();
  else if (state.view === 'setup') renderSetup();
  else if (state.view === 'stats') renderStats();
}

function go(view) {
  if (view !== 'home' && state.view === 'home') history.pushState({ view }, '');
  state.view = view;
  window.scrollTo(0, 0);
}
window.addEventListener('popstate', () => {
  if (state.view === 'quiz' && state.session && !state.session.done) {
    if (!confirm('Leave this session? Answers so far are saved.')) { history.pushState({ view: 'quiz' }, ''); return; }
    recordPartial();
  }
  clearTimeout(state.session?.timer);
  state.session = null;
  renderHome();
});

// ---------- pool helpers ----------

const pool = () => Q.buildPool(state.cards, state.settings);

function poolDescription(s = state.settings) {
  const parts = [];
  parts.push(s.standardOnly ? 'Standard-legal' : 'All formats');
  if (s.tier === 'meta') parts.push('meta cards');
  if (s.tier === 'recent') parts.push('seen in recent decklists');
  if (s.sets.length) parts.push(s.sets.length === 1 ? (state.setsInfo.find((x) => x.key === s.sets[0])?.name || s.sets[0]) : `${s.sets.length} sets`);
  if (s.elements.length) parts.push(s.elements.map(cap).join(', '));
  if (s.excludeChampions) parts.push('no champions');
  if (s.tokens) parts.push('+ tokens');
  if (s.masteries) parts.push('+ masteries');
  return parts.join(' · ');
}
const cap = (w) => w.charAt(0) + w.slice(1).toLowerCase();

function reviewCounts() {
  const p = pool();
  const now = Date.now();
  let due = 0; let fresh = 0;
  for (const c of p) {
    const r = state.progress.get(c.id);
    if (Q.isNewRec(r)) fresh++; else if (Q.isDue(r, now)) due++;
  }
  const newLeft = Math.max(0, state.settings.newPerDay - (state.newToday.date === today() ? state.newToday.count : 0));
  return { pool: p.length, due, fresh: Math.min(fresh, newLeft), freshTotal: fresh };
}

// ---------- home ----------

function renderHome() {
  state.view = 'home';
  if (!state.snapshot) {
    app.innerHTML = `
      <header class="top"><h1>GA Card Trainer</h1></header>
      <p id="status" class="status ${state.statusWarn ? 'warn' : ''}">${esc(state.status || 'Loading card data…')}</p>
      <button data-action="retry">Try again</button>
      ${footer()}`;
    return;
  }
  const rc = reviewCounts();
  app.innerHTML = `
    <header class="top"><h1>GA Card Trainer</h1><button class="ghost" data-action="stats">Stats</button></header>
    <p id="status" class="status ${state.statusWarn ? 'warn' : ''}">${esc(state.status || dataLine())}</p>
    <section class="panel">
      <div class="row"><div class="grow"><b>${fmt(rc.pool)} cards</b> in your pool<br><span class="muted small">${esc(poolDescription())}</span></div>
      <button data-action="setup">Change</button></div>
    </section>
    <section class="panel"><label class="toggle"><span><b>Hard mode</b><br><span class="muted small">No choices shown. Tap Hint for the four options, or Reveal for the answer.</span></span><input type="checkbox" data-toggle="hard" ${state.settings.hard ? 'checked' : ''}></label></section>
    <div class="btn-col">
      <button class="primary big" data-action="review" ${rc.due + rc.fresh ? '' : 'disabled'}>Review<small>${rc.due} due · ${rc.fresh} new today</small></button>
      <button class="big" data-action="practice" ${rc.pool ? '' : 'disabled'}>Practice<small>${Math.min(state.settings.length, rc.pool)} random cards, no scheduling</small></button>
    </div>
    ${rc.pool === 0 ? '<p class="status warn">No cards match these settings. Tap Change to widen the pool.</p>' : ''}
    ${footer()}`;
}

const footer = () => `<footer>Card data and images: <a href="https://index.gatcg.com" target="_blank" rel="noopener">Grand Archive Index</a>, © Weebs of the Shore. Competitive stats: <a href="https://fractalofin.site" target="_blank" rel="noopener">Fractal of Insight</a>. Unofficial fan tool.</footer>`;

// ---------- setup ----------

function renderSetup() {
  go('setup');
  const s = state.settings;
  const main = state.setsInfo.filter((x) => /^[A-Z]{3}$/.test(x.key));
  const other = state.setsInfo.filter((x) => !/^[A-Z]{3}$/.test(x.key));
  const setChip = (x) => `<button class="chip" data-set="${esc(x.key)}" aria-pressed="${s.sets.includes(x.key)}">${esc(x.name)}<span class="count">${x.count}</span></button>`;
  const seg = (name, value, label) => `<button data-seg="${name}" data-value="${value}" aria-pressed="${String(s[name]) === String(value)}">${label}</button>`;
  const tog = (key, label, hint = '') => `<label class="toggle"><span>${label}${hint ? `<br><span class="muted small">${hint}</span>` : ''}</span><input type="checkbox" data-toggle="${key}" ${s[key] ? 'checked' : ''}></label>`;
  const comp = state.snapshot.fractal;
  app.innerHTML = `
    <header class="top"><button class="ghost" data-action="home">‹ Back</button><b id="poolcount"></b></header>
    <section class="panel">
      <h3>Card pool</h3>
      ${tog('standardOnly', 'Standard-legal only', 'Leaves out cards banned in Standard')}
      ${tog('tokens', 'Include tokens')}
      ${tog('masteries', 'Include masteries')}
      ${tog('excludeChampions', 'Exclude champions')}
    </section>
    <section class="panel">
      <h3>Competitive play</h3>
      <div class="seg">${seg('tier', 'any', 'Any')}${seg('tier', 'recent', 'Seen recently')}${seg('tier', 'meta', 'Meta')}</div>
      <p class="muted small">${comp
        ? `From Fractal of Insight decklists (~60 days). Meta = top ${comp.metaTop} cards; seen recently = in ${comp.recentMin}+ recent decklists. Updated ${new Date(comp.at).toLocaleDateString()}.`
        : 'Competitive data not loaded yet; this filter will match nothing.'}</p>
    </section>
    <section class="panel">
      <div class="row"><h3 class="grow">Sets</h3><button class="link" data-action="clear-sets">All sets</button></div>
      <div class="chips">${main.map(setChip).join('')}</div>
      ${other.length ? `<details><summary>More products (${other.length})</summary><div class="chips">${other.map(setChip).join('')}</div></details>` : ''}
    </section>
    <section class="panel">
      <div class="row"><h3 class="grow">Elements</h3><button class="link" data-action="clear-elements">All</button></div>
      <div class="chips">${state.elements.map((e) => `<button class="chip" data-element="${e}" aria-pressed="${s.elements.includes(e)}">${cap(e)}</button>`).join('')}</div>
    </section>
    <section class="panel">
      <h3>How cards are shown</h3>
      <div class="seg">${seg('view', 'erase', 'Card, text erased')}${seg('view', 'art', 'Art only')}</div>
      <p class="muted small">Card, text erased hides the name, cost, rules text and stats but keeps the frame, element and type line. Full-art printings get boxes instead.</p>
      <h3>Session length</h3>
      <div class="seg">${seg('length', 10, '10')}${seg('length', 20, '20')}${seg('length', 40, '40')}</div>
      <h3>New cards per day</h3>
      <div class="seg">${seg('newPerDay', 10, '10')}${seg('newPerDay', 20, '20')}${seg('newPerDay', 50, '50')}</div>
      ${tog('haptics', 'Vibrate on a wrong answer')}
    </section>
    <button class="primary" data-action="home">Done</button>`;
  updatePoolCount();
}

function updatePoolCount() {
  const el = document.getElementById('poolcount');
  if (el) el.textContent = `${fmt(pool().length)} cards`;
}

// ---------- session ----------

async function startSession(mode) {
  const p = pool();
  let queue;
  if (mode === 'review') {
    const used = state.newToday.date === today() ? state.newToday.count : 0;
    queue = Q.buildReviewQueue(p, state.progress, state.settings.length, state.settings.newPerDay - used);
    if (!queue.length) { alert('Nothing due right now. Try Practice, or come back later.'); return; }
  } else {
    queue = Q.buildPracticeQueue(p, state.settings.length);
  }
  state.session = { mode, queue, i: 0, total: queue.length, requeued: new Set(), log: [], done: false, quietUntil: 0 };
  go('quiz');
  showQuestion();
}

function currentCard() { return state.session.queue[state.session.i]; }

function cardVisual(card, cls = '', { keepName = false } = {}) {
  const s = state.settings;
  const setFilter = s.sets.length ? new Set(s.sets) : null;
  const ed = Q.quizEdition(card, setFilter, state.setDates);
  const url = Q.imageUrl(ed.i);
  const win = Q.artWindow(card);
  if (s.view === 'art' && !cls.includes('large')) {
    // Art only: crop the art window and scale it to fill the box.
    const w = 100 - win.left - win.right;
    const h = 100 - win.top - win.bottom;
    const ratio = (w * 5) / (h * 7);
    return `<div class="artonly ${cls}" style="aspect-ratio:${ratio.toFixed(4)}">
      <img src="${url}" crossorigin="anonymous" alt="" draggable="false"
        style="width:${(10000 / w).toFixed(3)}%;margin-left:-${(win.left * 100 / w).toFixed(3)}%;margin-top:-${(win.top * 1.4 * 100 / w).toFixed(3)}%"
        onerror="this.parentElement.classList.add('missing')"></div>`;
  }
  const kind = Q.kindOf(card);
  const eraseKind = ['champion', 'token', 'mastery'].includes(kind) ? kind : 'default';
  return `<div class="cardwrap ${cls}" data-erase="${url}" data-kind="${eraseKind}" data-fullart="${Q.mayBeFullArt(ed) ? 1 : 0}" data-keepname="${keepName ? 1 : 0}">
    <img class="layer orig" src="${url}" crossorigin="anonymous" alt="" draggable="false" onerror="this.parentElement.classList.add('missing')">
    <canvas class="layer erased" width="500" height="700"></canvas>
    <div class="cover c-name"></div><div class="cover c-text"></div><div class="cover c-cost"></div>
  </div>`;
}

// How to erase a card on screen, or one that's coming up.
const wrapJob = (wrap) => [wrap.dataset.erase, wrap.dataset.kind, { fullArt: wrap.dataset.fullart === '1', keepName: wrap.dataset.keepname === '1' }];
function cardJob(card, keepName) {
  const ed = Q.quizEdition(card, state.settings.sets.length ? new Set(state.settings.sets) : null, state.setDates);
  const kind = Q.kindOf(card);
  return [Q.imageUrl(ed.i), ['champion', 'token', 'mastery'].includes(kind) ? kind : 'default', { fullArt: Q.mayBeFullArt(ed), keepName }];
}

function paint(wrap, picture) {
  if (typeof picture === 'string') { wrap.classList.add(picture); return; }
  wrap.querySelector('canvas').getContext('2d').drawImage(picture, 0, 0);
  wrap.classList.add('painted');
}

// Paint the erased version of each card on screen. Resolves when done.
function paintCards() {
  return Promise.all([...app.querySelectorAll('.cardwrap[data-erase]:not(.painted):not(.fallback)')].map(async (wrap) => {
    const job = wrapJob(wrap);
    const ready = erasedNow(...job);
    if (ready) { wrap.classList.add('ready'); paint(wrap, ready); return; }
    const picture = await erased(...job);
    if (wrap.isConnected) paint(wrap, picture);
  }));
}

// While a question is being read: erase this card for its next step, then the
// next card, and download the two after that.
async function prepareAhead() {
  const ss = state.session;
  const { queue, i } = ss;
  const still = () => state.session === ss && ss.i === i;
  await erased(...cardJob(queue[i], true));
  if (!still()) return;
  if (queue[i + 1] && state.settings.view !== 'art') await erased(...cardJob(queue[i + 1], false));
  for (const c of queue.slice(i + 1, i + 4)) {
    if (!still()) return;
    await fetch(cardJob(c, false)[0], { mode: 'cors' }).then((r) => r.blob()).catch(() => {});
  }
}

function header() {
  const { i, queue, mode } = state.session;
  const pct = Math.round((i / queue.length) * 100);
  return `<div class="qhead"><button class="ghost" data-action="quit" style="min-height:40px;padding:6px 10px">✕</button>
    <span>${mode === 'review' ? 'Review' : 'Practice'}${state.settings.hard ? ' · Hard' : ''} · ${i + 1} / ${queue.length}</span><span></span></div>
    <div class="progress"><div style="width:${pct}%"></div></div>`;
}

function sizeSlider() {
  const v = state.settings.cardSize;
  return `<label class="sizer"><span>Card size</span>
    <input type="range" id="card-size" min="${Q.CARD_SIZE_MIN}" max="100" step="5" value="${v}" aria-valuetext="${v}%">
    <output for="card-size">${v}%</output></label>`;
}

// The answer buttons. In hard mode they stay away until Hint is tapped.
const choiceList = (ss, card) => `<div class="choices">${ss.step === 'name'
  ? ss.nameChoices.map((c, k) => `<button class="choice" data-choice="${k}"><span class="key">${k + 1}</span>${esc(c.n)}</button>`).join('')
  : ss.fxChoices.map((c, k) => `<button class="choice fx" data-choice="${k}">${renderEffect(c.fx, null, [...namesOf(c), ...namesOf(card)])}</button>`).join('')}</div>`;
const askButtons = (ss, card) => (state.settings.hard
  ? '<div class="pair"><button class="big" data-action="hint">Hint</button><button class="big" data-action="reveal">Reveal</button></div>'
  : choiceList(ss, card));
const judgeButtons = '<div class="pair"><button class="big missed" data-action="missed">✗ Missed it</button><button class="big got" data-action="got">✓ Got it</button></div>';

// Hard mode buttons share a spot on screen, so ignore the second tap of a double tap.
const tooSoon = (ss) => performance.now() < ss.quietUntil;
const settle = (ss) => { ss.quietUntil = performance.now() + 350; };

function hint() {
  const ss = state.session;
  const pair = app.querySelector('.pair');
  if (!pair || ss.judge || tooSoon(ss)) return;
  settle(ss);
  pair.outerHTML = choiceList(ss, currentCard());
}

// Show the answer, then ask whether you knew it.
function reveal() {
  const ss = state.session;
  const card = currentCard();
  if (!app.querySelector('[data-action="reveal"]') || tooSoon(ss)) return;
  settle(ss);
  ss.judge = ss.step;
  if (ss.step === 'effect' || !card.fx) { showReveal(); return; }
  app.innerHTML = `
    ${header()}
    ${sizeSlider()}
    ${cardVisual(card, '', { keepName: true })}
    <p class="answer-line">It's <b>${esc(card.n)}</b></p>
    <p class="prompt">Did you know the name?</p>
    ${judgeButtons}`;
  paintCards();
}

function judge(ok) {
  const ss = state.session;
  const card = currentCard();
  if (!ss.judge || tooSoon(ss)) return;
  settle(ss);
  const what = ss.judge;
  ss.judge = null;
  if (what === 'name') ss.nameOk = ok; else ss.effectOk = ok;
  if (what === 'name' && card.fx) { showEffectStep(); return; }
  record(card, ss.nameOk, ss.effectOk);
  next();
}

function showQuestion() {
  const ss = state.session;
  if (ss.i >= ss.queue.length) { finishSession(); return; }
  const card = currentCard();
  const avoid = state.lastWrong.get(card.id) || new Set();
  ss.step = 'name';
  ss.nameOk = null; ss.effectOk = null; ss.recorded = false; ss.judge = null;
  ss.nameChoices = Q.nameChoices(card, state.cards, 'hard', avoid);
  ss.fxChoices = card.fx ? Q.effectChoices(card, state.cards, 'hard', avoid) : null;
  state.lastWrong.set(card.id, new Set([...ss.nameChoices, ...(ss.fxChoices || [])].map((c) => c.id).filter((id) => id !== card.id)));
  app.innerHTML = `
    ${header()}
    ${sizeSlider()}
    ${cardVisual(card)}
    <p class="prompt">What's this card called?</p>
    ${askButtons(ss, card)}`;
  paintCards().then(() => { if (state.session === ss) prepareAhead(); });
}

function vibrate() { if (state.settings.haptics && navigator.vibrate) navigator.vibrate(40); }

function answer(k) {
  const ss = state.session;
  const card = currentCard();
  const buttons = [...app.querySelectorAll('.choice')];
  if (!buttons.length || buttons[0].disabled || performance.now() < ss.quietUntil) return;
  const list = ss.step === 'name' ? ss.nameChoices : ss.fxChoices;
  const ok = list[k].id === card.id;
  buttons.forEach((b, j) => {
    b.disabled = true;
    if (list[j].id === card.id) b.classList.add('correct');
    else if (j === k) b.classList.add('wrong');
    else b.classList.add('dim');
  });
  if (!ok) vibrate();
  if (ss.step === 'name') {
    ss.nameOk = ok;
    ss.timer = setTimeout(() => (card.fx ? showEffectStep() : showReveal()), ok ? 550 : 1100);
  } else {
    ss.effectOk = ok;
    ss.timer = setTimeout(showReveal, ok ? 550 : 1300);
  }
}

function showEffectStep() {
  const ss = state.session;
  const card = currentCard();
  ss.step = 'effect';
  app.innerHTML = `
    ${header()}
    ${sizeSlider()}
    ${cardVisual(card, 'small', { keepName: true })}
    <p class="answer-line">${ss.nameOk ? '✓' : '✗'} It's <b>${esc(card.n)}</b></p>
    <p class="prompt">What does it do?</p>
    ${askButtons(ss, card)}`;
  paintCards();
  window.scrollTo(0, 0);
}

async function showReveal() {
  const ss = state.session;
  const card = currentCard();
  ss.step = 'reveal';
  if (!ss.judge) await record(card, ss.nameOk, ss.effectOk);
  const fr = card.fr;
  const tierName = fr ? (fr.k === 2 ? 'Meta' : fr.k === 1 ? 'Seen recently' : 'Rarely played') : null;
  const res = (label, ok) => (ok == null ? '' : `<span class="pill ${ok ? 'ok' : 'no'}">${ok ? '✓' : '✗'} ${label}</span>`);
  app.innerHTML = `
    ${header()}
    <div class="reveal">
      ${cardVisual(card, 'large', { keepName: true })}
      <div class="results">${res('Name', ss.nameOk)}${res('Effect', ss.effectOk)}</div>
      ${ss.judge ? `<p class="prompt">Did you know the ${ss.judge}?</p>` : ''}
      <div class="name">${esc(card.n)}</div>
      <div class="fxbox">${renderEffect(card.fx, card.n)}</div>
      ${fr ? `<p class="meta-line">${tierName} · in ${fmt(fr.r)} decklists in ~60 days · <a href="https://fractalofin.site/card/${esc(fr.s)}.html" target="_blank" rel="noopener">Fractal</a></p>` : ''}
      <div class="row" style="justify-content:space-between">
        <button class="link" data-action="report">Erasing looks off?</button>
        <a class="small" href="https://index.gatcg.com/card/${esc(card.s)}" target="_blank" rel="noopener">Index ↗</a>
      </div>
      <div class="sticky-bottom">${ss.judge
        ? judgeButtons
        : '<button class="primary big" data-action="next" style="width:100%">Next</button>'}</div>
    </div>`;
  // Animate the reveal: show the erased card, then fade the real one in.
  const wrap = app.querySelector('.cardwrap');
  if (wrap) {
    await Promise.race([paintCards(), new Promise((r) => setTimeout(r, 1500))]);
    requestAnimationFrame(() => requestAnimationFrame(() => wrap.classList.add('revealed')));
  }
}

async function record(card, nameOk, effectOk) {
  const ss = state.session;
  ss.recorded = true;
  ss.log.push({ id: card.id, nameOk, effectOk });
  const prev = state.progress.get(card.id);
  const rec = prev ? { ...prev } : { id: card.id, n: Q.newFact(), e: Q.newFact() };
  const scheduling = ss.mode === 'review';
  const apply = (fact, ok) => {
    if (ok == null) return fact;
    if (scheduling) return Q.grade(fact, ok);
    return { ...fact, right: fact.right + (ok ? 1 : 0), wrong: fact.wrong + (ok ? 0 : 1) };
  };
  rec.n = apply(rec.n, nameOk);
  rec.e = apply(rec.e, effectOk);
  rec.last = Date.now();
  state.progress.set(card.id, rec);
  if (scheduling && Q.isNewRec(prev)) {
    if (state.newToday.date !== today()) state.newToday = { date: today(), count: 0 };
    state.newToday.count++;
    kvSet('newToday', state.newToday).catch(() => {});
  }
  progressPut(rec).catch(() => {});
  // Missed in review: see it again 5 cards later, once.
  if (scheduling && (nameOk === false || effectOk === false) && !ss.requeued.has(card.id)) {
    ss.requeued.add(card.id);
    ss.queue.splice(Math.min(ss.i + 6, ss.queue.length), 0, card);
  }
}

// Leaving partway through a card: keep what was answered.
function recordPartial() {
  const ss = state.session;
  if (!ss.recorded && ss.nameOk != null) record(currentCard(), ss.nameOk, ss.effectOk);
}

function next() {
  state.session.i++;
  state.session.quietUntil = performance.now() + 350; // ignore the second tap of a double tap
  showQuestion();
  window.scrollTo(0, 0);
}

function finishSession() {
  const ss = state.session;
  ss.done = true;
  ss.step = 'done';
  const named = ss.log.filter((l) => l.nameOk != null);
  const fxd = ss.log.filter((l) => l.effectOk != null);
  const missed = [...new Set(ss.log.filter((l) => l.nameOk === false || l.effectOk === false).map((l) => l.id))].map((id) => state.byId.get(id)).filter(Boolean);
  app.innerHTML = `
    <header class="top"><h1>Session done</h1></header>
    <div class="stat-grid">
      <div class="stat"><b>${ss.log.length}</b><span>answered</span></div>
      <div class="stat"><b>${named.filter((l) => l.nameOk).length}/${named.length}</b><span>names</span></div>
      <div class="stat"><b>${fxd.filter((l) => l.effectOk).length}/${fxd.length}</b><span>effects</span></div>
    </div>
    ${missed.length ? `<section class="panel"><h3>Missed</h3><ul class="list">${missed.map((c) => `<li>${esc(c.n)}</li>`).join('')}</ul></section>` : '<p class="muted">No misses. Nice.</p>'}
    <div class="btn-col">
      <button class="primary" data-action="${ss.mode}">Another ${ss.mode === 'review' ? 'review' : 'practice'} session</button>
      <button data-action="home">Home</button>
    </div>`;
}

// ---------- stats ----------

function renderStats() {
  go('stats');
  const recs = [...state.progress.values()];
  const sum = (f) => recs.reduce((a, r) => a + f(r), 0);
  const nR = sum((r) => r.n.right); const nW = sum((r) => r.n.wrong);
  const eR = sum((r) => r.e.right); const eW = sum((r) => r.e.wrong);
  const pctTxt = (a, b) => (a + b ? `${Math.round((100 * a) / (a + b))}%` : '–');
  const boxes = [1, 2, 3, 4, 5].map((b) => recs.filter((r) => r.n.box === b).length);
  const missed = recs.filter((r) => r.n.wrong + r.e.wrong > 0)
    .sort((a, b) => (b.n.wrong + b.e.wrong) - (a.n.wrong + a.e.wrong)).slice(0, 10)
    .map((r) => ({ c: state.byId.get(r.id), w: r.n.wrong + r.e.wrong })).filter((x) => x.c);
  const imgCount = new Set(pool().map((c) => Q.quizEdition(c, state.settings.sets.length ? new Set(state.settings.sets) : null, state.setDates).i)).size;
  app.innerHTML = `
    <header class="top"><button class="ghost" data-action="home">‹ Back</button><b>Stats</b></header>
    <div class="stat-grid">
      <div class="stat"><b>${fmt(recs.length)}</b><span>cards seen</span></div>
      <div class="stat"><b>${pctTxt(nR, nW)}</b><span>names right</span></div>
      <div class="stat"><b>${pctTxt(eR, eW)}</b><span>effects right</span></div>
    </div>
    <section class="panel">
      <h3>Name boxes (1 = learning, 5 = known)</h3>
      <div class="boxes">${boxes.map((n, k) => `<div><b>${n}</b>box ${k + 1}</div>`).join('')}</div>
    </section>
    ${missed.length ? `<section class="panel"><h3>Most missed</h3><ol class="list">${missed.map((x) => `<li>${esc(x.c.n)} <span class="muted small">(${x.w})</span></li>`).join('')}</ol></section>` : ''}
    <section class="panel">
      <h3>Card data</h3>
      <p id="status" class="status">${esc(state.status || dataLine())}</p>
      <p class="small muted">Data version ${esc(state.version || '?')}. The app checks for new data at most once a day.</p>
      <button data-action="update">Check for new data</button>
      <button data-action="offline">Save images for offline (${fmt(imgCount)} in current pool)</button>
      <p id="offline-status" class="status"></p>
    </section>
    <section class="panel">
      <h3>Backup</h3>
      <div class="row"><button class="grow" data-action="export">Export progress</button><button class="grow" data-action="import">Import</button></div>
      <input type="file" id="import-file" accept="application/json" hidden>
      <button class="ghost" data-action="reset" style="color:var(--bad)">Reset all progress</button>
    </section>
    ${state.reports.length ? `<section class="panel"><h3>Cards reported as erased wrong (${state.reports.length})</h3>
      <p class="small muted">${state.reports.map(esc).join(', ')}</p>
      <div class="row"><button class="grow" data-action="copy-reports">Copy list</button><button class="grow" data-action="clear-reports">Clear</button></div></section>` : ''}`;
}

const IMAGE_CACHE = 'card-images-v1'; // same cache as sw.js
let savingOffline = false;

async function saveOffline() {
  if (savingOffline) return;
  if (!('caches' in window)) { alert('This browser can\'t save images for offline use.'); return; }
  savingOffline = true;
  const say = (text) => { const el = document.getElementById('offline-status'); if (el) el.textContent = text; };
  try {
    const cache = await caches.open(IMAGE_CACHE);
    const all = [...new Set(pool().map((c) => cardJob(c, false)[0]))];
    const have = new Set((await cache.keys()).map((r) => r.url));
    const todo = all.filter((u) => !have.has(u));
    if (!todo.length) { say(`All ${fmt(all.length)} images are already saved.`); return; }
    const mins = Math.ceil(todo.length / 60);
    if (!confirm(`Download ${fmt(todo.length)} card images for offline use? They download one per second to go easy on the card site, so this takes about ${mins} minute${mins === 1 ? '' : 's'} with the app open. You can stop and carry on later.`)) return;
    let saved = 0; let failed = 0;
    for (const u of todo) {
      const start = Date.now();
      try {
        const r = await fetch(u, { mode: 'cors' });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        await cache.put(u, r);
        saved++;
      } catch (err) {
        if (err.name === 'QuotaExceededError') { say(`Your phone's storage is full. ${fmt(saved)} images were saved.`); return; }
        failed++;
      }
      say(`Saved ${fmt(saved)} / ${fmt(todo.length)}${failed ? ` (${failed} failed)` : ''}…`);
      await new Promise((r) => setTimeout(r, Math.max(0, 1000 - (Date.now() - start))));
    }
    say(`Done: ${fmt(saved)} images saved${failed ? `, ${failed} failed. Tap again to retry those` : ''}.`);
  } catch (err) {
    say(`Couldn't save images (${err.message}).`);
  } finally {
    savingOffline = false;
  }
}

async function exportProgress() {
  const data = { app: 'ga-card-trainer', exportedAt: new Date().toISOString(), settings: state.settings, progress: [...state.progress.values()] };
  const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `ga-trainer-progress-${today()}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// Check a backup before anything is replaced.
function cleanRecords(list) {
  const num = (x) => (Number.isFinite(x) && x >= 0 ? x : 0);
  const fact = (f) => ({ box: Math.min(5, Math.round(num(f?.box))), due: num(f?.due), right: num(f?.right), wrong: num(f?.wrong) });
  return list.map((r) => {
    if (!r || typeof r.id !== 'string' || !r.id || (!r.n && !r.e)) throw new Error('the file is damaged. Your progress was not changed');
    return { id: r.id, n: fact(r.n), e: fact(r.e), last: num(r.last) };
  });
}
function cleanSettings(saved) {
  const out = { ...Q.DEFAULT_SETTINGS };
  for (const k of Object.keys(out)) {
    const v = saved[k];
    if (Array.isArray(out[k]) ? Array.isArray(v) && v.every((x) => typeof x === 'string') : typeof v === typeof out[k]) out[k] = v;
  }
  return out;
}

async function importProgress(file) {
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== 'ga-card-trainer' || !Array.isArray(data.progress)) throw new Error('not a GA Card Trainer backup');
    const recs = cleanRecords(data.progress);
    if (!confirm(`Import ${recs.length} card records? This replaces your current progress.`)) return;
    await progressReplace(recs);
    state.progress = new Map(recs.map((r) => [r.id, r]));
    if (data.settings) { state.settings = cleanSettings(data.settings); applyCardSize(); saveSettings(); }
    renderStats();
  } catch (err) {
    alert(`Import failed: ${err.message}`);
  }
}

// ---------- events ----------

app.addEventListener('click', async (ev) => {
  const t = ev.target.closest('button, [data-action]');
  if (!t) return;
  const s = state.settings;
  if (t.dataset.choice != null) { answer(Number(t.dataset.choice)); return; }
  if (t.dataset.seg) {
    const v = t.dataset.value;
    s[t.dataset.seg] = /^\d+$/.test(v) ? Number(v) : v;
    t.parentElement.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b === t)));
    saveSettings(); updatePoolCount(); return;
  }
  if (t.dataset.set) {
    const k = t.dataset.set;
    s.sets = s.sets.includes(k) ? s.sets.filter((x) => x !== k) : [...s.sets, k];
    t.setAttribute('aria-pressed', String(s.sets.includes(k)));
    saveSettings(); updatePoolCount(); return;
  }
  if (t.dataset.element) {
    const k = t.dataset.element;
    s.elements = s.elements.includes(k) ? s.elements.filter((x) => x !== k) : [...s.elements, k];
    t.setAttribute('aria-pressed', String(s.elements.includes(k)));
    saveSettings(); updatePoolCount(); return;
  }
  switch (t.dataset.action) {
    case 'home': if (history.state && history.state.view) history.back(); else renderHome(); break;
    case 'setup': renderSetup(); break;
    case 'stats': renderStats(); break;
    case 'review': startSession('review'); break;
    case 'practice': startSession('practice'); break;
    case 'next': next(); break;
    case 'hint': hint(); break;
    case 'reveal': reveal(); break;
    case 'got': judge(true); break;
    case 'missed': judge(false); break;
    case 'quit': history.back(); break;
    case 'retry': checkForUpdate(true); break;
    case 'update': checkForUpdate(true); break;
    case 'offline': saveOffline(); break;
    case 'export': exportProgress(); break;
    case 'import': document.getElementById('import-file').click(); break;
    case 'reset':
      if (confirm('Delete all progress? This cannot be undone. Export a backup first if you want one.')) {
        await progressClear().catch(() => {});
        state.progress = new Map();
        state.newToday = { date: today(), count: 0 };
        kvSet('newToday', state.newToday).catch(() => {});
        renderStats();
      }
      break;
    case 'report': {
      const slug = currentCard()?.s;
      if (slug && !state.reports.includes(slug)) { state.reports.push(slug); kvSet('reports', state.reports).catch(() => {}); }
      t.textContent = 'Thanks, noted';
      t.disabled = true;
      break;
    }
    case 'copy-reports': navigator.clipboard?.writeText(state.reports.join('\n')).then(() => { t.textContent = 'Copied'; }); break;
    case 'clear-reports': state.reports = []; kvSet('reports', []).catch(() => {}); renderStats(); break;
    case 'clear-sets':
      s.sets = []; saveSettings(); app.querySelectorAll('[data-set]').forEach((b) => b.setAttribute('aria-pressed', 'false')); updatePoolCount(); break;
    case 'clear-elements':
      s.elements = []; saveSettings(); app.querySelectorAll('[data-element]').forEach((b) => b.setAttribute('aria-pressed', 'false')); updatePoolCount(); break;
    default: break;
  }
});

// Card size slider: resize while dragging, save on release.
app.addEventListener('input', (ev) => {
  if (ev.target.id !== 'card-size') return;
  state.settings.cardSize = Number(ev.target.value);
  applyCardSize();
  const label = `${state.settings.cardSize}%`;
  ev.target.setAttribute('aria-valuetext', label);
  ev.target.nextElementSibling.textContent = label;
});

app.addEventListener('change', (ev) => {
  const t = ev.target;
  if (t.id === 'card-size') saveSettings();
  if (t.dataset.toggle) {
    state.settings[t.dataset.toggle] = t.checked;
    saveSettings(); updatePoolCount();
  }
  if (t.id === 'import-file' && t.files[0]) { importProgress(t.files[0]); t.value = ''; }
});

// Keyboard: 1-4 to answer, Enter or Space for Next. Hard mode: H hint, R reveal,
// Y got it, N missed it.
document.addEventListener('keydown', (ev) => {
  if (state.view !== 'quiz' || !state.session) return;
  const hardKey = !ev.ctrlKey && !ev.metaKey && !ev.altKey && { h: hint, r: reveal, y: () => judge(true), n: () => judge(false) }[ev.key.toLowerCase()];
  if (hardKey) { hardKey(); return; }
  if (state.session.judge) return;
  if (/^[1-4]$/.test(ev.key) && state.session.step !== 'reveal') answer(Number(ev.key) - 1);
  else if ((ev.key === 'Enter' || ev.key === ' ') && state.session.step === 'reveal' && !ev.target.closest?.('a, button')) { ev.preventDefault(); next(); }
});

// Swipe left on the reveal screen for Next.
let touch = null;
app.addEventListener('touchstart', (ev) => { touch = ev.touches.length === 1 ? { x: ev.touches[0].clientX, y: ev.touches[0].clientY } : null; }, { passive: true });
app.addEventListener('touchend', (ev) => {
  const from = touch;
  touch = null;
  if (!from || state.view !== 'quiz' || state.session?.step !== 'reveal' || state.session.judge) return;
  const dx = ev.changedTouches[0].clientX - from.x;
  const dy = ev.changedTouches[0].clientY - from.y;
  if (dx < -70 && Math.abs(dy) < Math.abs(dx) / 2) next(); // sideways, not a slanted scroll
});

boot();
