// Deterministic 60 Hz simulation shared by the original and remastered renderers.
// Coordinates are GBA world pixels (x right, y down). Entities store their sprite *anchor*:
// a frame is drawn at anchor + (descriptor x, descriptor y) — verified against OAM.
// Constants come from data/runtime_truth.json; values marked placeholder there are not ROM-true.

export const DIR = { DOWN: 0, UP: 1, LEFT: 2, RIGHT: 3 };
const DIR_VEC = [[0, 1], [0, -1], [-1, 0], [1, 0]];

// Foot probe relative to the anchor (16-px-wide body starts at the anchor x).
const FOOT = { x0: 3, x1: 12, y: 5 };

export class Bitmask {
  // 256x256 bits, one per 8x8 cell, word[8*ty + (tx>>5)] bit (tx & 31); set = open.
  constructor(buffer) { this.words = new Uint32Array(buffer); }
  open(px, py) {
    const tx = Math.floor(px / 8), ty = Math.floor(py / 8);
    if (tx < 0 || ty < 0 || tx > 255 || ty > 255) return false;
    return ((this.words[8 * ty + (tx >> 5)] >>> (tx & 31)) & 1) === 1;
  }
}

function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class Anim {
  constructor() { this.group = 0; this.frame = 0; this.tick = 0; this.ticks = [8]; this.loop = true; this.done = false; }
  set(group, ticks, loop = true) {
    if (this.group === group && this.loop === loop && !this.done) return;
    this.group = group; this.ticks = ticks; this.loop = loop; this.frame = 0; this.tick = 0; this.done = false;
  }
  step() {
    if (this.done) return;
    if (++this.tick >= this.ticks[this.frame % this.ticks.length]) {
      this.tick = 0;
      this.frame++;
      if (this.frame >= this.ticks.length) {
        if (this.loop) this.frame = 0; else { this.frame = this.ticks.length - 1; this.done = true; }
      }
    }
  }
}

export class Game {
  constructor({ truth, map, walk, shots, seed = 439 }) {
    this.truth = truth; this.map = map; this.walk = walk; this.shots = shots;
    this.rng = makeRng(seed);
    this.frame = 0;
    this.events = [];
    const g = truth.gohan;
    this.player = {
      kind: 'gohan', x: g.spawn_anchor[0], y: g.spawn_anchor[1], facing: DIR.DOWN, anim: new Anim(),
      state: 'idle', timer: 0, hp: 10, maxHp: 10, flash: 0, kx: 0, ky: 0, moving: false,
    };
    this.wolves = truth.wolf.spawns.map(([x, y], i) => this.makeWolf(x, y, i));
    this.projectiles = [];
    this.animPhase = 0;
  }

  makeWolf(x, y, id) {
    return {
      kind: 'wolf', id, x, y, spawn: [x, y], facing: DIR.DOWN, anim: new Anim(), state: 'idle',
      timer: 30 + Math.floor(this.rng() * 30), hp: this.truth.wolf.hp.value, flash: 0, kx: 0, ky: 0,
      alpha: 1, bit: false,
    };
  }

  canStand(x, y) {
    return this.walk.open(x + FOOT.x0, y + FOOT.y) && this.walk.open(x + FOOT.x1, y + FOOT.y);
  }

  tryMove(e, dx, dy) {
    let moved = false;
    if (dx && this.canStand(e.x + dx, e.y)) { e.x += dx; moved = true; }
    if (dy && this.canStand(e.x, e.y + dy)) { e.y += dy; moved = true; }
    return moved;
  }

  // input: {up, down, left, right, a, b, aPressed, bPressed}
  step(input) {
    this.frame++;
    this.events.length = 0;
    const ft = this.truth.animated_tiles.frames_per_phase;
    this.animPhase = Math.floor(this.frame / ft) % this.truth.animated_tiles.phases;
    this.stepPlayer(input);
    for (const w of this.wolves) this.stepWolf(w);
    this.stepProjectiles();
  }

