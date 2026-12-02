import { loadAll } from './assets.js';
import { Game, Bitmask } from './game.js';
import { OriginalRenderer } from './original.js';
import { RemasterRenderer } from './remaster.js';

const STEP_MS = 1000 / 59.7275; // GBA frame rate (observed)
const $ = s => document.querySelector(s);

const KEYS = {
  up: ['ArrowUp', 'KeyW'], down: ['ArrowDown', 'KeyS'], left: ['ArrowLeft', 'KeyA'], right: ['ArrowRight', 'KeyD'],
  a: ['KeyZ', 'KeyJ', 'Space'], b: ['KeyX', 'KeyK'],
};

class Input {
  constructor() {
    this.down = new Set();
    this.prev = { a: false, b: false };
    this.override = null; // automation hook: {up, down, left, right, a, b}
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

  const make = () => new Game({ truth: A.truth, map: A.map, walk: new Bitmask(A.walk), shots: new Bitmask(A.shots) });
  let game = make();
  const input = new Input();
  const original = new OriginalRenderer($('#original'), A);
  const remaster = new RemasterRenderer($('#remaster'), A);
  const stage = $('#stage');
  let mode = localStorage.getItem('log2-mode') || 'split';
  let paused = false;
  const pending = [];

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
    else if (e.code === 'KeyR') { game = make(); }
  });
  layout();

  const hud = { hp: $('#hp'), ep: $('#ep'), wolves: $('#wolves'), frame: $('#frame'), pos: $('#pos') };
  let defeated = 0;
  function stepOnce(inp) {
    game.step(inp);
    for (const ev of game.events) {
      pending.push({ ...ev });
      if (ev.type === 'hit') { /* counted on death below */ }
    }
    for (const w of game.enemies) if (w.state === 'dying' && w.timer === 39) defeated++;
  }
  function draw() {
    if (mode !== 'remaster') original.render(game);
    if (mode !== 'original') remaster.render(game, pending);
    pending.length = 0;
    const p = game.player;
    hud.hp.style.setProperty('--hp', p.hp / p.maxHp);
    hud.hp.title = `HP ${p.hp}/${p.maxHp}`;
    hud.ep.style.setProperty('--hp', p.ep / p.maxEp);
    hud.ep.title = `EP ${p.ep}/${p.maxEp}`;
    hud.wolves.textContent = defeated;
    hud.frame.textContent = game.frame;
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

  // Automation/verification surface (used by the Playwright checks in docs/PROTOTYPE.md).
  window.__game = {
    get game() { return game; },
    get mode() { return mode; },
    setMode,
    setHd,
    get remaster() { return remaster; },   // debug/review access (prototype/shots.mjs)
    get hd() { return remaster.hd; },
    pause(v = true) { paused = v; },
    reset() { game = make(); defeated = 0; },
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
    async diffBackground(pngUrl, cx, cy) {
      const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = pngUrl; });
      const c = document.createElement('canvas'); c.width = 240; c.height = 160;
      const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
      const ref = g.getImageData(0, 0, 240, 160).data;
      const result = [];
      for (let ph = 0; ph < A.phases.length; ph++) {
        const got = original.renderBackground(cx, cy, ph);
        let bad = 0;
        for (let i = 0; i < ref.length; i += 4) {
          if (Math.abs(ref[i] - got[i]) > 8 || Math.abs(ref[i + 1] - got[i + 1]) > 8 || Math.abs(ref[i + 2] - got[i + 2]) > 8) bad++;
        }
        result.push(bad);
      }
      return result;
    },
    state() {
      const p = game.player;
      return {
        frame: game.frame, mode, defeated,
        player: { x: p.x, y: p.y, facing: p.facing, state: p.state, hp: p.hp, maxHp: p.maxHp, ep: p.ep, group: p.anim.group, frame: p.anim.frame },
        wolves: game.wolves.map(w => ({ x: Math.round(w.x), y: Math.round(w.y), state: w.state, hp: w.hp })),
        snakes: game.snakes.map(w => ({ x: Math.round(w.x), y: Math.round(w.y), state: w.state, hp: w.hp })),
        projectiles: game.projectiles.length, kiFrames: !!A.sprites.ki, camera: game.camera(),
      };
    },
  };
}

boot();
