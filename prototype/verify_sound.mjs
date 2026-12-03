// Checks of music and sounds in the running prototype (local server only; results go to the ignored review folder).
// usage: node prototype/verify_sound.mjs [--url http://127.0.0.1:8765/prototype/] [--out reviews/prototype-e]
// The expected numbers were observed in the running game or stand in its scripts: docs/SOUND.md.
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const arg = (name, dflt) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : dflt; };
const url = arg('--url', 'http://127.0.0.1:8765/prototype/');
const out = resolve(arg('--out', resolve(dirname(fileURLToPath(import.meta.url)), '../reviews/prototype-e')));
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ channel: arg('--channel', 'msedge'), headless: true, args: ['--use-angle=d3d11', '--enable-gpu'] });
const errors = [], checks = [];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const check = (name, ok, detail) => { checks.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`, detail ?? ''); };
async function open(query, prepare) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
  await prepare?.(page);
  await page.goto(url + query);
  await page.waitForFunction(() => window.__game, null, { timeout: 60000 });
  return page;
}

// ---- starting --------------------------------------------------------------------------------------
const page = await open('');
await page.waitForTimeout(500);
check('silent before the first press', await page.evaluate(() => !__game.sound.ctx));
await page.keyboard.press('Shift');
const started = await page.waitForFunction(() => __game.sound.playing, null, { timeout: 20000 }).then(() => true, () => false);
check('music plays after the first press', started, await page.evaluate(() => ({ song: __game.sound.playing?.id, state: __game.sound.ctx.state })));
const loud = await page.evaluate(async () => {
  const s = __game.sound, a = s.ctx.createAnalyser(), d = new Float32Array(2048);
  s.out.connect(a);
  let top = 0;
  for (let i = 0; i < 40; i++) { await new Promise(r => setTimeout(r, 100)); a.getFloatTimeDomainData(d); for (const v of d) top = Math.max(top, Math.abs(v)); }
  return top;
});
check('something can be heard, without clipping', loud > 0.02 && loud < 1, { peak: loud });
check('all sounds are loaded', await page.waitForFunction(() => Object.keys(__game.sound.index.sfx).every(n => __game.sound.effects.get(+n)?.buffer), null, { timeout: 20000 }).then(() => true, () => false));

// ---- files -----------------------------------------------------------------------------------------
const files = await page.evaluate(async () => {
  const s = __game.sound, res = [];
  for (const [id, info] of Object.entries(s.index.songs)) {
    const b = await s.buffer(info.file), r = b.sampleRate, d = [0, 1].map(c => b.getChannelData(c));
    const i = Math.round(info.loop_start * r), e = Math.round(info.loop_end * r);
    const jump = Math.max(...d.map(x => Math.abs(x[i] - x[e - 1])));
    let step = 0, peak = 0;                                   // the largest normal step of the song, for comparison
    for (const x of d) for (let k = 1; k < x.length; k++) { step = Math.max(step, Math.abs(x[k] - x[k - 1])); peak = Math.max(peak, Math.abs(x[k])); }
    res.push({ id: +id, seconds: +b.duration.toFixed(1), jump: +jump.toFixed(4), step: +step.toFixed(4), peak: +peak.toFixed(3), fits: e <= b.length + 1 && i < e });
  }
  return res;
});
check('songs: loop points inside the file, no jump at the loop, no clipping', files.length === 5 && files.every(f => f.fits && f.jump < f.step && f.peak <= 1), files);

// ---- which music -----------------------------------------------------------------------------------
const music = await page.evaluate(async () => {
  const { World } = await import('./src/world.js'), A = __game.assets;
  const at = (map, ...flags) => { const w = new World(A, 'free', { modern: true }); w.state.flags = new Set(flags); w.enter(map, { x: 100, y: 100, facing: 0 }); return w.music; };
  return { z2a6: at('z2a6'), z2a7: at('z2a7'), z2a20: at('z2a20'), z2a21: at('z2a21'), village: at('z2a1'), village68: at('z2a1', 68), village6869: at('z2a1', 68, 69), village196: at('z2a1', 68, 196) };
});
check('music per map', same(music, { z2a6: 30, z2a7: 30, z2a20: 10, z2a21: 10, village: 30, village68: 25, village6869: 30, village196: 18 }), music);

const door = await page.evaluate(async () => {
  const { World } = await import('./src/world.js'), { MAPS } = await import('./src/assets.js'), A = __game.assets, res = [];
  for (const [map, m] of Object.entries(A.maps)) {
    for (const def of [...m.scene.triggers, ...(m.scene.variant_maps[0]?.doors ?? [])]) {
      const to = [A.mapName(def.zone, def.area)].find(m => MAPS.includes(m));
      if ((def.type !== 'door' && def.type !== 'edge') || !to) continue;
      const w = new World(A, 'free', { modern: true });
      w.enter(map, { x: def.rect[0], y: def.rect[1], facing: def.facing });
      const before = w.music;
      w.job = w.warp(def, to);
      let bright = 0, n = 0;
      while (w.job && n++ < 300) { const m0 = w.music; w.step({}); if (w.music !== m0 && w.black < 1) bright++; }
      res.push({ map, to, before, after: w.music, bright });
    }
  }
  return res;
});
check('doors and edges: the right music, changed in the dark', door.length > 0 && door.every(d => d.after === (/z2a2/.test(d.to) ? 10 : 30) && !d.bright), door);

// ---- scenes ----------------------------------------------------------------------------------------
const scenes = await page.evaluate(async () => {
  const { World, STARTS } = await import('./src/world.js'), A = __game.assets, res = [], bad = [];
  function play(map, i, skipAt) {
    const w = new World(A, 'free', { modern: true, options: { speed: 'normal' } }), def = A.maps[map].scene.triggers[i], r = def.rect;
    w.job = null; w.black = 0;
    w.enter(map, { x: (r[0] + r[2]) >> 1, y: (r[1] + r[3]) >> 1, facing: 1 });
    for (const t of w.triggers) t.inside = true;
    const asked = [], heard = [], call = w.call;
    w.call = function (n, a) { if (n === 46 || n === 49) asked.push([n, a[0]]); return call.call(this, n, a); };
    w.job = w.fire({ def });
    if (w.notices.length) return null;
    let n = 0, down = false, pages = 0, seen = 0, late = 0;
    while ((w.job || w.skipping) && n++ < 40000) {
      if (n === skipAt) w.skip();
      const d = w.dialog;
      down = !down && !!d?.complete;
      if (down && !skipAt) pages++;
      w.step({ a: down, aPressed: down });
      if (skipAt && n > skipAt + 14) late += w.sounds.length;
      heard.push(...w.sounds.splice(0));
      seen++;
    }
    return { asked, heard, pages, music: w.music, late };
  }
  for (const [map, m] of Object.entries(A.maps)) m.scene.triggers.forEach((def, i) => {
    if (def.type !== 'script' && def.type !== 'dialog') return;
    const full = play(map, i);
    if (!full) return;
    const script = full.asked.filter(a => a[0] === 46).map(a => a[1]), songs = full.asked.filter(a => a[0] === 49);
    const rest = full.heard.filter(id => id !== 6);
    const ok = JSON.stringify(rest) === JSON.stringify(script) && full.heard.length - rest.length === full.pages && (!songs.length || full.music === songs.at(-1)[1]);
    const cut = play(map, i, 2);
    const skipOk = cut.music === full.music && cut.late === 0 && JSON.stringify(cut.asked) === JSON.stringify(full.asked);
    if (!ok || !skipOk) bad.push({ map, i, full, cut });
    if (full.asked.length) res.push({ map, i, sounds: script, songs: songs.map(s => s[1]), pages: full.pages });
  });
  return { res, bad };
});
check('scenes: every sound and song the scripts ask for, and one sound per text press; a skipped scene is silent but ends with the same song', scenes.res.length > 0 && scenes.bad.length === 0, scenes);

// ---- fights and menu -------------------------------------------------------------------------------
await page.evaluate(() => { __game.reset('free'); __game.pause(true); });
const fight = await page.evaluate(() => {
  const heard = f => { __game.soundLog.length = 0; f(); return __game.soundLog.map(s => s.id); };
  const quiet = () => { const g = __game.game; for (const e of g.enemies) { e.x = -900; e.y = -900; e.state = 'idle'; e.timer = 9999; } g.player.state = 'idle'; };
  const one = (hp, f) => { quiet(); const g = __game.game, p = g.player, e = g.wolves[0]; Object.assign(p, { facing: 0 }); Object.assign(e, { x: p.x, y: p.y + 14, hp, state: 'idle', timer: 999 }); return heard(f); };
  const press = key => () => { __game.step(1, { [key]: true, [`${key}Pressed`]: true }); for (let i = 0; i < 40; i++) __game.step(1, {}); };
  const r = {};
  quiet(); r.miss = heard(press('a'));
  r.hit = one(99, press('a'));
  r.kill = one(1, press('a'));
  quiet(); r.ki = heard(press('b'));
  quiet(); __game.game.player.ep = 0; r.empty = heard(press('b'));
  r.walk = (quiet(), heard(() => { for (let i = 0; i < 60; i++) __game.step(1, { left: true }); }));
  quiet();
  const g = __game.game, e = g.wolves[0];
  Object.assign(e, { x: g.player.x, y: g.player.y + 14, state: 'bite', timer: 0, bit: false });
  r.bite = heard(() => { for (let i = 0; i < 12; i++) __game.step(1, {}); });
  return r;
});
const only = (list, ...groups) => list.length === groups.length && groups.every((g, i) => g.includes(list[i]));
const swing = [37, 38], impact = [34, 35, 36];
check('punch that misses', only(fight.miss, swing), fight.miss);
check('punch that hits', only(fight.hit, swing, impact), fight.hit);
check('punch that defeats', only(fight.kill, swing, impact, [32]), fight.kill);
check('ki shot', only(fight.ki, [13, 14]), fight.ki);
check('no ki left', only(fight.empty, [19]), fight.empty);
check('walking is silent', fight.walk.length === 0, fight.walk);
check('bite', only(fight.bite, swing, impact), fight.bite);

await page.evaluate(() => { __game.pause(false); __game.reset('free'); __game.soundLog.length = 0; });
const press = async key => { await page.keyboard.press(key, { delay: 150 }); await page.waitForTimeout(300); };
await press('Escape');
await press('ArrowDown');
const ducked = await page.evaluate(() => __game.sound.ducked);
const items = await page.evaluate(() => __game.menu.items.map(i => `${i.label}:${i.value ?? ''}`));
await press('ArrowDown');
await press('ArrowLeft');
const lower = await page.evaluate(() => __game.options.music);
await press('ArrowRight');
await press('Escape');
const menu = await page.evaluate(() => ({ heard: __game.soundLog.map(s => s.id), open: __game.menu.open, music: __game.options.music }));
check('pause menu: sounds, quieter music, volume items', same(menu.heard, [48, 6, 6, 49]) && ducked && !menu.open && lower === 60 && menu.music === 70, { ...menu, lower, items });
check('no page errors', errors.length === 0, errors);
await page.close();

// ---- without the sound files -----------------------------------------------------------------------
errors.length = 0;
const bare = await open('?start=free', p => p.route('**/assets/sound/**', r => r.fulfill({ status: 404 })));
await bare.keyboard.press('z');
await bare.waitForTimeout(800);
const lives = await bare.evaluate(() => __game.state().frame);
check('without the files the game runs silently', lives > 10 && !errors.some(e => e.startsWith('pageerror')), { frame: lives });

writeFileSync(`${out}/verify_sound.json`, JSON.stringify({ date: new Date().toISOString(), checks }, null, 1));
await browser.close();
console.log(`${checks.filter(c => c.ok).length}/${checks.length} passed`);
process.exit(checks.every(c => c.ok) ? 0 : 1);
