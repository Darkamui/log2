// Headless checks of dialogue, story flags, warps and the five maps (local server only, output ignored by Git).
// usage: node verify_story.mjs [--url http://127.0.0.1:8765/prototype/] [--out ../.build/prototype/verify]
// Expected text comes from the staged scene.json files, never from this file. Emulator references:
// tools/compare_scene_bg.py (backgrounds) and tools/capture_dialogs.py (dialogue boxes).
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const arg = (name, dflt) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : dflt; };
const url = arg('--url', 'http://127.0.0.1:8765/prototype/');
const out = resolve(arg('--out', resolve(here, '../.build/prototype/verify')));
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ channel: arg('--channel', 'msedge'), headless: true, args: ['--use-angle=d3d11', '--enable-gpu'] });
const page = await browser.newPage({ viewport: { width: 1500, height: 720 }, deviceScaleFactor: 1 });
const errors = [];
page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.type()}: ${m.text()}`); });
page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
await page.goto(`${url}?dev=1`);
await page.waitForFunction(() => window.__game, null, { timeout: 30000 });
const G = (fn, a) => page.evaluate(fn, a);
const checks = [];
const check = (name, ok, detail) => { checks.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`, JSON.stringify(detail ?? '')); };

// Helpers that run inside the page.
await G(() => {
  __game.pause(true); __game.setMode('original');
  const T = window.T = {};
  T.start = name => __game.reset(name);
  T.settle = (max = 400) => { let n = 0; while (__game.world.job && !__game.world.dialog && n++ < max) __game.step(1, {}); return n; };
  T.place = (map, x, y, facing = 0) => { const w = __game.world; w.job = null; w.dialog = null; w.black = 0; w.enter(map, { x, y, facing }); };
  // What the ROM data says will be shown: follows `next` from slot 0, skipping the empty script-only slots.
  T.expected = (map, pick) => {
    const t = __game.assets.maps[map].scene.triggers.find(pick), list = [];
    for (let id = 0, n = 0; id !== null && id !== undefined && n++ < 100;) {
      const s = t.dialog.slots[id];
      if (!s || s.end) break;
      if (s.mode) list.push({ text: s.text, who: s.character, y: s.format?.box_y ?? null });
      id = s.next;
    }
    return list;
  };
  // Plays until nothing is running: presses A whenever a page is complete. Returns the boxes seen.
  T.play = (max = 20000) => {
    const w = __game.world, seen = [];
    let box = null, frames = 0, gap = 0;
    while (w.job && frames++ < max) {
      const d = w.dialog;
      if (d && d !== box) { box = d; seen.push({ pages: [], who: d.speaker, y: d.y, portrait: d.portrait, gap }); gap = 0; }
      if (!d) gap++;
      const press = d && d.phase === 'text' && d.complete;
      if (press) {
        const g = d.glyphs(), b = seen[seen.length - 1];
        b.pages.push(g.map(c => c.ch).join(''));
        b.over = b.over || g.some(c => c.x < 8 || c.x > 152 || c.y < 3 || c.y > 3 + 14 * 3);
      }
      __game.step(1, press ? { a: true } : {});
      if (press) __game.step(1, {});
    }
    return { seen, frames, ended: !w.job };
  };
  T.squash = s => s.replace(/[ \x0b]/g, '');
  T.same = (want, seen) => want.length === seen.length
    && want.every((e, i) => T.squash(e.text) === seen[i].pages.join('') && e.who === seen[i].who && (e.y === null || e.y === seen[i].y));
  T.load = async u => {
    const i = new Image(); i.src = u; await i.decode();
    const c = document.createElement('canvas'); c.width = 240; c.height = 160;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(i, 0, 0);
    return g.getImageData(0, 0, 240, 160).data;
  };
  T.screen = () => document.getElementById('original').getContext('2d').getImageData(0, 0, 240, 160).data;
  T.diff = (a, b, [x1, y1, x2, y2]) => {
    let n = 0;
    for (let y = y1; y < y2; y++) for (let x = x1; x < x2; x++) {
      const i = (y * 240 + x) * 4;
      if ([0, 1, 2].some(c => Math.abs(a[i + c] - b[i + c]) > 8)) n++;
    }
    return n;
  };
});

