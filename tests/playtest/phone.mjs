import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const dir = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const out = join(dir, 'out/playtest/phone'); mkdirSync(out, { recursive: true });
function findPlaywright() {
  for (const r of [dir, resolve(dir, '..'), ...readdirSync(resolve(dir, '..')).map((d) => resolve(dir, '..', d))]) {
    const p = join(r, 'node_modules', 'playwright-core');
    if (existsSync(p)) return createRequire(join(r, 'package.json'))('playwright-core');
  }
  throw new Error('playwright-core not found');
}
const { chromium } = findPlaywright();
const types = { '.html': 'text/html', '.js': 'text/javascript', '.ts': 'text/plain', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.opus': 'audio/ogg' };
const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '') || 'index.html';
  const parts = path.split('/');
  if (parts.some((p) => p.startsWith('.') || p === '..') || ['tests', 'tools', 'node_modules', 'out'].includes(parts[0])) { res.writeHead(404).end(); return; }
  const file = join(dir, path);
  if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;
const { launchChrome } = await import(new URL('../../../tools/gpu-chrome.mjs', import.meta.url));
const { browser, gpu, close } = await launchChrome(chromium);
console.log(`# chrome on ${gpu}`);
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error') console.log('console error:', m.text().slice(0, 200)); });
page.on('pageerror', (e) => console.log('pageerror', e.message));
let n = 0;
const shot = async (label) => { const f = join(out, `${String(n++).padStart(2, '0')}.png`); await page.screenshot({ path: f, timeout: 120000 }).catch((e) => console.log('shot fail', e.message.slice(0, 80))); console.log(`shot ${n - 1} ${label}`); };
const text = () => page.evaluate(() => document.body.innerText).catch(() => '');
const tap = async (name) => {
  const b = page.getByRole('button', { name }).first();
  if (!(await b.waitFor({ timeout: 15000 }).then(() => true, () => false))) return false;
  const box = await b.boundingBox(); if (!box) return false;
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2); return true;
};
const arrows = () => page.getByRole('button', { name: /^Arrow at row \d+, column \d+$/ }).evaluateAll((els) => els.map((e) => e.getAttribute('aria-label') || e.textContent));
const dump = async (l) => { const t = (await text()).replace(/\s+/g, ' ').slice(0, 400); console.log(`[${l}] ${t}`); };
try {
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => document.querySelector('canvas')?.getAttribute('role') === 'application', null, { timeout: 90000 });
  await page.waitForTimeout(5000);
  await shot('title'); await dump('title');
  console.log(await page.locator('body').ariaSnapshot().then((s) => s.slice(0, 1500)));
  console.log('journey', await tap('Journey')); await page.waitForTimeout(3000); await shot('journey'); await dump('journey');
  console.log('begin', await tap('Begin Journey')); await page.waitForTimeout(5000); await shot('stage'); await dump('stage');
  console.log(await page.locator('body').ariaSnapshot().then((s) => s.slice(0, 2500)));
  const t0 = Date.now();
  let moves = 0, stages = 0, mistake = false;
  while (Date.now() - t0 < 25 * 60000 && moves < 200) {
    const t = await text();
    if (/Plate cleared/.test(t)) {
      stages++; console.log('CLEARED', stages); await shot('cleared'); await dump('cleared');
      console.log((await page.locator('body').ariaSnapshot()).slice(0, 1500));
      if (stages >= 3) break;
      if (!(await tap(/^(Next|Continue|Next Stage|Next plate)/i))) { console.log('no next button'); break; }
      await page.waitForTimeout(4000); continue;
    }
    if (/Game over|Out of|Failed|Lost/i.test(t)) { console.log('LOSS-ish'); await shot('loss'); await dump('loss'); break; }
    // After 4 solved moves in stage 2, deliberately tap an arbitrary arrow (try a mistake)
    await tap(/^Hint\b/); await page.waitForTimeout(1500);
    const hm = (await text()).match(/Clear lane at row (\d+), column (\d+)/);
    const al = await arrows(); if (!al.length) { await dump('noarrows'); await page.waitForTimeout(5000); moves++; continue; }
    const target = hm && al.includes(`Arrow at row ${hm[1]}, column ${hm[2]}`) ? `Arrow at row ${hm[1]}, column ${hm[2]}` : al[0];
    if (stages === 1 && !mistake) { mistake = true; const a = await arrows(); const bad = a[a.length - 1]; console.log('deliberate tap', bad); await tap(bad); await page.waitForTimeout(2000); await shot('mistake'); await dump('mistake'); continue; }
    await tap(target); moves++;
    await page.waitForTimeout(1200);
    if (moves % 3 === 0) { await shot('move' + moves); await dump('move' + moves); }
  }
  await shot('final'); await dump('final');
} catch (e) { console.log('ERR', e.message.split('\n')[0]); await shot('err'); await dump('err'); }
await close(); server.close();
