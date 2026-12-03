// Checks of the modern view (local server only; results go to the ignored review folder).
// usage: node prototype/verify_modern.mjs [--url http://127.0.0.1:8765/prototype/] [--out reviews/prototype-d]
// No distortion: with effects off and raw GBA pixels, the modern view must equal the flat game picture. The reference
// is the original view's own blending code, which is checked against the emulator (tools/compare_scene_bg.py).
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const arg = (name, dflt) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : dflt; };
const url = arg('--url', 'http://127.0.0.1:8765/prototype/');
const out = resolve(arg('--out', resolve(dirname(fileURLToPath(import.meta.url)), '../reviews/prototype-d')));
const MAPS = ['z2a6', 'z2a7', 'z2a1', 'z2a20', 'z2a21'];
const LIMIT = 0.99, TOLERANCE = 8;                        // share of equal pixels; colour steps of 0..255
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ channel: arg('--channel', 'msedge'), headless: true, args: ['--use-angle=d3d11', '--enable-gpu'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 });
const errors = [], checks = [];
page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.type()}: ${m.text()}`); });
page.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
const check = (name, ok, detail) => { checks.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`, detail ?? ''); };
await page.goto(`${url}?start=free`);
await page.waitForFunction(() => window.__game, null, { timeout: 60000 });
await page.evaluate(() => { __game.pause(true); __game.setMode('remaster'); });

for (const map of MAPS) {
  const res = await page.evaluate(([map, tol]) => {
    const S = 4, W = 240, H = 160, r = __game.remaster;
    __game.reset('free');
    const w = __game.world; w.job = null; w.dialog = null; w.banner = null; w.black = 0;
    w.enter(map, { x: 120, y: 120, facing: 0 });
    const game = __game.game, M = game.M, hidden = game.hiddenProps, hd = r.hd;
    r.setHd(false); r.setFlat(true); r.resize(W * S, H * S); r.hideActors = true;
    game.hiddenProps = { has: () => true };
    const grid = size => half => Array.from({ length: Math.ceil(size / half) }, (_, i) => Math.min(i * half, size - half));
    const c = document.createElement('canvas'); c.width = W * S; c.height = H * S;
    const g = c.getContext('2d', { willReadFrequently: true });
    let total = 0, bad = 0, worst = 0, views = 0;
    for (const cy of grid(M.meta.height)(H)) {
      for (const cx of grid(M.meta.width)(W)) {
        game.focus = () => [cx + W / 2, cy + H / 2];
        r.smooth = null; r.look.set(0, 0, 0);
        r.render(game, []);
        r.renderer.getContext().finish();
        g.drawImage(r.canvas, 0, 0);
        const got = g.getImageData(0, 0, c.width, c.height).data;
        const ref = __game.original.renderBackground(M, cx, cy, M.phases(game.clock));
        let n = 0;
        for (let y = 0; y < c.height; y++) {
          for (let x = 0; x < c.width; x++) {
            const i = (y * c.width + x) * 4, j = ((y / S | 0) * W + (x / S | 0)) * 4;
            if (ref[j] + ref[j + 1] + ref[j + 2] === 0 && got[i] < 16 && got[i + 1] < 16 && got[i + 2] < 16) continue;  // void
            if (Math.abs(got[i] - ref[j]) > tol || Math.abs(got[i + 1] - ref[j + 1]) > tol || Math.abs(got[i + 2] - ref[j + 2]) > tol) n++;
          }
        }
        total += c.width * c.height; bad += n; views++; worst = Math.max(worst, n / (c.width * c.height));
      }
    }
    delete game.focus;
    game.hiddenProps = hidden;
    r.hideActors = false; r.setFlat(false); r.setHd(hd);
    return { views, equal: 1 - bad / total, worstView: 1 - worst };
  }, [map, TOLERANCE]);
  check(`no distortion ${map}`, res.equal >= LIMIT, res);
}
// Same story: every scene and conversation of the five maps, played, fast-forwarded and skipped at several moments,
// in the modern world, and played in the frame-exact classic world. Texts, flags and what stands where must be equal.
const story = await page.evaluate(async maps => {
  const { World, STARTS } = await import('./src/world.js');
  const A = __game.assets, jobs = [];
  A.keep = new Set([...A.keep, 'z6a99', 'z2a1-v2']);                    // scenes that lead out of the five maps
  await Promise.all(['z6a99', 'z2a1-v2'].map(m => A.need(m)));
  for (const map of maps) {
    const { triggers, sprites } = A.maps[map].scene;
    triggers.forEach((def, i) => { if (def.type === 'script' || def.type === 'dialog') jobs.push({ map, kind: 'trigger', i }); });
    for (const start of Object.keys(STARTS)) {                // who is there depends on the flags of the start point
      const w = new World(A, start, { modern: true });
      sprites.forEach((s, i) => { if (s.type === 'npc' && s.dialog && w.test(s.condition)) jobs.push({ map, kind: 'npc', i, start }); });
    }
  }
  function play({ map, kind, i, start = 'free' }, modern, how, at = 0) {
    const w = new World(A, start, { modern, options: { speed: 'normal' } }), texts = [];
    const say = w.say;
    w.say = function (slot, dir, text) { texts.push(`${slot.character}:${text}`); return say.call(this, slot, dir, text); };
    const { sprites, triggers } = A.maps[map].scene;
    const r = kind === 'trigger' && triggers[i].rect;
    const [x, y] = r ? [(r[0] + r[2]) >> 1, (r[1] + r[3]) >> 1] : sprites[i].pos;
    w.job = null; w.black = 0;
    w.enter(map, { x, y: r ? y : y + 20, facing: 1 });
    w.game.rng = () => 0.5;
    for (const t of w.triggers) t.inside = true;              // only this scene, nothing the spot sets off
    if (r) w.job = w.fire({ def: triggers[i] });
    else {
      const is = n => n.sprite === sprites[i].sprite && n.x === x && n.y === y;
      if (!w.game.npcs.some(is)) w.game.addCharacter(sprites[i].sprite, x, y, { dialog: sprites[i].dialog });
      const npc = w.game.npcs.find(is);
      w.scene = { cinematic: false, npc };
      w.job = w.play(npc.dialog, { x: 0, y: 20 }, npc);
    }
    const limit = 40000;
    let n = 0, down = false;
    while ((w.job || w.skipping) && n++ < limit) {
      if (how === 'skip' && n === at + 1) w.skip();
      const d = w.dialog, done = d && d.complete && (modern || d.phase === 'text');
      down = !down && !!done && how !== 'fast';
      w.step(how === 'fast' ? { b: true } : { a: down, aPressed: down });
    }
    const g = w.game, p = g.player, num = s => [...s].sort((a, b) => a - b);
    return {
      steps: n, stuck: n >= limit, notice: w.notices.length, said: w.history.map(h => h.text).join('|'), texts: texts.join('\n'), lines: texts.length,
      end: JSON.stringify({
        map: w.mapId, flags: num(w.flags), ever: num(w.ever), at: [p.x, p.y, p.facing, p.state, p.hp, p.ep],
        npcs: g.npcs.map(e => [e.sprite, e.x, e.y, e.facing, e.talk ?? null]), hidden: num(g.hiddenProps),
        black: w.black, dialog: !!w.dialog, scene: !!w.scene, on: w.triggers.map(t => t.enabled),
      }),
    };
  }
  const out = { scenes: 0, texts: 0, skips: 0, outside: 0, bad: [] };
  for (const job of jobs) {
    const full = play(job, true, 'play'), name = `${job.map} ${job.kind} ${job.i} ${job.start ?? ''}`;
    if (full.notice) { out.outside++; continue; }              // leads out of the prototype: not played at all
    out.scenes++; out.texts += full.lines;
    const compare = (label, r) => {
      if (full.stuck || r.stuck || r.end !== full.end || r.texts !== full.texts) out.bad.push({ name, label, stuck: r.stuck, lines: [full.lines, r.lines], want: full.end, got: r.end });
    };
    compare('classic', play(job, false, 'play'));
    const fast = play(job, true, 'fast');
    compare('fast', fast);
    if (fast.said !== full.said) out.bad.push({ name, label: 'history, fast' });
    for (const at of [0, 3, 30, Math.floor(full.steps / 2), full.steps - 3]) {
      if (at < 0 || at >= full.steps) continue;
      const r = play(job, true, 'skip', at);
      out.skips++;
      compare(`skip at ${at} of ${full.steps}`, r);
      if (r.said !== full.said) out.bad.push({ name, label: `history, skip at ${at}` });
    }
  }
  return out;
}, MAPS);
check('same story: played, fast, skipped, classic', story.scenes > 0 && story.bad.length === 0, story);

