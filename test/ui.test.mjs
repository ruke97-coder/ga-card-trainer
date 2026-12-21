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
const step = async (name) => { await page.screenshot({ path: path.join(shots, `${name}.png`) }); };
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
  }
  await page.locator('[data-action="quit"]').click();
  await page.getByRole('button', { name: /Review/ }).waitFor();

  // ---- review: answer a whole session
  await page.getByRole('button', { name: /Review/ }).click();
  for (let guard = 0; guard < 60; guard++) {
    if (await page.getByText('Session done').count()) break;
    const fx = page.locator('.choice.fx:not([disabled])');
    const nm = page.locator('.choice:not(.fx):not([disabled])');
    if (await page.locator('.reveal .name').count()) { await page.getByRole('button', { name: 'Next' }).click(); continue; }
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
