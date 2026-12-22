// UI test on a Pixel 7-sized Chrome: home, setup toggles, practice and
// review flows, stats, offline reload. Card images are replaced by
// test/placeholder.jpg because the test machine can't reach the API.
// Rebuilds the test site from public/ on every run, so it always tests the current code.
// Usage: node test/ui.test.mjs [site folder] [screenshot folder]
import { createRequire } from 'node:module';
const { chromium, devices } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || 'playwright');
import { spawn, execFileSync } from 'node:child_process';
import { readFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const site = process.argv[2] || '/tmp/site';
const shots = process.argv[3] || '/tmp/shots';
await mkdir(shots, { recursive: true });
execFileSync('node', [path.join(root, 'test', 'make-fixture.mjs'), site], { stdio: 'inherit' });
const PORT = 8123;
const server = spawn('python3', ['-m', 'http.server', String(PORT), '--directory', site], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 800));

const placeholder = await readFile(path.join(root, 'test', 'placeholder.jpg'));
const snap = JSON.parse(await readFile(path.join(site, 'data', 'cards.json'), 'utf8'));
const kind = (c) => (c.t.includes('CHAMPION') ? 'champion' : c.t.includes('TOKEN') ? 'token' : c.t.includes('MASTERY') ? 'mastery' : 'other');
const expectDefault = snap.cards.filter((c) => c.std && kind(c) !== 'token' && kind(c) !== 'mastery').length;
const expectTokens = snap.cards.filter((c) => c.std && kind(c) !== 'mastery').length;
const expectNoChamps = snap.cards.filter((c) => c.std && kind(c) === 'other').length + 0;

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const context = await browser.newContext({ ...devices['Pixel 7'] });
let imageHits = 0;
await context.route('https://api.gatcg.com/cards/images/**', (route) => {
  imageHits++;
  route.fulfill({ status: 200, body: placeholder, headers: { 'content-type': 'image/jpeg', 'access-control-allow-origin': '*' } });
});
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error' && !/favicon/.test(m.text())) errors.push(`console: ${m.text()}`); });
page.on('dialog', (d) => d.accept());

const base = `http://localhost:${PORT}/`;
const step = async (name, on = page) => { await on.screenshot({ path: path.join(shots, `${name}.png`) }); };
const poolCount = async () => Number((await page.locator('#poolcount').textContent()).replace(/\D/g, ''));

