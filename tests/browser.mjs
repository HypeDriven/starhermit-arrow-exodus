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

const dir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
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

const { launchChrome } = await import(new URL('../../tools/gpu-chrome.mjs', import.meta.url));
const { browser, gpu, close } = await launchChrome(chromium);
console.log(`# chrome on ${gpu}`);
let failed = false;
const views = [
  { name: 'desktop', viewport: { width: 1366, height: 768 } },
  { name: 'phone', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 },
];
try {
  for (const v of views.filter((x) => !process.env.AX_VIEW || x.name === process.env.AX_VIEW)) {
    const ctx = await browser.newContext({ viewport: v.viewport, isMobile: v.isMobile, hasTouch: v.hasTouch, deviceScaleFactor: v.deviceScaleFactor });
    const page = await ctx.newPage();
    const problems = [];
    let engineReady = false;
    // Headless Chrome's software GPU, and its missing audio device: the web
    // runtime reports clip loads and plays made while Chrome swaps its audio
    // output as "Audio output unavailable or replaced" (see the port report).
    const environment = /^No available adapters\.$|GL Driver Message|Audio output unavailable or replaced/;
    page.on('console', (m) => {
      if (process.env.AX_DEBUG) console.log('  console', m.type(), m.text().slice(0, 300));
      // StarHermit releases its temporary 1×1 WebGL adapter probe at startup.
      if (!engineReady && m.text() === 'WebGL: CONTEXT_LOST_WEBGL: loseContext: context lost') return;
      if ((m.type() === 'error' || m.type() === 'warning') && !environment.test(m.text())) problems.push(`${m.type()}: ${m.text()}`);
    });
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('requestfailed', (r) => problems.push(`requestfailed: ${r.url()} ${r.failure()?.errorText}`));
    await page.goto(url, { waitUntil: 'load' });
    const started = await page.waitForFunction(() => {
      const s = document.getElementById('starhermit-status');
      const canvas = document.querySelector('canvas');
      const overlay = document.querySelector('.starhermit-overlay');
      return document.documentElement.dataset.starhermit === 'error' || (s && s.hidden && canvas?.getAttribute('role') === 'application' && overlay?.hidden);
    }, null, { timeout: 60000 }).then(() => true, () => false);
    engineReady = started;
    await page.waitForTimeout(5000);
    const shot = async (name) => { if (shots) { mkdirSync(shots, { recursive: true }); await page.screenshot({ path: join(shots, `${v.name}-${name}.png`), timeout: 120000 }); } };
    await shot('title');
    async function choose(name, next) {
      const button = page.getByRole('button', { name, exact: true }).first();
      // Trusted controls can ignore a press while their screen is still opening.
      for (let attempt = 0; attempt < 3 && !(await next.isVisible()); attempt++) {
        const available = await button.waitFor({ timeout: 12000 }).then(() => true, async () => {
          if (await next.isVisible()) return false;
          // The tapped control may already be gone (arrow flew off); a slow software renderer can show the next state late.
          if (attempt > 0 && await next.waitFor({ timeout: Number(process.env.AX_LATE || 90000) }).then(() => true, () => false)) return false;
          throw new Error(`The ${name} button is not visible`);
        });
        if (!available) return;
        // The engine's accessibility mirror names each control while the
        // canvas receives pointer events at the mirror's coordinates.
        const box = await button.boundingBox();
        if (!box) throw new Error(`The ${name} button has no visible bounds`);
        const x = box.x + box.width / 2, y = box.y + box.height / 2;
        if (v.hasTouch) await page.touchscreen.tap(x, y);
        else await page.mouse.click(x, y);
        await next.waitFor({ timeout: 6000 }).catch(() => {});
      }
      await next.waitFor({ timeout: 10000 });
    }
    let cleared = false;
    try {
      const begin = page.getByRole('button', { name: 'Begin Journey', exact: true }).first();
      await choose('Journey', begin);
      await choose('Begin Journey', page.getByText('Journey 1 — First Flight', { exact: true }).first());
      await choose(/^Hint\b/, page.getByText('Clear lane at row 1, column 4.', { exact: true }).first());
      await shot('game');
      const moves = [[1, 4], [1, 3], [1, 2], [2, 3], [1, 1]];
      for (const [i, [row, col]] of moves.entries()) {
        const next = i === moves.length - 1 ? page.getByText('Plate cleared!', { exact: true })
          : page.getByText(new RegExp(`(?:^| · )${4 - i} arrows? left(?: · |$)`));
        await choose(`Arrow at row ${row}, column ${col}`, next.first());
        await page.waitForTimeout(650);
      }
      cleared = true;
    } catch (error) {
      problems.push(`journey: ${String(error.message).split('\n')[0]}`);
      const hud = await page.getByText(/Score \d+ · \d+ arrows? left/).first().textContent({ timeout: 1000 }).catch(() => null);
      if (hud) console.log(`  Last HUD: ${hud}`);
      if (process.env.AX_DEBUG) console.log((await page.locator('body').ariaSnapshot()).slice(-4000));
    }
    await shot('results');
    const state = await page.evaluate(() => document.documentElement.dataset.starhermit ?? '');
    const errorText = state === 'error' ? await page.evaluate(() => document.querySelector('[role=alert]')?.textContent ?? '') : '';
    const ok = started && cleared && state !== 'error' && problems.length === 0;
    if (!cleared) {
      console.log(`  (${v.name}: the results card was not seen in the page's text; see the screenshots)`);
      if (process.env.AX_DEBUG) console.log(await page.evaluate(() => document.body.innerText.slice(-4000)));
    }
    failed ||= !ok;
    console.log(`${ok ? 'ok' : 'not ok'} - ${v.name}: started=${started} state=${state || '-'}${errorText ? ` error="${errorText.trim()}"` : ''}`);
    for (const p of problems) console.log(`  ${p}`);
    await ctx.close();
  }
} finally {
  await close();
  server.close();
}
process.exit(failed ? 1 : 0);
