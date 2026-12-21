// Quiz rules and effect text. Usage: node test/logic.test.mjs
import assert from 'node:assert/strict';
import * as Q from '../public/js/quiz.js';
import { renderEffect } from '../public/js/effect.js';

// ---- scheduling: a right answer only counts as learning when it was due
const DAY = 864e5; const t = Date.now();
let name = Q.newFact(); let fx = Q.newFact();
for (let k = 0; k < 4; k++) { name = Q.grade(name, true, t + k * 3e5); fx = Q.grade(fx, false, t + k * 3e5); }
assert.equal(name.box, 2, 'name stays at 1 day while only the effect is missed');
assert.equal(name.right, 4);
assert.equal(fx.box, 1);
let f = Q.newFact(); let now = t; const boxes = [];
for (let k = 0; k < 5; k++) { f = Q.grade(f, true, now); boxes.push(f.box); now = f.due + 1; }
assert.deepEqual(boxes, [2, 3, 4, 5, 5], 'on-time answers still move up');
assert.equal(Q.grade({ ...f, due: t + 9 * DAY }, false, t).box, 1, 'a miss always goes back to box 1');

// ---- wrong names: never the same name twice
const card = (id, n) => ({ id, n, t: ['CHAMPION'], c: ['MAGE'], el: ['NORM'], lv: 1, fx: 'x', ed: [] });
const all = [card('a', 'Alice'), card('b', 'Bea'), card('c', 'Cy'), ...Array.from({ length: 18 }, (_, i) => card('z' + i, 'Nameless Champion'))];
for (let k = 0; k < 300; k++) { const c = Q.nameChoices(all[k % all.length], all, 'hard'); assert.equal(new Set(c.map((x) => x.n)).size, c.length); }

// ---- bold and italic
const html = (s) => renderEffect(s).replace(/<\/b><b>|<\/i><i>/g, '');
assert.equal(html('**On Enter:** Draw *(now)*.'), '<p><b>On Enter:</b> Draw <i>(now)</i>.</p>');
assert.equal(html('***Equestrian* — On Enter:** x'), '<p><b><i>Equestrian</i> — On Enter:</b> x</p>');
assert.equal(html('**On Enter: ****Summon** a token.'), '<p><b>On Enter: Summon</b> a token.</p>');
assert.ok(!html('*(An **omen** counter.)').includes('*'), 'a missing closing asterisk is not shown');

// ---- offline cache: images show even if they can't be stored, and don't wait for storage
const { readFile } = await import('node:fs/promises'); const vm = await import('node:vm');
const code = await readFile(new URL('../public/sw.js', import.meta.url), 'utf8');
async function image(put) {
  const on = {}; let downloads = 0; const later = [];
  vm.runInNewContext(code, { URL, Request, Response, Map, Promise, Math: Object.assign(Object.create(Math), { random: () => 1 }),
    self: { addEventListener: (t, fn) => { on[t] = fn; }, location: { origin: 'https://x' } },
    fetch: async () => { downloads++; return new Response('img'); },
    caches: { open: async () => ({ match: async () => undefined, put }) } });
  const ask = () => { let r; on.fetch({ request: { method: 'GET', url: 'https://api.gatcg.com/cards/images/a.jpg' }, respondWith: (p) => { r = p; }, waitUntil: (p) => later.push(p) }); return r; };
  const t0 = performance.now();
  const both = await Promise.all([ask(), ask()]);
  const ms = performance.now() - t0;
  assert.deepEqual(await Promise.all(both.map((r) => r.text())), ['img', 'img']);
  assert.equal(downloads, 1, 'two requests for one image share a download');
  await Promise.all(later);
  return ms;
}
await image(async () => { throw new DOMException('full', 'QuotaExceededError'); });
assert.ok(await image(() => new Promise((r) => setTimeout(r, 300))) < 150, 'image shown before it is stored');
console.log('All logic tests passed.');