  stepPlayer(inp) {
    const p = this.player, g = this.truth.gohan, G = g.groups;
    if (p.flash > 0) p.flash--;
    if (p.state === 'hit') {
      this.tryMove(p, p.kx, p.ky);
      if (--p.timer <= 0) p.state = 'idle';
      p.anim.set(G.idle, [8]);
      p.anim.step();
      return;
    }
    if (p.state === 'attack' || p.state === 'ki') {
      p.anim.step();
      p.timer++;
      if (p.state === 'attack' && p.timer === 6) this.meleeHit(p);
      if (p.state === 'ki' && p.timer === 8) this.spawnKi(p);
      if (p.anim.done) p.state = 'idle';
      else return;
    }
    if (inp.aPressed) {
      p.state = 'attack'; p.timer = 0; p.anim.set(G.attack, g.attack.ticks, false);
      this.events.push({ type: 'attack', x: p.x, y: p.y });
      return;
    }
    if (inp.bPressed) {
      p.state = 'ki'; p.timer = 0; p.anim.set(G.ki, g.ki.ticks, false);
      this.events.push({ type: 'charge', x: p.x, y: p.y });
      return;
    }
    let dx = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
    let dy = (inp.down ? 1 : 0) - (inp.up ? 1 : 0);
    if (dx || dy) {
      // Most recent axis wins facing; vertical preferred when both held (GBA convention, inferred).
      if (dy) p.facing = dy > 0 ? DIR.DOWN : DIR.UP;
      else p.facing = dx > 0 ? DIR.RIGHT : DIR.LEFT;
      if (dx && !dy) p.facing = dx > 0 ? DIR.RIGHT : DIR.LEFT;
      const v = g.walk.speed_px_per_frame;
      p.moving = this.tryMove(p, dx * v, dy * v) || true;
      p.anim.set(G.walk, Array(g.walk.frames).fill(g.walk.ticks_per_frame));
      p.state = 'walk';
    } else {
      p.state = 'idle';
      p.anim.set(G.idle, [8]);
    }
    p.anim.step();
  }

  hitbox(e, reach) {
    const [vx, vy] = DIR_VEC[e.facing];
    const cx = e.x + 8 + vx * reach, cy = e.y - 4 + vy * reach;
    return { cx, cy };
  }

  meleeHit(p) {
    const { cx, cy } = this.hitbox(p, 14);
    for (const w of this.wolves) {
      if (w.state === 'dead') continue;
      if (Math.abs(w.x + 8 - cx) < 16 && Math.abs(w.y - 4 - cy) < 14) this.damageWolf(w, 1, p);
    }
  }

  spawnKi(p) {
    const [vx, vy] = DIR_VEC[p.facing];
    this.projectiles.push({ x: p.x + 8 + vx * 10, y: p.y - 6 + vy * 10, vx: vx * 3, vy: vy * 3, life: 70, id: this.frame });
    this.events.push({ type: 'ki', x: p.x, y: p.y });
  }

  stepProjectiles() {
    for (const s of this.projectiles) {
      s.x += s.vx; s.y += s.vy; s.life--;
      // Projectile mask: set bit lets shots through (sampled at the shot's ground position).
      if (!this.shots.open(s.x, s.y + 6)) { s.life = 0; this.events.push({ type: 'burst', x: s.x, y: s.y }); }
      for (const w of this.wolves) {
        if (s.life > 0 && w.state !== 'dead' && Math.abs(w.x + 8 - s.x) < 12 && Math.abs(w.y - 6 - s.y) < 12) {
          this.damageWolf(w, 2, { x: s.x - 8 - s.vx * 4, y: s.y - s.vy * 4 });
          s.life = 0;
          this.events.push({ type: 'burst', x: s.x, y: s.y });
        }
      }
    }
    this.projectiles = this.projectiles.filter(s => s.life > 0);
  }

  damageWolf(w, amount, from) {
    w.hp -= amount;
    w.flash = 12;
    const d = Math.hypot(w.x - from.x, w.y - from.y) || 1;
    w.kx = (w.x - from.x) / d * 2; w.ky = (w.y - from.y) / d * 2;
    w.state = w.hp <= 0 ? 'dying' : 'hurt';
    w.timer = w.hp <= 0 ? 40 : 12;
    this.events.push({ type: 'hit', x: w.x, y: w.y });
  }

