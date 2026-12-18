// Builds a test copy of the site with 100 real Phantom Monarchs cards
// (test/sample-raw.json, trimmed by the same code as the sync script).
// Usage: node test/make-fixture.mjs /tmp/site
import { cp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = process.argv[2] || '/tmp/site';
await rm(out, { recursive: true, force: true });
await cp(path.join(root, 'public'), out, { recursive: true });
const raw = JSON.parse(await readFile(path.join(root, 'test', 'sample-raw.json'), 'utf8'));
const sets = Object.entries(raw.sets).map(([p, [n, d]]) => ({ p, n, d }));
// Fake competitive stats, deterministic: every 3rd card meta, every 2nd seen recently.
const cards = raw.cards.map((c, i) => ({ ...c, fr: { a: 500 - i, r: i % 3 === 0 ? 400 : i % 2 === 0 ? 30 : 2, w: 50, k: i % 3 === 0 ? 2 : i % 2 === 0 ? 1 : 0, s: c.s } }));
const snap = { schema: 1, generatedAt: new Date().toISOString(), lastFull: new Date().toISOString(), fractal: { at: new Date().toISOString(), rows: 100, matched: 100, metaTop: 300, metaMinRecent: 186, recentMin: 10 }, sets, cards };
await mkdir(path.join(out, 'data'), { recursive: true });
const body = JSON.stringify(snap);
await writeFile(path.join(out, 'data', 'cards.json'), body);
await writeFile(path.join(out, 'data', 'manifest.json'), JSON.stringify({ schema: 1, version: 'test-1', generatedAt: snap.generatedAt, cardCount: cards.length, bytes: body.length, competitive: true }));
console.log(`Fixture site at ${out}: ${cards.length} cards, ${sets.length} sets`);
