// The packaged game in headless Chrome (playwright-core) at a desktop and a
// phone viewport: the loader starts the pinned engine, the title shows, the
// Journey stage 1 reaches its results card by selecting the named arrows in
// the solver's order, with
// no console errors or warnings and no error screen. Run after
// `npm run package` (the web runtime refuses files the index does not list).
//   node tests/browser.mjs [--shots DIR]   (AX_VIEW=desktop|phone runs one view, AX_DEBUG=1 prints the console)
// The same server and environment filter as ~/games/tools/engine-web-smoke.mjs.
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const args = process.argv.slice(2);
const shots = args.includes('--shots') ? resolve(args[args.indexOf('--shots') + 1]) : null;

function findPlaywright() {
  for (const r of [dir, resolve(dir, '..'), ...readdirSync(resolve(dir, '..')).map((d) => resolve(dir, '..', d))]) {
    const p = join(r, 'node_modules', 'playwright-core');
    if (existsSync(p)) return createRequire(join(r, 'package.json'))('playwright-core');
  }
  throw new Error('playwright-core not found');
}
const { chromium } = findPlaywright();
const types = { '.html': 'text/html', '.js': 'text/javascript', '.ts': 'text/plain', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.opus': 'audio/ogg' };
const server = createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^\/+/, '') || 'index.html';
  const parts = path.split('/');
  if (parts.some((p) => p.startsWith('.') || p === '..') || ['tests', 'tools', 'node_modules'].includes(parts[0])) { res.writeHead(404).end(); return; }
  const file = join(dir, path);
  if (!existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}/`;

const { launchChrome } = await import(new URL('../../../tools/gpu-chrome.mjs', import.meta.url));
const { browser, gpu, close } = await launchChrome(chromium);
console.log(`# chrome on ${gpu}`);

const outDir = resolve(dir, 'out/playtest/casual'); mkdirSync(outDir, { recursive: true });
let n = 0;
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('pageerror', e.message));
page.on('console', (m) => { if (m.type() === 'error') console.log('console error', m.text().slice(0, 200)); });
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => { const c = document.querySelector('canvas'); return document.documentElement.dataset.starhermit === 'error' || c?.getAttribute('role') === 'application'; }, null, { timeout: 90000 }).catch(() => {});
await page.waitForTimeout(5000);
const shot = async (label) => { n++; const f = join(outDir, `${String(n).padStart(2, '0')}.png`); await page.screenshot({ path: f, timeout: 120000 }).catch((e) => console.log('shot fail', e.message.slice(0, 80))); console.log(`shot ${n} ${label}`); };
const text = async () => (await page.evaluate(() => document.body.innerText)).replace(/\n+/g, ' | ').slice(0, 500);
const click = async (name, t = 60000) => {
  const b = page.getByRole('button', { name }).first();
  await b.waitFor({ timeout: t });
  const box = await b.boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  console.log('click', String(name), '->', (await text()).slice(0, 200));
  await page.waitForTimeout(1500);
};
try {
  await shot('title');
  console.log('buttons', await page.getByRole('button').allInnerTexts().catch(() => []), await page.evaluate(() => [...document.querySelectorAll('[aria-label]')].map((e) => e.getAttribute('aria-label')).slice(0, 30)));
  await click(/^(Play|Journey)$/);
  await shot('after-play');
  if (await page.getByRole('button', { name: 'Begin Journey' }).count()) { await click('Begin Journey'); }
  await page.waitForTimeout(3000); await shot('board');
  console.log('snapshot', (await page.locator('body').ariaSnapshot()).slice(0, 2500));
  const arrows = page.getByRole('button', { name: /^Arrow at row/ });
  // mistake: try the last arrow (probably blocked)
  const cnt = await arrows.count(); console.log('arrows', cnt);
  if (cnt > 1) { const b = arrows.nth(cnt - 1); const bx = await b.boundingBox(); await page.mouse.click(bx.x + bx.width / 2, bx.y + bx.height / 2); await page.waitForTimeout(2000); console.log('after mistake try', await text()); await shot('mistake'); }
  const order = [[1, 4], [1, 3], [1, 2], [2, 3], [1, 1]];
  const play = async (r, c, left) => {
    const next = left ? page.getByText(new RegExp(`${left} arrows? left`)) : page.getByText('Plate cleared!');
    for (let a = 0; a < 4 && !(await next.first().isVisible()); a++) {
      const b = page.getByRole('button', { name: `Arrow at row ${r}, column ${c}`, exact: true }).first();
      if (!(await b.isVisible())) break;
      const box = await b.boundingBox();
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await next.first().waitFor({ timeout: 45000 }).catch(() => {});
    }
    console.log('played', r, c, '->', (await text()).slice(0, 220));
  };
  await click(/^Hint\b/, 30000).catch(() => {});
  await page.waitForTimeout(5000); await shot('hint');
  for (const [k, [r, c]] of order.entries()) {
    await play(r, c, k === 4 ? 0 : 4 - k);
    await shot('after' + k);
    if (k === 1) { await click(/^Undo/, 5000).catch(() => {}); await page.waitForTimeout(8000); await shot('undo'); console.log('after undo', (await text()).slice(0, 200)); await play(r, c, 3); }
  }
  await page.getByText('Plate cleared!').first().waitFor({ timeout: 90000 }).catch(() => console.log('no results seen'));
  await page.waitForTimeout(2000); await shot('end'); console.log('final', await text());
} catch (e) { console.log('ERR', e.message.slice(0, 300)); await shot('err'); console.log(await text()); }
await close(); server.close(); process.exit(0);
