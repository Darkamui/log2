// Checks the title menu, the three save files and loading, with real key presses in a fresh browser profile (the
// player's own saves are not touched). Needs the local server.
// usage: node prototype/verify_save.mjs [--out reviews/prototype-g] [--url http://127.0.0.1:8765/prototype/]
import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from './node_modules/playwright-core/index.mjs';

const arg = (name, dflt) => { const i = process.argv.indexOf(name); return i < 0 ? dflt : process.argv[i + 1]; };
const out = arg('--out', 'reviews/prototype-g'), url = arg('--url', 'http://127.0.0.1:8765/prototype/');
mkdirSync(out, { recursive: true });
const results = {};
let ok = true;
const check = (name, pass, detail) => { results[name] = { pass, detail }; ok &&= pass; console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}`, pass ? '' : JSON.stringify(detail)); };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const browser = await chromium.launch({ channel: 'msedge', headless: true, args: ['--use-angle=d3d11', '--enable-gpu'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => m.type() === 'error' && errors.push(m.text()));
const G = fn => page.evaluate(fn);
const open = async () => { await page.goto(url); await page.waitForFunction(() => window.__game, null, { timeout: 120000 }); await page.waitForTimeout(400); };
const press = async (key, n = 1) => { for (let i = 0; i < n; i++) { await page.keyboard.press(key, { delay: 60 }); await page.waitForTimeout(220); } };
const menu = () => G(() => __game.menu.open && { page: __game.menu.page, on: __game.menu.items[__game.menu.pick].label, items: __game.menu.items.map(i => i.label) });
const pick = async label => {
  for (let i = 0; i < 12; i++) {
    const m = await menu();
    if (m.on === label) { await press('KeyZ'); return; }
    await press('ArrowDown');
  }
  throw new Error(`no menu item ${label}`);
};

await open();
const first = await menu();
check('first start: title without Continue', first.page === 'title' && same(first.items, ['New game', 'Options']), first);
await page.screenshot({ path: `${out}/title_first.png` });
await pick('Options');
const opts = await menu();
await press('KeyX');
check('options open and close', opts.page === 'settings' && opts.items.includes('Music') && (await menu()).on === 'Options', opts);
await pick('New game');
const files = await menu();
check('new game asks for one of three files', files.page === 'newGame' && same(files.items.slice(0, 3), ['File 1', 'File 2', 'File 3']), files);
await page.screenshot({ path: `${out}/files_empty.png` });
await pick('File 2');
check('a new game runs', !(await menu()) && await G(() => !!__game.world), null);

// To the save pad of the village, hurt and with some story behind.
await G(() => {
  __game.pause(true);
  const w = __game.world;
  w.job = w.scene = null; w.dialog = null; w.black = 0;
  w.flags.add(13); w.ever.add(13); w.flags.add(11);
  w.enter('z2a1', { x: 544, y: 272, facing: 1 });
  w.state.hero.hp = 33; w.state.hero.ep = 8; w.state.hero.exp = 60; w.bag[7] = 2;
});
const hint = await G(() => { __game.step(2); return __game.world.hint()?.label; });
const said = await G(() => {
  const w = __game.world;
  w.step({ aPressed: true, a: true }); __game.step(40);
  return w.dialog?.text ?? w.dialog?.pages?.join(' ');
});
await G(() => __game.redraw());
await page.waitForTimeout(300);
await page.screenshot({ path: `${out}/saved.png` });
const kept = await G(() => { const s = __game.saves.info(2); return { ...s, hp: __game.saves.read(2)?.hero.hp, live: __game.game.player.hp }; });
check('A on the pad saves and says so', hint === 'Save' && /saved/i.test(said ?? '') && !kept.empty, { hint, said, kept });
check('saving heals nothing', kept.hp === 33 && kept.live === 33, kept);
const before = await G(() => ({ flags: [...__game.world.flags].sort(), x: __game.game.player.x, y: __game.game.player.y, bag: { ...__game.world.bag } }));

await open();
const second = await menu();
check('after a save: Continue and Load game', second.on === 'Continue' && same(second.items, ['Continue', 'New game', 'Load game', 'Options']), second);
await page.screenshot({ path: `${out}/title.png` });
await press('KeyZ');
await page.waitForTimeout(1500);
const after = await G(() => ({ flags: [...__game.world.flags].sort(), x: __game.game.player.x, y: __game.game.player.y, bag: { ...__game.world.bag },
  map: __game.world.mapId, hp: __game.game.player.hp, level: __game.world.state.level() }));
check('Continue brings everything back', same(after.flags, before.flags) && after.x === before.x && after.y === before.y && same(after.bag, before.bag)
  && after.map === 'z2a1' && after.hp === 33 && after.level === 2, { before, after });

await press('Escape');
await pick('Back to the title');
await pick('Yes, go to the title');
check('back to the title', (await menu()).page === 'title', await menu());
await pick('New game');
await pick('File 2');
const ask = await menu();
check('a used file asks first', ask.page === 'confirm' && ask.on === 'No, go back', ask);
await pick('Yes, start a new game');
check('the old save stays until the next save', !(await menu()) && await G(() => __game.saves.read(2).hero.hp === 33 && !__game.world.flags.has(13)), null);
await G(() => localStorage.setItem('log2-save-1', '{broken'));
await open();
await pick('Load game');
const bad = await G(() => __game.menu.items.slice(0, 3).map(i => `${i.value}`));
await page.screenshot({ path: `${out}/files.png` });
check('a damaged file is shown, not loaded', bad[0] === 'Damaged' && bad[2] === 'Empty', bad);
check('no page errors', errors.length === 0, errors);

await browser.close();
writeFileSync(`${out}/verify_save.json`, JSON.stringify(results, null, 1));
console.log(ok ? 'ALL PASS' : 'FAILED');
process.exit(ok ? 0 : 1);