// 1. Backgrounds of every map, pixel by pixel.
for (const c of await (await fetch(new URL('/.build/log2re/compare_scene/summary.json', url))).json()) {
  const bad = await G(([u, cam, m]) => __game.diffBackground(u, cam[0], cam[1], m), [`/.build/log2re/compare_scene/${c.state}/emulator_bg.png`, c.camera, c.map]);
  check(`background equals the emulator: ${c.state}`, Math.min(...bad) === 0, { phases: bad });
}

// 2. Dialogue boxes, pixel by pixel and frame by frame.
for (const c of await (await fetch(new URL('/.build/log2re/dialogs/index.json', url))).json()) {
  const r = await G(async c => {
    const dir = '/.build/log2re/dialogs/', end = await T.load(dir + c.end);
    const refs = await Promise.all(c.frames.map(f => T.load(dir + f)));
    const show = slot => {
      T.start('free'); T.place(c.map, 120, 120);
      const w = __game.world;
      w.job = w.say(slot, { x: -1, y: -1 }, slot.text);
    };
    const D = () => __game.world.dialog;
    const complete = () => D() && D().phase === 'text' && D().complete;
    let best = { bad: 1e9 };
    for (const [ti, t] of __game.assets.maps[c.map].scene.triggers.entries()) {
      for (const [id, s] of Object.entries(t.dialog?.slots ?? {})) {
        if (!s.mode || s.mode >= 3) continue;
        show(s);
        for (let n = 0; n < 400 && !complete(); n++) __game.step(1, {});
        __game.step(10, {});
        const rect = [8, D().y - 32, 232, D().y + 32];
        const bad = T.diff(T.screen(), end, rect);
        if (bad < best.bad) best = { bad, trigger: ti, slot: id, y: D().y, rect };
      }
    }
    // Same box again: find the frame that equals the first captured one, then require the rest to follow.
    const slot = __game.assets.maps[c.map].scene.triggers[best.trigger].dialog.slots[best.slot];
    const mine = [];
    show(slot);
    for (let n = 0; n < 500 && !(complete() && D().tick > D().total + 15); n++) { __game.step(1, {}); mine.push(T.screen()); }
    let seq = 1e9, at = -1;
    for (let o = 0; o + refs.length <= mine.length; o++) {
      let n = 0;
      for (let k = 0; k < refs.length && n < seq; k++) n += T.diff(mine[o + k], refs[k], best.rect);
      if (n < seq) { seq = n; at = o; }
    }
    return { ...best, sequence: seq, startsAt: at, frames: mine.length };
  }, c);
  check(`dialogue box equals the emulator: ${c.state}`, r.bad === 0, r);
  check(`${c.frames.length} consecutive dialogue frames equal the emulator: ${c.state}`, r.sequence === 0, { mismatches: r.sequence, startsAt: r.startsAt });
}

// 3. Arrival: fade, map name, monologue, flag 28.
let r = await G(() => {
  T.start('arrival');
  const s0 = __game.state(), want = T.expected('z2a6', t => t.condition?.flag === 28);
  let banner = null;
  for (let i = 0; i < 200 && __game.world.job && !__game.world.dialog; i++) { __game.step(1, {}); banner ??= __game.world.banner?.index; }
  __game.step(2, {});
  const p = T.play(), after = __game.state();
  __game.step(60, {});
  return { black0: s0.black, banner, ok: T.same(want, p.seen), boxes: p.seen.length, portrait: p.seen[0]?.portrait, over: p.seen.some(b => b.over), gaps: p.seen.slice(1).map(b => b.gap), flag: after.flags.includes(28), again: !!__game.world.dialog };
});
check('arrival starts black and shows the district name', r.black0 === 1 && r.banner === 203, r);
check('arrival monologue plays in ROM order, inside the box, once', r.ok && !r.over && r.flag && !r.again && r.portrait === 60, r);

// 4. Phone call, then leave through the door.
r = await G(() => {
  T.start('phone'); T.settle();
  T.place('z2a20', 180, 270, 0); __game.step(1, {});
  const hint = T.play();
  const want = T.expected('z2a20', t => t.activation === 'press_a' && t.condition?.flag === 10);
  const locked = __game.world.triggers.find(t => t.def.type === 'door').enabled;
  __game.step(2, {}); __game.step(1, { a: true });
  const p = T.play(), s = __game.state();
  return { hint: hint.seen.length, ok: T.same(want, p.seen), boxes: p.seen.length, locked, open: __game.world.triggers.find(t => t.def.type === 'door').enabled, flags: s.flags };
});
check('phone call plays in ROM order and unlocks the door', r.ok && !r.locked && r.open && r.flags.includes(11) && !r.flags.includes(10), r);

