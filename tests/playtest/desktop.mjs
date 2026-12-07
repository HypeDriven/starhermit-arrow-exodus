// Desktop playtest through the real UI. Output: out/playtest/desktop/NN.png + log.
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const dir = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const outDir = join(dir, 'out/playtest/desktop'); mkdirSync(outDir, { recursive: true });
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
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE-ERR', m.text().slice(0, 200)); });
let n = 0;
const shot = async (tag) => { n++; const f = `${String(n).padStart(2, '0')}.png`; await page.screenshot({ path: join(outDir, f), timeout: 120000 }).catch((e) => console.log('shot fail', e.message.slice(0, 80))); console.log(`[${f}] ${tag}`); };
const btns = async () => [...(await page.locator('body').ariaSnapshot().catch(() => '')).matchAll(/button "([^"]*)"/g)].map((m) => m[1]).filter((x) => !/^Arrow at/.test(x));
const text = () => page.evaluate(() => document.body.innerText).catch(() => '');
const click = async (name, timeout = 60000) => {
  const b = page.getByRole('button', { name, exact: typeof name === 'string' }).first();
  await b.waitFor({ timeout });
  const box = await b.boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(800);
};
const has = async (re) => re.test(await text());
async function hintMove() {
  await page.keyboard.press('h');
  await page.waitForTimeout(600);
  const m = (await text()).match(/lane at row (\d+), column (\d+)/i);
  return m ? [m[1], m[2]] : null;
}
async function solve(label, maxMoves = 80, shotEvery = 4) {
  for (let i = 0; i < maxMoves; i++) {
    const t = await text();
    if (/Plate cleared|Plate locked|locked up|No moves/i.test(t)) { console.log(label, 'ended:', t.replace(/\s+/g, ' ').slice(-300)); return true; }
    const mv = await hintMove();
    if (!mv) { await page.waitForTimeout(1500); continue; }
    await click(`Arrow at row ${mv[0]}, column ${mv[1]}`, 20000).catch((e) => console.log('click fail', e.message.slice(0, 80)));
    await page.waitForTimeout(700);
    if (i % shotEvery === 0) await shot(`${label} move ${i} HUD: ${(await text()).match(/Score \d+[^\n]*/)?.[0]}`);
  }
  return false;
}
try {
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => { const c = document.querySelector('canvas'); return c?.getAttribute('role') === 'application'; }, null, { timeout: 90000 });
  await page.waitForTimeout(6000);
  await shot('title');
  console.log((await text()).slice(0, 400));
  // Journey: stage 1 with a deliberate mistake first
  await click('Journey'); await shot('journey screen');
  await click('Begin Journey'); await page.waitForTimeout(2500); await shot('journey stage 1');
  console.log('ARIA', (await page.locator('body').ariaSnapshot()).slice(0, 1500));
  // deliberate blocked tap: click arrow (1,1)? try each arrow until "blocked" caption
  await click('Arrow at row 1, column 1', 5000).catch(() => {}); await page.waitForTimeout(500); await shot('tapped (1,1) maybe blocked');
  console.log('HUD', (await text()).replace(/\s+/g, ' ').slice(0, 300));
  await solve('journey1', 30, 3); await shot('journey1 result'); console.log('RESULT BTNS', await btns());
  await click('Next stage', 90000).catch(() => console.log('no next stage btn'));
  await page.waitForFunction(() => /Journey 2/.test(document.body.innerText), null, { timeout: 90000 }).catch(() => console.log('no journey 2 text'));
  await page.waitForTimeout(2500); await shot('stage 2'); console.log('J2', (await text()).replace(/\s+/g, ' ').slice(0, 200));
  await solve('journey2', 40, 4); await shot('journey2 result'); console.log('J2 BTNS', await btns());
  await click('Title', 60000).catch(() => console.log('no Title'));
  await page.waitForTimeout(2500); await shot('title again'); console.log('TITLE BTNS', await btns());
  await click('Modes', 30000).catch(() => console.log('no Modes'));
  await page.waitForTimeout(1500); await shot('modes'); console.log('MODES BTNS', await btns());
  await click('Score Chase', 30000).catch(() => console.log('no score chase'));
  await page.waitForTimeout(1500); await shot('score chase screen'); console.log('SC BTNS', await btns());
  await click('Begin Score Chase', 30000).catch(() => console.log('no begin sc')); await page.waitForTimeout(3000); await shot('score chase start');
  console.log('SC HUD', (await text()).replace(/\s+/g, ' ').slice(0, 250));
  await solve('chase', 40, 4); await shot('chase after plate 1'); console.log('CHASE', (await text()).replace(/\s+/g, ' ').slice(0, 400), await btns());
  const arrows = page.getByRole('button', { name: /^Arrow at row/ });
  for (let i = 0; i < 12; i++) {
    const c = await arrows.count(); if (!c) break;
    const b = arrows.nth(Math.floor(Math.random() * c)); const box = await b.boundingBox().catch(() => null);
    if (box) await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(700);
    if (i % 3 === 0) await shot(`chase random tap ${i}: ${(await text()).match(/Score \d+[^\n]*/)?.[0]}`);
    if (/Plate locked|Game over|locked/i.test(await text())) { await shot('LOCKED'); break; }
  }
  await shot('final'); console.log('FINAL', (await text()).replace(/\s+/g, ' ').slice(0, 500));
} catch (e) { console.log('ERROR', e.message.split('\n')[0]); await shot('error'); console.log((await text()).slice(0, 800)); }
await close(); server.close(); process.exit(0);