  faceToward(e, tx, ty) {
    const dx = tx - e.x, dy = ty - e.y;
    e.facing = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? DIR.RIGHT : DIR.LEFT) : (dy > 0 ? DIR.DOWN : DIR.UP);
  }

  stepWolf(w) {
    const t = this.truth.wolf, G = t.groups, p = this.player;
    const walkTicks = [8, 8, 8, 8];
    if (w.flash > 0) w.flash--;
    const dx = p.x - w.x, dy = p.y - w.y, dist = Math.hypot(dx, dy);
    switch (w.state) {
      case 'dead':
        if (--w.timer <= 0) Object.assign(w, this.makeWolf(w.spawn[0], w.spawn[1], w.id), { alpha: 0 });
        return;
      case 'dying':
        this.tryMove(w, w.kx, w.ky); w.kx *= 0.85; w.ky *= 0.85;
        w.alpha = Math.max(0, w.timer / 40);
        if (--w.timer <= 0) { w.state = 'dead'; w.timer = 360; w.alpha = 0; }
        return;
      case 'hurt':
        this.tryMove(w, w.kx, w.ky);
        if (--w.timer <= 0) { w.state = 'retreat'; w.timer = t.cycle.retreat_frames; }
        break;
      case 'idle':
        w.alpha = Math.min(1, w.alpha + 0.05);
        w.anim.set(G.idle, [8]);
        if (dist < 110) this.faceToward(w, p.x, p.y);
        if (--w.timer <= 0 && dist < 110) w.state = 'approach';
        else if (w.timer <= 0) w.timer = 30;
        break;
      case 'approach': {
        this.faceToward(w, p.x, p.y);
        w.anim.set(G.walk, walkTicks);
        const v = t.walk.speed_px_per_frame;
        if (!this.tryMove(w, (dx / dist) * v, (dy / dist) * v) || dist > 150) { w.state = 'idle'; w.timer = 40; }
        if (dist < 18) { w.state = 'bite'; w.timer = 0; w.bit = false; w.anim.set(G.bite, t.bite.ticks, false); }
        break;
      }
      case 'bite':
        w.timer++;
        if (w.timer === 8 && !w.bit && dist < 24 && p.state !== 'hit') {
          w.bit = true;
          p.hp = Math.max(0, p.hp - 1);
          p.flash = 20; p.state = 'hit'; p.timer = 14;
          const d = dist || 1;
          p.kx = (dx / d) * 0.75; p.ky = (dy / d) * 0.75;
          this.events.push({ type: 'bitten', x: p.x, y: p.y });
          if (p.hp === 0) { p.hp = p.maxHp; this.events.push({ type: 'recover' }); }
        }
        if (w.anim.done) { w.state = 'retreat'; w.timer = t.cycle.retreat_frames; }
        break;
      case 'retreat': {
        // Backs away while still facing the player (observed).
        this.faceToward(w, p.x, p.y);
        w.anim.set(G.walk, walkTicks);
        const v = t.cycle.retreat_px / t.cycle.retreat_frames;
        this.tryMove(w, (-dx / (dist || 1)) * v, (-dy / (dist || 1)) * v);
        if (--w.timer <= 0) {
          w.state = 'idle';
          const [lo, hi] = t.cycle.idle_frames;
          w.timer = lo + Math.floor(this.rng() * (hi - lo));
        }
        break;
      }
    }
    w.anim.step();
  }

  camera(viewW = 240, viewH = 160) {
    const p = this.player;
    const cx = Math.min(Math.max(p.x + 8 - viewW / 2, 0), this.map.width - viewW);
    const cy = Math.min(Math.max(p.y - viewH / 2, 0), this.map.height - viewH);
    return [Math.round(cx), Math.round(cy)];
  }

  // Sprites in draw order (back to front by anchor y), for both renderers.
  actors() {
    const list = [this.player, ...this.wolves.filter(w => w.state !== 'dead')];
    return list.sort((a, b) => a.y - b.y);
  }
}