// Text fits: every page of every text of the five maps, at the window shapes people use.
for (const [width, height] of [[1280, 720], [1920, 1080], [2560, 1080], [1024, 768]]) {
  await page.setViewportSize({ width, height });
  await page.waitForTimeout(400);
  const fit = await page.evaluate(async maps => {
    const { Speech } = await import('./src/speech.js');
    const { SpeechView } = await import('./src/speech_view.js');
    await document.fonts.load('600 26px Nunito');
    const A = __game.assets, ui = document.querySelector('#ui'), view = new SpeechView(ui, A.ui);
    const within = (a, b) => a.left >= b.left - 1 && a.right <= b.right + 1 && a.top >= b.top - 1 && a.bottom <= b.bottom + 1;
    const r = { pages: 0, maxLines: 0, bad: [], font: document.fonts.check('600 26px Nunito') };
    const slots = o => !o || typeof o !== 'object' ? [] : (o.mode && typeof o.text === 'string' ? [o] : []).concat(...Object.values(o).map(slots));
    view.box.style.transition = 'none';
    for (const map of maps) {
      for (const s of slots(A.maps[map].scene)) {
        const portrait = s.character === 0 ? null : s.character < 8 ? A.ui.meta.active_portrait : s.character;
        const speech = new Speech({ text: s.text.replace(/%[sd]/, 'GOHAN'), speaker: s.character, portrait: A.ui.images[`portrait${portrait}`] ? portrait : null, speed: 'instant' });
        speech.lead = 0;
        speech.pages.forEach((_, i) => {
          speech.page = i; speech.open(); view.update(speech, true, 0);
          const panel = view.box.querySelector('.panel').getBoundingClientRect();
          const style = getComputedStyle(view.words), lines = Math.round(view.words.getBoundingClientRect().height / parseFloat(style.lineHeight));
          r.pages++; r.maxLines = Math.max(r.maxLines, lines);
          if (lines > 4 || view.letters.some(l => !within(l.getBoundingClientRect(), panel)) || !within(view.box.getBoundingClientRect(), ui.getBoundingClientRect())) r.bad.push({ map, page: i, lines });
        });
      }
    }
    view.box.remove();
    return r;
  }, MAPS);
  check(`text fits the panel ${width}x${height}`, fit.pages > 0 && fit.font && fit.bad.length === 0, fit);
}

check('no page errors', errors.length === 0, errors);
writeFileSync(`${out}/verify_modern.json`, JSON.stringify({ date: new Date().toISOString(), checks }, null, 1));
await browser.close();
console.log(`${checks.filter(c => c.ok).length}/${checks.length} passed`);
process.exit(checks.every(c => c.ok) ? 0 : 1);