try {
  // ---- home
  await page.goto(base);
  await page.getByText('cards', { exact: false }).first().waitFor();
  await page.locator('.panel b').first().waitFor();
  const homeCount = Number((await page.locator('.panel b').first().textContent()).replace(/\D/g, ''));
  assert.equal(homeCount, expectDefault, 'default pool = Standard-legal, no tokens, no masteries');
  await step('01-home');

  // ---- setup toggles
  await page.getByRole('button', { name: 'Change' }).click();
  await page.locator('#poolcount').waitFor();
  assert.equal(await poolCount(), expectDefault);
  await page.locator('[data-toggle="tokens"]').click({ force: true });
  assert.equal(await poolCount(), expectTokens, 'tokens toggle adds tokens');
  await page.locator('[data-toggle="tokens"]').click({ force: true });
  await page.locator('[data-toggle="excludeChampions"]').click({ force: true });
  assert.equal(await poolCount(), expectNoChamps, 'exclude champions');
  await page.locator('[data-toggle="excludeChampions"]').click({ force: true });
  await page.locator('[data-seg="tier"][data-value="meta"]').click();
  const metaExpected = snap.cards.filter((c) => c.std && kind(c) !== 'token' && kind(c) !== 'mastery' && c.fr?.k >= 2).length;
  assert.equal(await poolCount(), metaExpected, 'meta tier');
  await step('02-setup');
  await page.locator('[data-seg="tier"][data-value="any"]').click();
  await page.locator('[data-set="PTM"]').click();
  assert.equal(await poolCount(), expectDefault, 'all fixture cards are in PTM');
  await page.locator('[data-action="clear-sets"]').click();
  await page.locator('[data-seg="length"][data-value="10"]').click();
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByText('Practice').waitFor();

  // ---- practice: three cards through name, effect, reveal
  await page.getByRole('button', { name: /Practice/ }).click();
  for (let k = 0; k < 3; k++) {
    await page.locator('.choice').first().waitFor();
    assert.equal(await page.locator('.choice').count(), 4, '4 name choices');
    const alts = await page.locator('.cardwrap img, .artonly img').evaluateAll((els) => els.map((e) => e.alt));
    assert.ok(alts.every((a) => a === ''), 'no alt text that leaks the name');
    await page.locator('.cardwrap.painted').waitFor({ timeout: 5000 });
    const origOpacity = await page.locator('.cardwrap img.orig').evaluate((e) => getComputedStyle(e).opacity);
    assert.equal(origOpacity, '0', 'real card hidden until the reveal');
    if (k === 0) await step('03-name-question');
    if (k === 0) { // card size slider
      const h = async () => (await page.locator('.cardwrap').boundingBox()).height;
      const full = await h();
      const y = (await page.locator('#card-size').boundingBox()).y;
      await page.locator('#card-size').fill('15');
      assert.ok(Math.abs((await h()) / full - 0.15) < 0.01, 'slider shrinks the card to 15%');
      assert.equal((await page.locator('#card-size').boundingBox()).y, y, 'slider stays put while the card shrinks');
      await step('03b-smallest');
      await page.locator('#card-size').fill('40');
      assert.ok(Math.abs((await h()) / full - 0.4) < 0.01, '40%');
      await step('03c-40pct');
    }
    if (k > 0) assert.equal(await page.locator('#card-size').inputValue(), '40', 'size kept for the next card');
    await page.locator('.choice').nth(k % 4).click();
    await page.locator('.choice.correct').waitFor();
    // effect step (or straight to reveal for cards with no text)
    await page.waitForSelector('.choice.fx:not([disabled]), .reveal', { timeout: 4000 });
    if (await page.locator('.choice.fx').count()) {
      const html = await page.locator('.choices').innerHTML();
      assert.ok(!html.includes('CARDNAME'), 'CARDNAME replaced in effect choices');
      const answerName = (await page.locator('.answer-line b').textContent()).trim();
      const choiceText = await page.locator('.choices').innerText();
      assert.ok(!choiceText.includes(answerName), `answer name "${answerName}" hidden in effect choices`);
      assert.ok(await page.locator('.choice.fx').count() >= 2);
      assert.ok((await page.locator('.cardwrap').boundingBox()).height < 839 * 0.5 * 0.4 + 2, 'effect step keeps the chosen size');
      if (k === 0) await step('04-effect-question');
      await page.locator('.choice.fx').first().click();
    }
    await page.locator('.reveal .name').waitFor();
    assert.ok((await page.locator('.cardwrap').boundingBox()).height > 300, 'reveal shows the full-size card');
    if (k === 0) { await page.waitForTimeout(500); await step('05-reveal'); }
    await page.getByRole('button', { name: 'Next' }).click();
    await page.waitForTimeout(400); // taps right after Next are ignored
  }
  await page.locator('[data-action="quit"]').click();
  await page.getByRole('button', { name: /Review/ }).waitFor();

  // ---- review: answer a whole session
  await page.getByRole('button', { name: /Review/ }).click();
  for (let guard = 0; guard < 60; guard++) {
    if (await page.getByText('Session done').count()) break;
    const fx = page.locator('.choice.fx:not([disabled])');
    const nm = page.locator('.choice:not(.fx):not([disabled])');
    if (await page.locator('.reveal .name').count()) { await page.getByRole('button', { name: 'Next' }).click(); await page.waitForTimeout(400); continue; }
    if (await fx.count()) { await fx.nth(guard % 2).click(); await page.waitForTimeout(1400); continue; }
    if (await nm.count()) { await nm.nth(guard % 3).click(); await page.waitForTimeout(1200); continue; }
    await page.waitForTimeout(300);
  }
  await page.getByText('Session done').waitFor();
  await step('06-session-done');
  const answered = Number(await page.locator('.stat b').first().textContent());
  assert.ok(answered >= 10, `review answered ${answered}`);

  // ---- stats
  await page.getByRole('button', { name: 'Home' }).click();
  await page.getByRole('button', { name: 'Stats' }).click();
  await page.getByText('Name boxes').waitFor();
  await step('07-stats');
  const seen = Number((await page.locator('.stat b').first().textContent()).replace(/\D/g, ''));
  assert.ok(seen >= 10, 'progress saved');

  // ---- other view modes render
  await page.getByRole('button', { name: '‹ Back' }).click();
  await page.getByRole('button', { name: 'Change' }).click();
  await page.locator('[data-seg="view"][data-value="art"]').click();
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: /Practice/ }).click();
  await page.locator('.artonly').waitFor();
  await page.waitForTimeout(300);
  assert.equal(await page.locator('#card-size').inputValue(), '40', 'size saved between sessions');
  await step('08-art-only');
  await page.locator('[data-action="quit"]').click();
  await page.getByRole('button', { name: 'Change' }).click();
  await page.locator('[data-seg="view"][data-value="erase"]').click();
  await page.getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: /Practice/ }).click();
  await page.locator('.cardwrap.painted').waitFor();
  await step('09-erased-again');
  await page.locator('[data-action="quit"]').click();

  // ---- offline reload (service worker + IndexedDB)
  await page.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller);
  await context.setOffline(true);
  await page.reload();
  await page.getByRole('button', { name: /Review/ }).waitFor({ timeout: 8000 });
  await page.getByRole('button', { name: /Practice/ }).click();
  assert.equal(await page.locator('#card-size').inputValue(), '40', 'size survives a reload');
  await step('10-offline-home');
  await context.setOffline(false);

  // ---- bug checks, each in a fresh browser profile
  const fresh = async (options = {}, init) => {
    const c = await browser.newContext({ ...devices['Pixel 7'], ...options });
    if (init) await c.addInitScript(init);
    await c.route('https://api.gatcg.com/cards/images/**', (r) => r.fulfill({ status: 200, body: placeholder, headers: { 'content-type': 'image/jpeg', 'access-control-allow-origin': '*' } }));
    const p = await c.newPage();
    p.said = [];
    p.on('dialog', (d) => { p.said.push(d.message()); d.accept(); });
    p.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    return p;
  };
  const play = async (p, mode = 'practice') => { await p.goto(base); await p.locator(`[data-action="${mode}"]:not([disabled])`).click(); await p.locator('.choice').first().waitFor(); };
  const toReveal = async (p) => { await p.locator('.choice').first().click(); await p.waitForSelector('.choice.fx, .reveal'); if (await p.locator('.choice.fx').count()) await p.locator('.choice.fx').first().click(); await p.locator('.reveal .name').waitFor(); };
  const db = (p, store, fn, arg) => p.evaluate(([st, f, a]) => new Promise((done) => { const q = indexedDB.open('ga-trainer'); q.onsuccess = () => { const t = q.result.transaction(st, 'readwrite'); const r = new Function('s', 'a', `return ${f}`)(t.objectStore(st), a); t.oncomplete = () => { q.result.close(); done(r?.result); }; }; }), [store, fn, arg]);
  let p;

  // storage blocked: still playable, and says so
  p = await fresh({}, () => { Object.defineProperty(window, 'indexedDB', { get: () => ({ open() { throw new Error('denied'); } }) }); });
  await play(p); await toReveal(p); await p.goto(base);
  await p.getByText("progress won't be saved").waitFor();
  await p.context().close();

  // leaving mid-card keeps the answer; a new session isn't disturbed by the old one
  p = await fresh(); await play(p, 'review');
  await p.locator('.choice').first().click();
  await p.locator('[data-action="quit"]').click();
  await p.locator('[data-action="practice"]').click();
  await p.waitForTimeout(1500);
  assert.equal(await p.locator('.prompt').innerText(), "What's this card called?", 'new session stays on its first question');
  assert.equal(await db(p, 'progress', 's.count()'), 1, 'the answer given before leaving is saved');
  await p.context().close();

  // double tap on Next, slanted scroll, sideways swipe
  p = await fresh(); await play(p); await toReveal(p); await p.waitForTimeout(700);
  const swipe = (dx, dy) => p.evaluate(([x, y]) => { const a = document.querySelector('.reveal'); const t = (cx, cy) => new Touch({ identifier: 1, target: a, clientX: cx, clientY: cy }); a.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [t(300, 700)], changedTouches: [t(300, 700)] })); a.dispatchEvent(new TouchEvent('touchend', { bubbles: true, touches: [], changedTouches: [t(300 + x, 700 + y)] })); }, [dx, dy]);
  await swipe(-80, -500);
  assert.ok(await p.locator('.reveal').count(), 'slanted scroll stays on the answer');
  const nx = await p.locator('[data-action="next"]').boundingBox();
  await p.touchscreen.tap(nx.x + nx.width / 2, nx.y + nx.height / 2); await p.waitForTimeout(100);
  await p.touchscreen.tap(nx.x + nx.width / 2, nx.y + nx.height / 2); await p.waitForTimeout(200);
  assert.equal(await p.locator('.choice[disabled]').count(), 0, 'double tap does not answer the next card');
  await p.waitForTimeout(200); await toReveal(p); await swipe(-120, 10);
  assert.equal(await p.locator('.reveal').count(), 0, 'sideways swipe goes to the next card');

  // backups: a damaged one changes nothing, a good one loads
  await p.goto(base); await p.locator('[data-action="stats"]').click();
  const give = async (progress) => { await p.setInputFiles('#import-file', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ app: 'ga-card-trainer', progress, settings: { length: 'x', cardSize: 30 } })) }); await p.waitForTimeout(400); };
  const had = await db(p, 'progress', 's.count()');
  assert.ok(had > 0);
  await give([{ id: 'ok', n: { box: 1 } }, { n: { box: 1 } }]);
  assert.match(p.said.at(-1), /not changed/);
  assert.equal(await db(p, 'progress', 's.count()'), had, 'damaged backup leaves progress alone');
  await give(['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, n: { box: 2, due: 5, right: 1, wrong: 0 }, e: { box: 1 } })));
  assert.equal(await db(p, 'progress', 's.count()'), 5);
  const kept = await db(p, 'kv', "s.get('settings')");
  assert.equal(kept.length, 20); assert.equal(kept.cardSize, 30);
  // reset also gives back today's new cards
  await db(p, 'kv', "s.put({ date: a, count: 20 }, 'newToday')", await p.evaluate(() => new Date().toLocaleDateString('sv')));
  await p.goto(base); await p.getByText('0 new today').waitFor();
  await p.locator('[data-action="stats"]').click(); await p.locator('[data-action="reset"]').click(); await p.waitForTimeout(300);
  await p.goto(base); await p.getByText('20 new today').waitFor();

  // a failed data download is tried again on the next visit
  await db(p, 'kv', "(s.put(0, 'lastCheck'), s.put('old', 'version'))");
  await p.route('**/data/cards.json', (r) => r.abort()); await p.goto(base); await p.getByText('Offline: using').waitFor();
  await p.unroute('**/data/cards.json'); await p.goto(base); await p.waitForTimeout(800);
  assert.notEqual(await db(p, 'kv', "s.get('version')"), 'old', 'retried straight away');

  // offline images: skips saved ones, one per second, a second tap does nothing
  await p.evaluate(async (keep) => { const d = await (await fetch('data/cards.json')).json(); const c = await caches.open('card-images-v1'); for (const k of await c.keys()) await c.delete(k); const ids = [...new Set(d.cards.flatMap((x) => x.ed.map((e) => e.i)))]; const Q = await import('./js/quiz.js'); const shown = Q.buildPool(d.cards, Q.DEFAULT_SETTINGS).map((x) => Q.quizEdition(x, null, {}).i); for (const i of ids) if (!shown.slice(0, keep).includes(i)) await c.put(`https://api.gatcg.com/cards/images/${i}.jpg`, new Response('x')); }, 3);
  await p.locator('[data-action="stats"]').click(); const t0 = Date.now(); const asked = p.said.length;
  await p.locator('[data-action="offline"]').click(); await p.locator('[data-action="offline"]').click();
  await p.getByText('Done: 3 images saved').waitFor({ timeout: 9000 });
  assert.ok(Date.now() - t0 > 2500, 'one per second'); assert.equal(p.said.length - asked, 1, 'asked once');
  await p.context().close();

  // the day ends at local midnight: 4:30 pm Pacific is already tomorrow in UTC
  p = await fresh({ timezoneId: 'America/Los_Angeles' }); await p.clock.setFixedTime(new Date('2026-12-22T00:30:00Z'));
  await p.goto(base); await p.locator('[data-action="review"]').waitFor();
  await db(p, 'kv', "s.put({ date: '2026-12-21', count: 20 }, 'newToday')");
  await p.goto(base); await p.getByText('0 new today').waitFor();
  await p.context().close();

  // hard mode: hint or reveal, for the name and then the effect
  p = await fresh(); await p.goto(base);
  assert.equal(await p.locator('[data-toggle="hard"]').isChecked(), false, 'off by default');
  await p.locator('[data-toggle="hard"]').click({ force: true }); await p.waitForTimeout(200);
  await p.goto(base); assert.ok(await p.locator('[data-toggle="hard"]').isChecked(), 'remembered');
  await step('11-hard-home', p);
  const tap = async (a) => { await p.waitForTimeout(400); await p.locator(`[data-action="${a}"]`).click(); };
  const rec = () => db(p, 'progress', 's.getAll()');
  await p.locator('[data-action="review"]').click(); await p.locator('.cardwrap.painted').waitFor();
  assert.equal(await p.locator('.choice').count(), 0, 'no choices at first');
  await step('12-hard-question', p);
  await tap('hint'); assert.equal(await p.locator('.choice').count(), 4, 'hint shows the four names');
  assert.equal(await p.locator('.pair').count(), 0);
  await p.waitForTimeout(400); await p.locator('.choice').first().click();
  await p.locator('.prompt', { hasText: 'What does it do?' }).waitFor();
  assert.equal(await p.locator('.choice').count(), 0, 'effect starts without choices too');
  await step('13-hard-effect', p);
  await tap('hint'); assert.ok(await p.locator('.choice.fx').count() >= 2, 'hint shows the effects');
  await p.waitForTimeout(400); await p.locator('.choice.fx').first().click();
  await tap('next');
  // reveal both: a double tap must not mark it, and nothing is saved until it's marked
  await p.waitForTimeout(400); const rb = await p.locator('[data-action="reveal"]').boundingBox();
  for (let k = 0; k < 2; k++) { await p.touchscreen.tap(rb.x + rb.width / 2, rb.y + rb.height / 2); await p.waitForTimeout(80); }
  await p.locator('.prompt', { hasText: 'Did you know the name?' }).waitFor();
  assert.equal((await rec()).length, 1);
  await step('14-hard-name-revealed', p);
  const shown = await p.locator('.answer-line b').innerText();
  await tap('got'); assert.ok((await p.locator('.answer-line').innerText()).startsWith('✓'));
  await tap('reveal'); await p.locator('.reveal .fxbox').waitFor();
  assert.equal(await p.locator('.reveal .name').innerText(), shown);
  assert.equal(await p.locator('[data-action="next"]').count(), 0, 'mark it before moving on');
  await p.waitForTimeout(700); await step('15-hard-effect-revealed', p);
  await p.keyboard.press('Enter'); assert.ok(await p.locator('.reveal').count(), 'Enter does not skip marking');
  await tap('missed'); await p.waitForTimeout(200);
  assert.equal(await p.locator('.reveal').count(), 0, 'marking moves to the next card');
  const saved = (await rec()).find((r) => r.e.wrong === 1 && r.n.right === 1);
  assert.ok(saved && saved.n.box === 2 && saved.e.box === 1, 'both marks saved for scheduling');
  // leaving at the effect mark keeps the name
  await tap('reveal'); await tap('got'); await tap('reveal'); await p.waitForTimeout(400);
  await p.locator('[data-action="quit"]').click(); await p.waitForTimeout(400);
  const recs = await rec();
  assert.equal(recs.length, 3); assert.ok(recs.some((r) => r.n.right === 1 && r.e.right + r.e.wrong === 0));
  // keyboard, in practice; a full session ends normally
  await p.locator('[data-action="practice"]').click();
  for (let k = 0; k < 90 && !(await p.getByText('Session done').count()); k++) { await p.waitForTimeout(370); await p.keyboard.press(await p.locator('[data-action="got"]').count() ? 'y' : 'r'); }
  assert.equal(await p.locator('.stat b').nth(1).innerText(), '20/20');
  await p.context().close();

  // Ultra Rare printings: boxes only when the text sits on the art
  p = await fresh(); await p.goto(base);
  assert.deepEqual(await p.evaluate(async () => {
    const { eraseCard } = await import('./js/eraser.js');
    return [false, true].map((art) => {
      const c = document.createElement('canvas'); c.width = 500; c.height = 700; const g = c.getContext('2d');
      g.fillStyle = '#e8e4da'; g.fillRect(0, 0, 500, 700);
      if (art) for (let y = 500; y < 700; y += 10) for (let x = 0; x < 500; x += 10) { g.fillStyle = `hsl(${(x * 7 + y * 13) % 360} 70% ${40 + ((x * y) % 50)}%)`; g.fillRect(x, y, 10, 10); }
      g.fillStyle = '#e8e4da'; g.fillRect(20, 480, 200, 18); g.fillStyle = '#111'; g.fillRect(20, 490, 200, 1);
      const out = document.createElement('canvas'); eraseCard(c, out, 'default', { fullArt: true });
      return out.getContext('2d').getImageData(250, 560, 1, 1).data[0] < 120; // the box is dark
    });
  }), [false, true]);
  await p.context().close();

  // erasing runs in the background, and still works on phones that can't do that
  p = await fresh(); await play(p); await p.locator('.cardwrap.painted').waitFor();
  assert.equal(p.workers().length, 1, 'background worker in use');
  await p.waitForTimeout(1500); await p.locator('.choice').first().click(); await p.waitForSelector('.choice.fx, .reveal');
  assert.ok(await p.locator('.cardwrap.ready').count(), 'next step was prepared ahead');
  await p.context().close();
  for (const cut of [() => { delete window.OffscreenCanvas; }, () => { window.Worker = class { constructor() { setTimeout(() => this.onerror?.(new Event('error')), 50); } postMessage() {} terminate() {} }; }]) {
    p = await fresh({}, cut); await play(p); await p.locator('.cardwrap.painted').waitFor({ timeout: 5000 }); await p.context().close();
  }

  assert.deepEqual(errors, [], 'no page errors');
  console.log(`UI test passed. Image requests: ${imageHits}. Screenshots in ${shots}`);
} catch (err) {
  await step('99-failure').catch(() => {});
  console.error('UI test failed:', err.message);
  console.error(errors.join('\n'));
  process.exitCode = 1;
} finally {
  await browser.close();
  server.kill();
}
