import { loadAll } from './assets.js';
import { World, STARTS } from './world.js';
import { UiRenderer } from './ui.js';
import { OriginalRenderer } from './original.js';
import { RemasterRenderer } from './remaster.js';

const STEP_MS = 1000 / 59.7275; // GBA frame rate (observed)
const $ = s => document.querySelector(s);

const KEYS = {
  up: ['ArrowUp', 'KeyW'], down: ['ArrowDown', 'KeyS'], left: ['ArrowLeft', 'KeyA'], right: ['ArrowRight', 'KeyD'],
  a: ['KeyZ', 'KeyJ', 'Space', 'Enter'], b: ['KeyX', 'KeyK'], l: ['KeyQ'], r: ['KeyE'],
};

class Input {
  constructor() {
    this.down = new Set();
    this.prev = { a: false, b: false };
    this.override = null; // automation hook: {up, down, left, right, a, b, l, r}
    addEventListener('keydown', e => {
      if (Object.values(KEYS).flat().includes(e.code)) e.preventDefault();
      this.down.add(e.code);
    });
    addEventListener('keyup', e => this.down.delete(e.code));
    addEventListener('blur', () => this.down.clear());
  }
  sample() {
    const s = {};
    for (const [k, codes] of Object.entries(KEYS)) s[k] = codes.some(c => this.down.has(c));
    if (this.override) Object.assign(s, this.override);
    s.aPressed = s.a && !this.prev.a;
    s.bPressed = s.b && !this.prev.b;
    this.prev = { a: s.a, b: s.b };
    return s;
  }
}

async function boot() {
  const status = $('#status');
  let A;
  try {
    A = await loadAll();
  } catch (err) {
    status.textContent = `Assets missing: ${err.message}. Run python tools/build_prototype_assets.py first.`;
    status.classList.add('error');
    throw err;
  }
  status.remove();

  const params = new URLSearchParams(location.search);
  let start = STARTS[params.get('start')] ? params.get('start') : 'arrival';
  let world, defeated, pending = [];
  function reset(name = start) {
    start = name;
    world = new World(A, start);
    defeated = 0; pending = [];
    $('#start').value = start;
  }
  for (const [k, s] of Object.entries(STARTS)) $('#start').add(new Option(s.label, k));
  $('#start').addEventListener('change', e => { reset(e.target.value); e.target.blur(); });
  reset();
  const input = new Input();
  const original = new OriginalRenderer($('#original'), A);
  const originalUi = new UiRenderer($('#original'), A.ui);
  const remaster = new RemasterRenderer($('#remaster'), A);
  const remasterUi = new UiRenderer($('#remaster-ui'), A.ui, { scale: 4, left: 22, hd: true });
  const stage = $('#stage');
  let mode = localStorage.getItem('log2-mode') || 'split';
  let paused = false;

  function layout() {
    stage.dataset.mode = mode;
    for (const b of document.querySelectorAll('[data-set-mode]')) b.classList.toggle('on', b.dataset.setMode === mode);
    const box = $('#remaster-wrap').getBoundingClientRect();
    const w = Math.min(box.width, box.height * 16 / 9);  // remaster is widescreen (QoL), original stays 3:2
    if (w > 0) remaster.resize(Math.round(w), Math.round(w * 9 / 16));
  }
  function setHd(on) {
    remaster.setHd(on);
    localStorage.setItem('log2-hd', remaster.hd ? '1' : '0');
    const tag = $('#hd-tag'); if (tag) tag.textContent = remaster.hd ? 'MMPX 4×' : 'GBA pixels';
  }
  setHd(localStorage.getItem('log2-hd') !== '0');
  function setMode(m) { mode = m; localStorage.setItem('log2-mode', m); requestAnimationFrame(layout); }
  addEventListener('resize', layout);
  for (const b of document.querySelectorAll('[data-set-mode]')) b.addEventListener('click', () => setMode(b.dataset.setMode));
  addEventListener('keydown', e => {
    if (e.code === 'Digit1') setMode('original');
    else if (e.code === 'Digit2') setMode('remaster');
    else if (e.code === 'Digit3') setMode('split');
    else if (e.code === 'Tab') { e.preventDefault(); setMode({ original: 'remaster', remaster: 'split', split: 'original' }[mode]); }
    else if (e.code === 'KeyH') setHd(!remaster.hd);
    else if (e.code === 'KeyP') paused = !paused;
    else if (e.code === 'KeyR') reset();
  });
  layout();

  const hud = { hp: $('#hp'), ep: $('#ep'), wolves: $('#wolves'), frame: $('#frame'), pos: $('#pos'), map: $('#map') };
  const toast = $('#toast');
  let toastTimer;
  function notify(text) {
    toast.textContent = text;
    toast.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('on'), 2600);
  }
  function stepOnce(inp) {
    world.step(inp);
    while (world.notices.length) notify(world.notices.shift());
    if (!world.live) return;
    for (const ev of world.game.events) pending.push({ ...ev });
    for (const w of world.game.enemies) if (w.state === 'dying' && w.timer === 39) defeated++;
  }
  function draw() {
    const { game } = world;
    if (mode !== 'remaster') { original.render(game); originalUi.render(world); }
    if (mode !== 'original') { remaster.render(game, pending); remasterUi.clear(); remasterUi.render(world); }
    pending.length = 0;
    const p = game.player;
    hud.hp.style.setProperty('--hp', p.hp / p.maxHp);
    hud.hp.title = `HP ${p.hp}/${p.maxHp}`;
    hud.ep.style.setProperty('--hp', p.ep / p.maxEp);
    hud.ep.title = `EP ${p.ep}/${p.maxEp}`;
    hud.wolves.textContent = defeated;
    hud.frame.textContent = world.frame;
    hud.map.textContent = game.M.name.toUpperCase();
    hud.pos.textContent = `${Math.round(p.x)}, ${Math.round(p.y)}`;
  }

  let acc = 0, last = performance.now();
  function loop(now) {
    acc += Math.min(now - last, 250);
    last = now;
    if (!paused) while (acc >= STEP_MS) { stepOnce(input.sample()); acc -= STEP_MS; }
    else acc = 0;
    draw();
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);

  // Automation/verification surface (verify.mjs, verify_story.mjs, shots.mjs, story_shots.mjs).
  window.__game = {
    get game() { return world.game; },
    get world() { return world; },
    assets: A,
    get mode() { return mode; },
    setMode,
    setHd,
    get remaster() { return remaster; },   // debug/review access (prototype/shots.mjs)
    get hd() { return remaster.hd; },
    pause(v = true) { paused = v; },
    reset,
    redraw: draw,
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
        dialog: d && { phase: d.phase, text: d.glyphs().map(c => c.ch).join(''), pages: d.pages, page: d.page, style: d.style, portrait: d.portrait, y: d.y, boxX: d.boxX, portraitX: d.portraitX },
        player: { x: p.x, y: p.y, facing: p.facing, state: p.state, hp: p.hp, maxHp: p.maxHp, ep: p.ep, group: p.anim.group, frame: p.anim.frame },
        wolves: game.wolves.map(w => ({ x: Math.round(w.x), y: Math.round(w.y), state: w.state, hp: w.hp })),
        snakes: game.snakes.map(w => ({ x: Math.round(w.x), y: Math.round(w.y), state: w.state, hp: w.hp })),
        projectiles: game.projectiles.length, kiFrames: !!A.sprites.ki, camera: game.camera(),
      };
    },
  };
}

boot();
