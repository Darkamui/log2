// Review shots of the remaster view at fixed points of interest (no network beyond 127.0.0.1).
// usage: node prototype/shots.mjs [--url http://127.0.0.1:8765/prototype/] [--out DIR]   (default: <repo>/reviews/prototype-a)
// For each point: remaster with GBA pixels and no depth cards (v1 look, widescreen), remaster with
// the current A-track features, and the original view at the same simulation state.
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const arg = (name, dflt) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : dflt; };
const url = arg('--url', 'http://127.0.0.1:8765/prototype/');
// Default is anchored to the repo (not the cwd) so franchise shots always land in ignored reviews/.
const out = resolve(arg('--out', resolve(dirname(fileURLToPath(import.meta.url)), '../reviews/prototype-a')));
mkdirSync(out, { recursive: true });

// Player anchors (GBA world px): spawn, the BG2 cliff, the stump row, the east forest wall.
const POINTS = { spawn: [280, 284], cliff: [100, 212], stumps: [96, 300], forest: [430, 420] };

const browser = await chromium.launch({ channel: arg('--channel', 'msedge'), headless: true, args: ['--use-angle=d3d11', '--enable-gpu'] });
const page = await browser.newPage({ viewport: { width: 1500, height: 720 }, deviceScaleFactor: 1 });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
await page.goto(`${url}?dev=1&start=free`);
await page.waitForFunction(() => window.__game, null, { timeout: 30000 });
const G = (fn, ...a) => page.evaluate(fn, ...a);

for (const [name, [x, y]] of Object.entries(POINTS)) {
  for (const [tag, hd, cards, mode] of [['a-pixel-flat', false, false, 'remaster'], ['b-track-a', true, true, 'remaster'], ['c-original', true, true, 'original']]) {
    await G(([x, y, hd, cards, mode]) => {
      __game.pause(true); __game.reset();
      const g = __game.game; g.player.x = x; g.player.y = y;
      for (const w of g.enemies) { w.x = -999; w.y = -999; }   // keep the frame about the scenery
      __game.setHd(hd);
      __game.remaster.setRelief?.(cards);
      __game.remaster.smooth = null;
      __game.setMode(mode);
    }, [x, y, hd, cards, mode]);
    await page.waitForTimeout(250);
    await G(() => __game.step(2, {}));
    await page.screenshot({ path: `${out}/${name}-${tag}.png` });
  }
  console.log('shot', name);
}
console.log(errors.length ? `page errors: ${errors.join('; ')}` : 'no page errors');
await browser.close();
