// Screenshots of the dialogue and scene transitions (ignored output; local server only).
// usage: node prototype/story_shots.mjs [--url http://127.0.0.1:8765/prototype/] [--out DIR]   (default: <repo>/reviews/prototype-c)
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const arg = (name, dflt) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : dflt; };
const url = arg('--url', 'http://127.0.0.1:8765/prototype/');
const out = resolve(arg('--out', resolve(dirname(fileURLToPath(import.meta.url)), '../reviews/prototype-c')));
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: arg('--channel', 'msedge'), headless: true, args: ['--use-angle=d3d11', '--enable-gpu'] });
const page = await browser.newPage({ viewport: { width: 1500, height: 720 }, deviceScaleFactor: 1 });
const errors = [];
page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()); });
page.on('pageerror', e => errors.push(e.message));
await page.goto(`${url}?dev=1`);
await page.waitForFunction(() => window.__game, null, { timeout: 30000 });
await page.evaluate(() => __game.pause(true));
const step = (n, st = {}) => page.evaluate(([n, st]) => __game.step(n, st), [n, st]);
const reset = name => page.evaluate(n => __game.reset(n), name);
const shot = async (name, mode = 'split') => {
  await page.evaluate(m => __game.setMode(m), mode);
  await page.waitForTimeout(200);
  for (let i = 0; i < 12; i++) await page.evaluate(() => __game.redraw());   // let the remaster camera settle
  await page.screenshot({ path: `${out}/${name}.png` });
  console.log(name, JSON.stringify((await page.evaluate(() => __game.state())).map));
};
const place = (map, x, y, facing = 0) => page.evaluate(([m, x, y, f]) => {
  const w = __game.world; w.job = null; w.dialog = null; w.black = 0; w.enter(m, { x, y, facing: f });
}, [map, x, y, facing]);

await reset('arrival');
await step(26); await shot('01-arrival-fade');
await step(60); await step(90); await shot('02-arrival-monologue');
await reset('phone');
await step(60); await shot('03-house-banner');
await reset('phone'); await step(40); await place('z2a20', 180, 270, 0); await step(1);
await step(1, { a: true }); await step(40); await shot('04-phone-call');
await reset('goku'); await step(40); await shot('05-house-outside');
await step(40, { up: true }); await step(20, {}); await shot('06-warp-black');
await step(140); await shot('07-goku-returns');
for (const [name, map, x, y] of [['10-forest-west', 'z2a7', 300, 260], ['11-town', 'z2a1', 330, 900], ['12-mailbox', 'z2a1', 510, 620], ['13-save', 'z2a1', 552, 330], ['14-kitchen', 'z2a21', 110, 200], ['15-forest', 'z2a6', 280, 284]]) {
  await reset('free'); await place(map, x, y); await step(30); await shot(name);
}
console.log(errors.length ? `errors: ${errors.join('; ')}` : 'no page errors');
await browser.close();
