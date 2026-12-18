// Offline test of scripts/sync.mjs: stubs fetch with API-shaped responses,
// runs a full sync and a delta sync into a temp copy of the project.
import { mkdtemp, cp, readFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const work = await mkdtemp(path.join(tmpdir(), 'ga-sync-'));
await mkdir(path.join(work, 'scripts'), { recursive: true });
await cp(path.join(root, 'scripts', 'sync.mjs'), path.join(work, 'scripts', 'sync.mjs'));

// A stub loader that replaces global fetch before the script runs.
const stub = `
const ed = (id, prefix, rarity, def) => ({ uuid: id, image: '/cards/images/' + id + '.jpg', rarity, is_default: def, configuration: 'default',
  set: { prefix, name: prefix + ' Set', release_date: '2025-12-05T00:00:00' } });
const card = (i, extra = {}) => ({ uuid: 'c' + i, name: 'Card ' + i, slug: 'card-' + i, effect: '**On Enter:** Draw a card. CARDNAME is great.',
  types: ['ALLY'], subtypes: ['HUMAN'], classes: ['WARRIOR'], elements: ['FIRE'], legality: null, cost: { type: 'memory', value: '2' },
  level: null, power: 2, life: 3, durability: null, speed: null, last_update: '2026-01-01', editions: [ed('e' + i, 'PTM', 1, true)], ...extra });
const all = Array.from({ length: 73 }, (_, i) => card(i));
all[5] = card(5, { name: "Aella, Zephyr's Hand", legality: { STANDARD: { limit: 0 } } });
all[6] = card(6, { types: ['TOKEN', 'ALLY'], speed: true });
const fractal = '<table><tbody>' + all.map((c, i) => '<tr>\\n<td><a href="/card/x' + i + '.html">' + c.name.replace("'", '&#39;') + '</a></td>\\n<td>' + (100 + i) + '</td>\\n<td>50.0%</td>\\n<td>' + (i * 3) + '</td>\\n<td>51.0%</td>\\n<td>$1.00</td>\\n</tr>').join('') + '</tbody></table>';
globalThis.__calls = [];
globalThis.fetch = async (url, opts) => {
  globalThis.__calls.push(String(url));
  const u = new URL(url);
  if (u.hostname === 'fractalofin.site') return new Response(fractal, { status: 200 });
  if (u.pathname === '/cards/search') {
    if (u.searchParams.get('last_update')) {
      const changed = { ...all[1], name: 'Card 1 (errata)' };
      return Response.json({ data: [changed], has_more: false, total_pages: 1 });
    }
    if (u.searchParams.get('edition_last_update')) return Response.json({ data: [card(999)], has_more: false, total_pages: 1 });
    const page = +u.searchParams.get('page'); const size = +u.searchParams.get('page_size');
    const data = all.slice((page - 1) * size, page * size);
    return Response.json({ data, has_more: page * size < all.length, total_pages: Math.ceil(all.length / size) });
  }
  return new Response('nope', { status: 404 });
};
process.on('exit', () => console.error('REQUESTS ' + globalThis.__calls.length + ' ' + JSON.stringify(globalThis.__calls.map(c => c.replace(/^https?:\\/\\//, '')))));
`;
const stubFile = path.join(work, 'stub.mjs');
await (await import('node:fs/promises')).writeFile(stubFile, stub);

const run = (args) => { const r = spawnSync('node', ['--import', stubFile, path.join(work, 'scripts', 'sync.mjs'), ...args], { cwd: work, encoding: 'utf8' }); if (r.status !== 0) { console.error(r.stderr); throw new Error('sync exited ' + r.status); } return r.stdout + r.stderr; };

// 1) Full sync
let out = run([]);
console.log(out.trim());
const snap1 = JSON.parse(await readFile(path.join(work, 'public', 'data', 'cards.json'), 'utf8'));
const man1 = JSON.parse(await readFile(path.join(work, 'public', 'data', 'manifest.json'), 'utf8'));
assert.equal(snap1.cards.length, 73);
assert.equal(man1.cardCount, 73);
const aella = snap1.cards.find((c) => c.id === 'c5');
assert.equal(aella.std, 0, 'banned card flagged non-standard');
assert.equal(aella.fr.a, 105, "fractal row matched despite the apostrophe entity");
assert.equal(snap1.cards.find((c) => c.id === 'c6').sp, 'fast');
assert.equal(snap1.cards.find((c) => c.id === 'c0').ed[0].i, 'e0');
assert.ok(snap1.fractal && snap1.fractal.matched === 73);
const metaCount = snap1.cards.filter((c) => c.fr?.k === 2).length;
assert.ok(metaCount >= 1 && metaCount <= 73);
assert.ok(snap1.sets.some((s) => s.p === 'PTM'));

// 2) Delta sync (snapshot is fresh, so no full pull and no Fractal read)
out = run([]);
console.log(out.trim());
const snap2 = JSON.parse(await readFile(path.join(work, 'public', 'data', 'cards.json'), 'utf8'));
assert.equal(snap2.cards.length, 74, 'new card from the edition delta added');
assert.equal(snap2.cards.find((c) => c.id === 'c1').n, 'Card 1 (errata)');
assert.ok(snap2.cards.find((c) => c.id === 'c1').fr, 'competitive data kept on changed card');
assert.equal(snap2.lastFull, snap1.lastFull);
console.log('\nAll sync tests passed.');
