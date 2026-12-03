// Headless verification of the local prototype (no network beyond 127.0.0.1).
// usage: node verify.mjs [--url http://127.0.0.1:8765/prototype/] [--out ../.build/prototype/verify]
// Drives the deterministic __game hooks, saves screenshots into the ignored .build tree,
// and fails on console errors or broken gameplay invariants.
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const arg = (name, dflt) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : dflt; };
const url = arg('--url', 'http://127.0.0.1:8765/prototype/');
const out = resolve(arg('--out', resolve(dirname(fileURLToPath(import.meta.url)), '../.build/prototype/verify')));
const channel = arg('--channel', 'msedge');
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ channel, headless: true, args: ['--use-angle=d3d11', '--enable-gpu'] });
const page = await browser.newPage({ viewport: { width: 1500, height: 720 }, deviceScaleFactor: 1 });
const errors = [];
page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.type()}: ${m.text()}`); });
page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
await page.goto(`${url}?dev=1&start=free`);
await page.waitForFunction(() => window.__game, null, { timeout: 30000 });
const G = (fn, ...a) => page.evaluate(fn, ...a);
await G(() => { __game.pause(true); __game.reset(); });

const checks = [];
const check = (name, ok, detail) => { checks.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`, detail ?? ''); };
const shot = async (name, mode) => {
  await G(m => __game.setMode(m), mode);
  await page.waitForTimeout(250);
  await G(() => __game.step(1, {}));
  await page.screenshot({ path: `${out}/${name}.png` });
};

let s = await G(() => __game.state());
check('A6 measured stats (HP 85, EP 20, wolf 65, snake 35)', s.player.hp === 85 && s.player.ep === 20 &&
  s.wolves.every(w => w.hp === 65) && s.snakes.length === 2 && s.snakes.every(w => w.hp === 35), { player: s.player, wolves: s.wolves, snakes: s.snakes });
check('spawn anchor', s.player.x === 280 && s.player.y === 284, s.player);
await shot('01-spawn-split', 'split');

s = await G(() => __game.step(46, { down: true }));
check('walk speed ~1.25 px/f', Math.abs(s.player.y - 284 - 57.5) < 3, s.player);
check('walk anim group 1', s.player.group === 1, s.player);

// Walk west toward the first wolf spawn (184,360) and let it engage.
s = await G(() => __game.step(60, { left: true }));
s = await G(() => __game.step(90, {}));
check('wolf leaves idle', s.wolves.some(w => w.state !== 'idle'), s.wolves);
await shot('02-wolf-engage-split', 'split');

let bitten = false, killed = false;
for (let i = 0; i < 240 && !killed; i++) {   // 13 punches of 5 vs 65 HP, 32-frame knockback
  s = await G(() => {
    const g = __game.game, p = g.player;
    const w = g.wolves.filter(w => w.state !== 'dead' && w.state !== 'dying')
      .sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y))[0];
    if (!w) return __game.step(10, {});
    const dx = w.x - p.x, dy = w.y - p.y;
    const st = {};
    if (Math.abs(dx) > Math.abs(dy)) st[dx > 0 ? 'right' : 'left'] = true; else st[dy > 0 ? 'down' : 'up'] = true;
    __game.step(2, st);
    if (Math.hypot(dx, dy) < 26) { __game.step(1, { a: true }); return __game.step(14, {}); }
    return __game.step(6, st);
  });
  if (s.player.hp < s.player.maxHp) bitten = true;
  if (s.defeated > 0) killed = true;
  if (i === 6) await shot('03-melee-remaster', 'remaster');
}
check('player took a bite', bitten, s.player);
check('wolf defeated by melee', killed, s);

// Ki blast: settle, face east and fire.
await G(() => __game.step(30, {}));
await G(() => __game.step(1, { right: true }));
const ep0 = (await G(() => __game.state())).player.ep;
await G(() => __game.step(1, { b: true }));
s = await G(() => __game.step(14, {}));
check('ki projectile spawned', s.projectiles > 0, s);
check('ki costs 2 EP', ep0 - s.player.ep === 2, { before: ep0, after: s.player.ep });
check('ki projectile uses ROM frames', s.kiFrames, s.kiFrames);
await shot('04-ki-remaster', 'remaster');
await shot('05-ki-original', 'original');

// Snake: idle Gohan placed beside the first snake spawn; it should chase and strike for 11-12 (observed).
const snake = await G(() => {
  __game.reset();
  const g = __game.game, p = g.player, sn = g.snakes[0];
  for (const w of g.wolves) { w.x = -999; w.y = -999; }
  p.x = sn.x + 40; p.y = sn.y;
  const hp0 = p.hp, seen = new Set();
  for (let i = 0; i < 600 && p.hp === hp0; i++) { __game.step(1, {}); seen.add(sn.state); }
  return { drop: hp0 - p.hp, states: [...seen], snake: { x: Math.round(sn.x), y: Math.round(sn.y) }, player: __game.state().player };
});
check('snake chases and strikes for 11-12', snake.states.includes('approach') && [11, 12].includes(snake.drop), snake);
await shot('06-snake-original', 'original');

// Original renderer vs mGBA background captures (tools/compare_z2a6_layers.py outputs).
for (const [name, cam] of [['sweep', [168, 204]], ['z2a6-wolves-visible', [121, 324]]]) {
  const ref = `/.build/log2re/compare_z2a6/${name}/emulator_bg.png`;
  const bad = await G(([u, c]) => __game.diffBackground(u, c[0], c[1]), [ref, cam]);
  check(`original BG matches mGBA (${name})`, Math.min(...bad) === 0, `mismatches per anim phase: ${bad}`);
}

check('no console errors', errors.length === 0, errors);
writeFileSync(`${out}/verify.json`, JSON.stringify({ url, checks, errors, final: s }, null, 1));
await browser.close();
process.exit(checks.every(c => c.ok) ? 0 : 1);
