// Review shots of the modern view (ignored output; local server only).
// usage: node prototype/modern_shots.mjs [--url http://127.0.0.1:8765/prototype/] [--out DIR] [--tag NAME] [--only a,b] [--art A|B|C]
// --art swaps in the pictures of one art-test way from .build/prototype/art/ (tools/enhance_art.py); the rest stays MMPX
// (with C: way A first, because C only has still pictures).
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const arg = (name, dflt) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : dflt; };
const url = arg('--url', 'http://127.0.0.1:8765/prototype/');
const out = resolve(arg('--out', resolve(dirname(fileURLToPath(import.meta.url)), '../reviews/prototype-d')));
const tag = arg('--tag', 'modern'), only = arg('--only', ''), art = arg('--art', '');
mkdirSync(out, { recursive: true });

// Map, player anchor (GBA world px), facing.
const POINTS = {
  'village-house': ['z2a1', 600, 580, 0], 'village-round': ['z2a1', 260, 520, 0], 'village-south': ['z2a1', 330, 900, 0],
  'village-sign': ['z2a1', 440, 480, 0], 'village-barrier': ['z2a1', 552, 330, 1], 'forest': ['z2a6', 280, 284, 0],
  'forest-cliff': ['z2a6', 100, 212, 0], 'forest-west': ['z2a7', 300, 260, 0], 'square-house': ['z2a20', 120, 300, 0],
  'round-house': ['z2a21', 110, 200, 0],
};
const browser = await chromium.launch({ channel: arg('--channel', 'msedge'), headless: true, args: ['--use-angle=d3d11', '--enable-gpu'] });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
const errors = [];
page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()); });
page.on('pageerror', e => errors.push(e.message));
if (art) {
  const dir = resolve(dirname(fileURLToPath(import.meta.url)), '../.build/prototype/art', art);
  let n = 0;
  await page.route('**/assets/hd/**', route => {
    const rel = decodeURIComponent(new URL(route.request().url()).pathname).split('/assets/hd/')[1];
    const file = [dir, ...(art === 'C' ? [resolve(dir, '../A')] : [])].map(d => resolve(d, rel)).find(existsSync);
    if (rel.endsWith('.png') && file) { n++; return route.fulfill({ path: file }); }
    return route.continue();
  });
  process.on('exit', () => console.log(`way ${art}: ${n} pictures swapped in`));
}
await page.goto(`${url}?start=free`);
await page.waitForFunction(() => window.__game, null, { timeout: 60000 });
await page.evaluate(() => { __game.pause(true); __game.setMode('remaster'); });
await page.waitForTimeout(200);
for (const [name, [map, x, y, f]] of Object.entries(POINTS)) {
  if (only && !only.split(',').includes(name)) continue;
  await page.evaluate(([map, x, y, f]) => {
    __game.reset('free');
    const w = __game.world; w.job = null; w.dialog = null; w.banner = null; w.black = 0;
    w.enter(map, { x, y, facing: f });
    __game.step(1, {});
    w.banner = null;
    for (let i = 0; i < 60; i++) __game.redraw();
  }, [map, x, y, f]);
  await page.screenshot({ path: `${out}/${name}-${tag}.png` });
  console.log('shot', name);
}
console.log(errors.length ? `errors: ${[...new Set(errors)].join('; ')}` : 'no page errors');
await browser.close();