r = await G(() => {
  T.place('z2a20', 120, 384, 0);
  __game.game.player.hp = 60; __game.game.player.ep = 7;
  const log = []; let n = 0;
  while (!__game.world.job && n++ < 60) __game.step(1, { down: true });
  for (let t = 1; t <= 100; t++) {
    __game.step(1, {});
    log.push({ t, map: __game.state().map, black: __game.world.black, shown: __game.game.playerVisible, banner: __game.world.banner?.index ?? null });
    if (!__game.world.job) break;
  }
  const s = __game.state(), first = f => log.find(f)?.t;
  return { frames: log.length, swap: first(e => e.map === 'z2a1'), dark: first(e => e.black === 1), shown: first(e => e.map === 'z2a1' && e.shown), lit: first(e => e.map === 'z2a1' && e.black < 1), banner: first(e => e.banner), x: s.player.x, y: s.player.y, hp: s.player.hp, ep: s.player.ep, map: s.map, facing: s.player.facing };
});
check('door warp follows the measured timeline', r.map === 'z2a1' && r.dark === 31 && r.swap === 31 && r.shown === 49 && r.lit === 52 && r.frames === 82, r);
check('door warp keeps HP/EP, walks 16 px out, shows the name at the first lit frame', r.x === 612 && r.y === 564 && r.hp === 60 && r.ep === 7 && r.facing === 0 && r.banner === 52, r);

// 5. Locked house, then both doors.
r = await G(() => {
  T.start('phone'); T.settle(); T.place('z2a1', 612, 552, 1); __game.step(1, {});
  const want = T.expected('z2a1', t => t.activation === 'press_a_up' && t.rect[0] === 593);
  __game.step(5, { up: true });
  const stayed = __game.state().map === 'z2a1';
  __game.step(1, {}); __game.step(1, { a: true });
  const p = T.play();
  const res = { stayed, locked: T.same(want, p.seen) };
  for (const [name, x, y] of [['square', 612, 556], ['dome', 524, 572]]) {
    T.start('free'); T.place('z2a1', x, y, 1); __game.step(1, {});
    for (let i = 0; i < 40 && !__game.state().black; i++) __game.step(1, { up: true });
    const hidden = [...__game.game.hiddenProps];
    for (let i = 0; i < 100 && __game.world.job; i++) __game.step(1, {});
    res[name] = { hidden, map: __game.state().map, x: __game.game.player.x, y: __game.game.player.y };
  }
  return res;
});
check('house is locked before the phone call', r.stayed && r.locked, r);
check('both house doors open and lead inside', r.square.map === 'z2a20' && r.dome.map === 'z2a21' && r.square.hidden.length === 1 && r.dome.hidden.length === 1, r);

// 6. Walking off the edge and back keeps the position along the edge.
r = await G(() => {
  T.start('free'); T.place('z2a6', 300, 10, 1); __game.step(1, {});
  for (let i = 0; i < 40 && !__game.world.job; i++) __game.step(1, { up: true });
  for (let i = 0; i < 100 && __game.world.job; i++) __game.step(1, {});
  const a = __game.state();
  for (let i = 0; i < 80 && !__game.world.job; i++) __game.step(1, { down: true });
  const before = __game.game.player.x;
  for (let i = 0; i < 100 && __game.world.job; i++) __game.step(1, {});
  const b = __game.state();
  return { a: [a.map, a.player.x, a.player.y], before, b: [b.map, b.player.x, b.player.y] };
});
check('forest to village and back', r.a[0] === 'z2a1' && r.b[0] === 'z2a6' && r.b[1] === r.before - 32, r);

// 7. Goku's return.
r = await G(() => {
  T.start('goku'); T.settle();
  for (let i = 0; i < 60 && !__game.state().black; i++) __game.step(1, { up: true });
  T.settle(); __game.step(2, {});
  const want = T.expected('z2a20', t => t.condition?.flag === 24);
  const p = T.play();
  const npcs = __game.game.npcs.map(n => [n.sprite, n.x, n.y]);
  for (let i = 0; i < 300 && __game.world.camReturn; i++) __game.step(1, {});
  const s = __game.state();
  return { map: s.map, boxes: p.seen.length, want: want.length, ok: T.same(want, p.seen), over: p.seen.some(b => b.over), ended: p.ended, frames: p.frames, flags: s.flags, npcs, gaps: p.seen.map(b => b.gap), cam: !!__game.game.cam };
});
check('the Goku scene plays whole, in ROM order', r.map === 'z2a20' && r.ok && !r.over && r.ended && !r.cam, r);
check('the Goku scene updates the story flags', r.flags.includes(25) && !r.flags.includes(24), r.flags);

