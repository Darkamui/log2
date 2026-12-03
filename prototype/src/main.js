import { loadAll, MAPS, spriteKey } from './assets.js';
import { World, STARTS } from './world.js';
import { Speech } from './speech.js';
import { SpeechView } from './speech_view.js';
import { Hud } from './hud.js';
import { Menu } from './menu.js';
import { Input } from './input.js';
import { UiRenderer } from './ui.js';
import { OriginalRenderer } from './original.js';
import { RemasterRenderer } from './remaster.js';
import { Sound } from './sound.js';
import { Saves } from './state.js';
import { MENU, eventSounds, pan } from './sounds.js';

const STEP_MS = 1000 / 59.7275; // GBA frame rate (observed)
const ASPECT = [4 / 3, 2.4];    // window shapes the modern view fills; beyond them it is centred
const SKIP_HOLD = 700;          // ms of holding pause that skip a scene
const HIT_STOP = 3;             // steps the game stands still on a hit
const $ = s => document.querySelector(s);

// Saved settings of the modern view.
const options = { speed: 'normal', hd: true, shake: true, music: 70, effects: 80 };
try { Object.assign(options, JSON.parse(localStorage.getItem('log2-options') ?? '{}')); } catch { /* damaged entry: defaults */ }

async function boot() {
  const status = $('#status');
  let A;
  try {
    A = await loadAll();
    A.keep = new Set([...MAPS, STARTS.new.map]);
    await Promise.all([A.sprite('gohan'), ...[...A.keep].map(m => A.need(m))]);
  } catch (err) {
    status.textContent = `Assets missing: ${err.message}. Run python tools/build_prototype_assets.py first.`;
    status.classList.add('error');
    throw err;
  }
  status.remove();

  const params = new URLSearchParams(location.search);
  const dev = params.get('dev') === '1';                    // the old checking tool: original view, frame-exact text
  document.body.classList.add(dev ? 'dev' : 'modern');
  const input = new Input();
  const original = new OriginalRenderer($('#original'), A);
  const remaster = new RemasterRenderer($('#remaster'), A);
  A.onDrop = M => remaster.drop(M.name);
  A.viewReady = M => remaster.prepared(M);
  A.prepare = M => remaster.prepare(M);
  const classicUi = dev && [new UiRenderer($('#original'), A.ui), new UiRenderer($('#remaster-ui'), A.ui, { scale: 4, left: 22, hd: true })];
  const stage = $('#stage'), view = $('#view'), ui = $('#ui');
  const hud = dev ? null : new Hud(ui, A, (x, y) => remaster.toScreen(x, y));
  const sound = new Sound(options);
  for (const type of ['keydown', 'pointerdown']) addEventListener(type, () => sound.unlock());
  document.addEventListener('visibilitychange', () => sound.hide(document.hidden));
  const speech = dev ? null : new SpeechView(ui, A.ui);
  const menu = dev ? null : new Menu(ui, {
    options, setOption, saves: new Saves(A.tables, localStorage), begin, load, quit, slot: () => slot,
    skip: () => world.skip(), world: () => world, sound: name => heard(MENU[name]),
  });

  let start = STARTS[params.get('start')] ? params.get('start') : dev ? 'arrival' : 'new';
  let world, defeated, slot = null, pending = [];             // slot: the save file in use
  let waiting = false;
  let paused = false, freeze = 0, mode = (dev && localStorage.getItem('log2-mode')) || (dev ? 'split' : 'remaster');
  const saves = menu?.game.saves;
  function save(state) {
    if (!slot) return false;
    try { saves.write(slot, state); return true; } catch { return false; }       // a full or blocked store
  }
  function begin(number) { slot = number; return go('new'); }
  function load(number) { slot = number; return go('new', saves.read(number)); }
  // Loads the first map behind a dark picture.
  async function go(name, state = null) {
    const map = state?.place.map ?? STARTS[name].map, who = [spriteKey((state ?? world.state).display(state?.active ?? 0).sprite)];
    if (!A.ready(map, who)) {
      waiting = true;
      await A.need(map, who);
      waiting = false;
    }
    reset(name, state);
  }
  function quit() { slot = null; reset('free'); menu.show('title'); }
  function reset(name = start, state = null) {
    start = name;
    world = new World(A, start, { modern: !dev, options, state, save });
    defeated = 0; pending = []; freeze = 0;
    $('#start').value = start;
    hud?.reset();
    remaster.cut();
  }
  function setOption(name, value) {
    options[name] = value;
    localStorage.setItem('log2-options', JSON.stringify(options));
    if (name === 'hd') setHd(value);
    sound.volumes();
  }
  function setHd(on) {
    remaster.setHd(on);
    options.hd = remaster.hd;
    $('#hd-tag').textContent = remaster.hd ? 'HD' : 'GBA pixels';
  }
  function layout() {
    stage.dataset.mode = mode;
    for (const b of document.querySelectorAll('[data-set-mode]')) b.classList.toggle('on', b.dataset.setMode === mode);
    const box = $('#remaster-wrap').getBoundingClientRect();
    if (!box.width || !box.height) return;
    const [lo, hi] = dev ? [16 / 9, 16 / 9] : ASPECT;
    const ratio = Math.min(hi, Math.max(lo, box.width / box.height));
    const w = Math.round(Math.min(box.width, box.height * ratio)), h = Math.round(Math.min(box.height, w / ratio));
    Object.assign(view.style, { width: `${w}px`, height: `${h}px` });
    view.style.setProperty('--u', `${h / 720}px`);          // all sizes of the modern overlay hang on the view height
    remaster.resize(w, h);
  }
  function setMode(m) {
    mode = m;
    if (dev) localStorage.setItem('log2-mode', m);
    requestAnimationFrame(layout);
  }

  for (const [k, s] of Object.entries(STARTS)) $('#start').add(new Option(s.label, k));
  $('#start').addEventListener('change', e => { reset(e.target.value); e.target.blur(); });
  for (const b of document.querySelectorAll('[data-set-mode]')) b.addEventListener('click', () => setMode(b.dataset.setMode));
  addEventListener('resize', layout);
  addEventListener('keydown', e => {
    if (e.code === 'KeyH') setOption('hd', !options.hd);
    if (!dev) return;
    if (e.code === 'Digit1') setMode('original');
    else if (e.code === 'Digit2') setMode('remaster');
    else if (e.code === 'Digit3') setMode('split');
    else if (e.code === 'Tab') { e.preventDefault(); setMode({ original: 'remaster', remaster: 'split', split: 'original' }[mode]); }
    else if (e.code === 'KeyP') paused = !paused;
    else if (e.code === 'KeyR') reset();
  });
  setHd(options.hd);
  reset();
  layout();
  if (menu && !STARTS[params.get('start')]) quit();

  const bars = { hp: $('#hp'), ep: $('#ep'), wolves: $('#wolves'), frame: $('#frame'), pos: $('#pos'), map: $('#map') };
  const toast = $('#toast');
  let toastTimer;
  function notify(text) {
    toast.textContent = text;
    toast.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('on'), 2600);
  }

  // Positions before the last step, so drawing can blend between steps on fast screens.
  function remember() {
    const { game } = world;
    for (const e of [...game.actors(), ...game.projectiles, ...(game.cam ? [game.cam] : [])]) { e.rx = e.x; e.ry = e.y; }
  }
  const soundLog = [];                                      // the last sounds, for the checks
  function heard(id, where = 0) {
    soundLog.push({ id, frame: world.frame });
    if (soundLog.length > 200) soundLog.shift();
    sound.play(id, where);
  }
  function stepOnce(inp) {
    remember();
    world.step(inp);
    while (world.notices.length) notify(world.notices.shift());
    for (const id of world.sounds.splice(0)) heard(id);
    pending.push(...world.effects.splice(0));
    if (!world.live) return;
    const [left] = world.game.camera();
    for (const ev of world.game.events) {
      pending.push({ ...ev });
      for (const id of eventSounds(ev)) heard(id, pan(ev.x, left + 120));
    }
    for (const w of world.game.enemies) if (w.state === 'dying' && w.timer === 39) defeated++;
  }
  let skipped = 0;
  function draw(alpha = 1, dt = 1 / 60) {
    const { game } = world;
    sound.setMusic(world.music);
    sound.duck(!!menu?.open && menu.home !== 'title');
    if (dev) { drawClassic(); pending.length = 0; return; }
    const titled = menu.open && menu.home === 'title';
    view.classList.toggle('titled', titled);
    const shake = options.shake ? 1 : 0;
    remaster.render(game, pending, { alpha, dt, scene: world.scene, shake });
    hud.update(world, pending, { dt, pos: e => remaster.at(e), keys: input.labels, skip: skipped, hd: remaster.hd, menu: titled });
    speech.update(world.dialog, remaster.hd, performance.now());
    pending.length = 0;
  }
  function drawClassic() {
    const { game } = world;
    if (mode !== 'remaster') { original.render(game); classicUi[0].render(world); }
    if (mode !== 'original') { remaster.render(game, pending); classicUi[1].clear(); classicUi[1].render(world); }
    const p = game.player;
    bars.hp.style.setProperty('--hp', p.hp / p.maxHp);
    bars.hp.title = `HP ${p.hp}/${p.maxHp}`;
    bars.ep.style.setProperty('--hp', p.ep / p.maxEp);
    bars.ep.title = `EP ${p.ep}/${p.maxEp}`;
    bars.wolves.textContent = defeated;
    bars.frame.textContent = world.frame;
    bars.map.textContent = game.M.name.toUpperCase();
    bars.pos.textContent = `${Math.round(p.x)}, ${Math.round(p.y)}`;
  }

  // Pause button: opens the menu; during a scene a short press does that and a long one skips the scene.
  let held = null;
  function pauseButton(inp, now) {
    if (!world.scene || world.skipping) {
      if (inp.pressed.pause && !world.skipping) menu.show('pause');
      held = null;
    } else if (inp.pressed.pause) held = now;
    else if (held !== null && !inp.pause) { held = null; menu.show('pause'); }
    else if (held !== null && now - held > SKIP_HOLD) { held = null; world.skip(); }
    skipped = held === null ? 0 : Math.min(1, (now - held) / SKIP_HOLD);
  }

  let acc = 0, last = performance.now(), alpha = 1;
  function loop(now) {
    const dt = Math.min(now - last, 250);
    last = now;
    if (input.device === 'pad') sound.unlock();
    view.classList.toggle('waiting', waiting);
    if (paused || waiting) acc = 0;
    else if (menu?.open) { acc = 0; held = null; skipped = 0; menu.step(input.sample(), input.labels); }
    else {
      acc += dt;
      while (acc >= STEP_MS && !menu?.open) {
        acc -= STEP_MS;
        if (freeze > 0) { freeze--; remember(); continue; }
        const inp = input.sample();
        stepOnce(inp);
        if (dev) continue;
        pauseButton(inp, now);
        if (pending.some(e => e.type === 'hit' || e.type === 'bitten') && world.live) freeze = HIT_STOP;
      }
      alpha = acc / STEP_MS;
    }
    draw(alpha, dt / 1000);
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);

  // Automation/verification surface (verify*.mjs, *shots.mjs).
  window.__game = {
    get game() { return world.game; },
    get world() { return world; },
    assets: A,
    options,
    get mode() { return mode; },
    setMode,
    setHd,
    setOption,
    notify,
    get menu() { return menu; },
    sound, soundLog,
    get original() { return original; },
    get remaster() { return remaster; },   // debug/review access
    get hd() { return remaster.hd; },
    pause(v = true) { paused = v; },
    saves, begin, load,
    reset(name) { reset(name); if (menu) menu.show(null); },
    redraw: () => draw(),
    hold(state) { input.override = state; },
    // Deterministic stepping independent of wall clock.
    step(n = 1, state = {}) {
      const prevOverride = input.override;
      input.override = state;
      for (let i = 0; i < n; i++) stepOnce(input.sample());
      input.override = prevOverride;
      draw();
      return this.state();
    },
    // Diff the original renderer's background against an mGBA capture (BG-only, OBJ off).
    async diffBackground(pngUrl, cx, cy, mapName = 'z2a6') {
      const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = pngUrl; });
      const c = document.createElement('canvas'); c.width = 240; c.height = 160;
      const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
      const ref = g.getImageData(0, 0, 240, 160).data;
      const result = [];
      const M = A.maps[mapName];
      let combos = [{ 0: 0, 1: 0, 2: 0, 3: 0 }];
      for (const li of Object.keys(M.seq)) {
        combos = combos.flatMap(c => [...Array(M.phaseCount(li)).keys()].map(ph => ({ ...c, [li]: ph })));
      }
      for (const phases of combos) {
        const got = original.renderBackground(M, cx, cy, phases);
        let bad = 0;
        for (let i = 0; i < ref.length; i += 4) {
          if (Math.abs(ref[i] - got[i]) > 8 || Math.abs(ref[i + 1] - got[i + 1]) > 8 || Math.abs(ref[i + 2] - got[i + 2]) > 8) bad++;
        }
        result.push(bad);
      }
      return result;
    },
    state() {
      const { game, dialog: d } = world, p = game.player;
      return {
        frame: game.frame, mode, defeated, start, map: game.M.name, flags: [...world.flags].sort((a, b) => a - b),
        busy: !!world.job, black: world.black, banner: world.banner?.index ?? null,
        dialog: d && (d instanceof Speech
          ? { text: d.text, name: d.name, pages: d.pages, page: d.page, shown: d.shown, complete: d.complete, portrait: d.portrait }
          : { phase: d.phase, text: d.glyphs().map(c => c.ch).join(''), pages: d.pages, page: d.page, style: d.style, portrait: d.portrait, y: d.y, boxX: d.boxX, portraitX: d.portraitX }),
        player: { x: p.x, y: p.y, facing: p.facing, state: p.state, hp: p.hp, maxHp: p.maxHp, ep: p.ep, group: p.anim.group, frame: p.anim.frame },
        wolves: game.wolves.map(w => ({ x: Math.round(w.x), y: Math.round(w.y), state: w.state, hp: w.hp })),
        snakes: game.snakes.map(w => ({ x: Math.round(w.x), y: Math.round(w.y), state: w.state, hp: w.hp })),
        projectiles: game.projectiles.length, kiFrames: !!A.sprites.ki, camera: game.camera(),
      };
    },
  };
}

boot();