// The same scene, every frame against the emulator, with A pressed every 40 frames. Allowed differences: one animated
// tile whose phase differs, random eye blinks (at most 20 pixels), and at most 24 pixels of half-erased letters that
// the GBA shows on the frame a page turns (there a blink can come on top: 44).
r = await G(async () => {
  T.start('goku');
  const w = __game.world; w.job = null; w.black = 0; w.nameIndex = 207;
  w.enter('z2a20', { x: 120, y: 384, facing: 1 });
  __game.step(193, {});
  const worst = [], SCENE = 1850;
  let exact = 0;
  for (let k = 0; k < SCENE; k++) {
    if (k) __game.step(1, k % 40 === 39 ? { a: true } : {});
    const ref = await T.load(`/.build/log2re/dialogs/scene/${String(k).padStart(4, '0')}.png`), mine = T.screen();
    const n = T.diff(mine, ref, [0, 0, 240, 160]) - T.diff(mine, ref, [56, 0, 64, 24]);
    if (n === 0) exact++;
    if (n > (k % 40 === 39 ? 44 : 24)) worst.push([k, n]);
  }
  return { frames: SCENE, exact, worst: worst.slice(0, 5) };
});
check('the Goku scene equals the emulator on every frame', r.worst.length === 0 && r.exact > r.frames * 0.8, r);

// 8. Other interactions.
r = await G(() => {
  const res = {};
  T.start('free'); T.place('z2a7', 112, 60, 1); __game.step(1, {}); __game.step(1, { a: true });
  res.barrier = T.play().seen.map(b => b.y);
  T.start('free'); T.place('z2a6', 270, 230, 1); __game.step(1, {}); __game.step(1, { a: true });
  const sign = T.play();
  res.sign = { boxes: sign.seen.length, to: __game.world.loading ?? __game.state().map };
  // Dialogue freezes the enemies.
  T.start('free'); T.place('z2a6', 270, 230, 1); __game.step(1, {});
  const pos = () => JSON.stringify(__game.state().wolves.concat(__game.state().snakes));
  const t = __game.assets.maps.z2a1.scene.triggers.find(q => q.activation === 'step_in');
  __game.world.job = __game.world.play(t.dialog, { x: -1, y: -1 }); __game.step(1, {});
  const before = pos(); __game.step(120, {});
  res.frozen = before === pos() && !!__game.world.dialog;
  // Talking turns the character to the player.
  T.start('goku'); T.settle(); T.place('z2a1', 612, 600, 0);
  const n = __game.game.npcs.find(q => q.dialog);
  if (n) {
    const p = __game.game.player; p.x = n.x; p.y = n.y + 20; p.facing = 1; p.state = 'idle';
    __game.step(1, { a: true }); __game.step(12, {});
    res.talk = { open: !!__game.world.dialog, facing: n.facing, boxes: T.play().seen.length };
  }
  return res;
});
check('barrier note is shown in the middle (box_y 80)', r.barrier.length === 1 && r.barrier[0] === 80, r.barrier);
check('the sign leads to the map you fly over', r.sign.to === 'z6a99', r.sign);
check('dialogue freezes enemies', r.frozen, r.frozen);
check('talking turns the character to the player', r.talk && r.talk.open && r.talk.facing === 0, r.talk);

// Punch and ki: not inside the houses, but outside.
r = await G(() => [['z2a20', 120, 330], ['z2a6', 280, 284]].map(([map, x, y]) => {
  T.start('free'); T.place(map, x, y, 0); __game.step(1, {});
  const p = __game.game.player, states = [];
  for (const key of ['a', 'b']) { __game.step(1, { [key]: true }); states.push(p.state); __game.step(60, {}); }
  return states;
}));
check('no punching or ki inside houses, both work outside', r[0].every(s => s === 'idle') && r[1].every(s => s !== 'idle'), r);

check('no console errors', errors.length === 0, errors);
writeFileSync(`${out}/verify_story.json`, JSON.stringify({ url, checks, errors }, null, 1));
await browser.close();
console.log(`${checks.filter(c => c.ok).length}/${checks.length} passed`);
process.exit(checks.every(c => c.ok) ? 0 : 1);
