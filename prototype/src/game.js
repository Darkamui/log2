// Deterministic 60 Hz simulation shared by the original and remastered renderers.
// Coordinates are GBA world pixels (x right, y down). Entities store their sprite *anchor*:
// a frame is drawn at anchor + (descriptor x, descriptor y) — verified against OAM.
// Constants come from data/runtime_truth.json (A6: HP/EP, damage, hit/knockback timing and the ki
// projectile are harness-measured); values marked placeholder or inferred there are not ROM-proven.

export const DIR = { DOWN: 0, UP: 1, LEFT: 2, RIGHT: 3 };
export const DIR_VEC = [[0, 1], [0, -1], [-1, 0], [1, 0]];

// Enemy stat record -> behaviour (docs/RUNTIME_Z2A6.md).
const STAT_KIND = { 17: 'wolf', 53: 'snake' };

// Foot probe of enemies, relative to the anchor (16-px-wide body starts at the anchor x): a guess.
const FOOT = { x0: 3, x1: 12, y: 5 };
// The player's wall body, anchor to anchor + (16, 8), upper bounds exclusive (measured against walls and rocks).
const BODY = { w: 16, h: 8 };
const SLIDE = 5;                                  // how far a blocked step looks sideways for a way round a corner (ours)
const ROCK_HANDLER = 0x800f9a3, BOULDER_HANDLER = 0x800f9c7;   // the second kind talks when it breaks
const PUNCH_X = 14, PUNCH_Y = 10, PUNCH_SLACK = 5; // where a punch lands on a rock: matches the measured reach
const HOP = 22;                                   // frames a dropped item takes to land (ours)

export class Bitmask {
  // 256x256 bits, one per 8x8 cell, word[8*ty + (tx>>5)] bit (tx & 31); set = open.
  constructor(buffer) { this.words = new Uint32Array(buffer); }
  // Opens every cell touched by a pixel rectangle (upper bounds exclusive).
  openRect(x1, y1, x2, y2) {
    for (let ty = y1 >> 3; ty < Math.ceil(y2 / 8); ty++) {
      for (let tx = x1 >> 3; tx < Math.ceil(x2 / 8); tx++) this.words[8 * ty + (tx >> 5)] |= 1 << (tx & 31);
    }
  }
  closeRect(x1, y1, x2, y2) {
    for (let ty = y1 >> 3; ty < Math.ceil(y2 / 8); ty++) {
      for (let tx = x1 >> 3; tx < Math.ceil(x2 / 8); tx++) this.words[8 * ty + (tx >> 5)] &= ~(1 << (tx & 31));
    }
  }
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

// Uniform pick from an observed damage set, e.g. [8, 9] (the ROM formula is not decoded).
function roll(rng, values) { return values[Math.floor(rng() * values.length)]; }

export class Game {
  // M: MapAsset. player: {x, y, facing, hero?}; hero holds life and ki: {hp, maxHp, ep, maxEp}. The story layer (world.js) adds NPCs and animals.
  constructor({ truth, M, player, seed = 439, view = [240, 160] }) {
    this.view = view;                               // ki shots end outside this much of the map
    this.truth = truth; this.M = M; this.map = M.meta;
    this.walk = new Bitmask(M.walk.slice(0)); this.shots = new Bitmask(M.shots.slice(0));
    this.rng = makeRng(seed);
    this.frame = 0;
    this.events = [];
    const g = truth.gohan;
    this.hero = player.hero ?? { hp: g.stats.hp, maxHp: g.stats.hp, ep: g.stats.ep, maxEp: g.stats.ep };
    this.player = {
      kind: player.kind ?? 'gohan', x: player.x, y: player.y, facing: player.facing ?? DIR.DOWN, anim: new Anim(),
      state: 'idle', timer: 0, flash: 0, kx: 0, ky: 0, moving: false,
    };
    for (const k of ['hp', 'maxHp', 'ep', 'maxEp']) {
      Object.defineProperty(this.player, k, { enumerable: true, get: () => this.hero[k], set: v => { this.hero[k] = v; } });
    }
    const spawn = kind => M.scene.sprites.filter(s => s.type === 'enemy' && STAT_KIND[s.stat] === kind)
      .map((s, i) => this.makeEnemy(kind, s.pos[0], s.pos[1], i));
    this.wolves = spawn('wolf');
    this.snakes = spawn('snake');
    this.npcs = [];           // talkable or scripted characters
    this.animals = [];        // ambient wanderers, no collision
    this.hiddenProps = new Set();
    this.layersOff = new Set();   // map layers a script switched off
    this.cam = null;          // scripted camera: top-left of the 240x160 view
    this.playerVisible = true;
    this.clock = 0;           // drives the animated tiles; also runs while the story has control
    this.projectiles = [];
    // Breakable rocks: their sprite's lower half blocks. They hold items until they break.
    this.rocks = (M.scene.items ?? []).filter(i => [ROCK_HANDLER, BOULDER_HANDLER].includes(Number(i.handler))).map(item => {
      const prop = M.props.find(p => p.index === item.item_index);
      return prop && { item, prop: prop.index, x: prop.x, y: prop.y + prop.h / 2, w: prop.w, h: prop.h / 2, hits: item.count };
    }).filter(Boolean);
    this.drops = [];                                // items lying on the ground
    this.canBreak = () => true;                     // set by the story layer, which also fills a broken rock
    this.onBreak = () => {};
  }

  get enemies() { return [...this.wolves, ...this.snakes]; }

  makeEnemy(kind, x, y, id) {
    return {
      kind, id, x, y, spawn: [x, y], facing: DIR.DOWN, anim: new Anim(), state: 'idle',
      timer: 30 + Math.floor(this.rng() * 30), hp: this.truth[kind].hp.value, flash: 0, kx: 0, ky: 0,
      alpha: 1, bit: false,
    };
  }

  // Characters block each other (inferred), unless the mover already overlaps one.
  onCharacter(x, y) {
    return this.npcs.some(n => !n.ghost && y + FOOT.y >= n.y - 8 && y + FOOT.y < n.y + 8
      && x + FOOT.x1 >= n.x && x + FOOT.x0 < n.x + 16);
  }

  // Is a pixel rectangle (upper bounds exclusive) clear of rocks, and for a whole body also of walls?
  clearOfRocks(x1, y1, x2, y2) { return !this.rocks.some(r => x2 > r.x && x1 < r.x + r.w && y2 > r.y && y1 < r.y + r.h); }

  bodyFree(x, y) {
    const x2 = x + BODY.w, y2 = y + BODY.h;
    for (let ty = Math.floor(y / 8); ty < y2 / 8; ty++) {
      for (let tx = Math.floor(x / 8); tx < x2 / 8; tx++) if (!this.walk.open(tx * 8, ty * 8)) return false;
    }
    return this.clearOfRocks(x, y, x2, y2);
  }

  canStand(x, y, from = null) {
    // The player has a full body. Standing inside a wall (after a scene) it uses the feet only, so nobody gets stuck.
    const body = from !== null && from === this.player && this.bodyFree(from.x, from.y);
    const feet = (a, b) => [a + FOOT.x0, b + FOOT.y, a + FOOT.x1 + 1, b + FOOT.y + 1];
    if (body ? !this.bodyFree(x, y) : !this.walk.open(x + FOOT.x0, y + FOOT.y) || !this.walk.open(x + FOOT.x1, y + FOOT.y)) return false;
    if (!body && !this.clearOfRocks(...feet(x, y)) && (from === null || this.clearOfRocks(...feet(from.x, from.y)))) return false;
    return !this.npcs.length || !this.onCharacter(x, y) || (from !== null && this.onCharacter(from.x, from.y));
  }

  tryMove(e, dx, dy) {
    let moved = false;
    if (dx && this.canStand(e.x + dx, e.y, e)) { e.x += dx; moved = true; }
    if (dy && this.canStand(e.x, e.y + dy, e)) { e.y += dy; moved = true; }
    return moved;
  }

  // The player's step: up to the wall exactly, and round corners that only just stick out.
  walkPlayer(dx, dy) {
    const p = this.player;
    if (this.tryMove(p, dx, dy)) return true;
    for (const [axis, d] of [['x', dx], ['y', dy]]) {
      if (!d) continue;
      const edge = d > 0 ? Math.ceil(p[axis]) : Math.floor(p[axis]);
      const at = axis === 'x' ? [edge, p.y] : [p.x, edge];
      if (edge !== p[axis] && Math.abs(edge - p[axis]) <= Math.abs(d) && this.canStand(...at, p)) { p[axis] = edge; return true; }
    }
    if (dx && dy) return false;
    const [sx, sy] = dx ? [0, 1] : [1, 0];
    for (let k = 1; k <= SLIDE; k++) {
      for (const s of [1, -1]) {
        if (this.canStand(p.x + sx * s * k + dx, p.y + sy * s * k + dy, p) && this.canStand(p.x + sx * s, p.y + sy * s, p)) {
          return this.tryMove(p, sx * s, sy * s);
        }
      }
    }
    return false;
  }

  // input: {up, down, left, right, a, b, aPressed, bPressed}
  step(input) {
    this.frame++;
    this.events.length = 0;
    this.tick();
    this.stepPlayer(input);
    for (const w of this.wolves) this.stepWolf(w);
    for (const s of this.snakes) this.stepSnake(s);
    for (const n of this.npcs) if (n.plan) this.stepPlan(n);
    for (const n of this.animals) this.stepPlan(n);
    this.stepProjectiles();
    this.stepDrops();
  }

  // What keeps moving while dialogue or a story script has control: animated tiles and NPC blinking.
  tick() {
    this.clock++;
    for (const n of this.npcs) {
      if (n.flash > 0) n.flash--;
      if (!n.scripted) n.anim.step();
    }
  }

  // Frozen frame: no input, no enemies; events of the last live frame must not be replayed.
  freeze() {
    this.events.length = 0;
    for (const n of this.npcs) if (n.plan && !n.scripted && n.anim.group === 1) this.rest(n);
    this.tick();
  }

  addCharacter(sprite, x, y, extra = {}) {
    this.nextId = (this.nextId ?? 0) + 1;
    const n = {
      kind: `s${String(sprite).padStart(3, '0')}`, sprite, id: `-${this.nextId}`, x, y, facing: DIR.DOWN,
      anim: new Anim(), alpha: 1, flash: 0, state: 'npc', ...extra,
    };
    this.rest(n);
    if (n.plan?.length) Object.assign(n, { home: [x, y], leg: 0, pause: 10 + Math.floor(this.rng() * 40), turn: 0, timer: null });
    else n.plan = null;
    (n.animal ? this.animals : this.npcs).push(n);
    return n;
  }

  // Standing pose. NPCs blink: idle frame 1 for about 12 frames (observed; the interval is a placeholder).
  rest(e) {
    e.scripted = false;
    if (e === this.player) { e.state = 'idle'; e.anim.set(this.truth.gohan.groups.idle, [8]); return; }
    e.anim = new Anim();
    e.anim.ticks = [90 + Math.floor(this.rng() * 120), 12];
  }

  // Ambient animals: straight 24-px legs at 0.75 px/frame with pauses of 6-50 frames (observed on
  // sprites 120 and 25). Which way they turn is random in the ROM too, so only the style is reproduced.
  // The list of things a character does over and over (scene data).
  stepPlan(n) {
    if (n.animal) n.anim.step();
    if (n.scripted || !n.plan) return;
    const [what, ...a] = n.plan[n.turn], next = () => { n.timer = null; n.turn = (n.turn + 1) % n.plan.length; };
    switch (what) {
      case 'face':
      case 'wait':
        n.timer ??= what === 'face' ? a[1] : a[0];
        if (what === 'face') n.facing = a[0];
        if (--n.timer <= 0) next();
        break;
      case 'walkTo':
      case 'walkToAnimated': {
        const [x, y, v] = a, dx = x - n.x, dy = y - n.y, step = Math.min(v / 256, Math.hypot(dx, dy));
        if (!step) { this.rest(n); next(); break; }
        this.faceToward(n, x, y);
        const d = Math.hypot(dx, dy), nx = n.x + dx / d * step, ny = n.y + dy / d * step;
        if (!n.animal && this.meetsPlayer(nx, ny)) { this.rest(n); break; }
        n.x = nx; n.y = ny;
        this.walking(n);
        break;
      }
      default: if (/^wander|0x800d093/.test(what)) this.wander(n, a[0] / 256, a[1]);
    }
  }

  walking(n) { if (n.anim.group !== 1) n.anim.set(1, [8, 8, 8, 8]); }

  meetsPlayer(x, y) {
    const p = this.player;
    return this.playerVisible && Math.abs(p.x - x) < 14 && Math.abs(p.y - y) < 10 && Math.hypot(p.x - x, p.y - y) < 16;
  }

  wander(n, speed, area) {
    const [vx, vy] = DIR_VEC[n.facing];
    if (n.leg > 0) {
      if (!n.animal && this.meetsPlayer(n.x + vx * speed, n.y + vy * speed)) { this.rest(n); return; }
      if (!n.animal) this.walking(n);
      n.x += vx * speed; n.y += vy * speed;
      if (--n.leg === 0) { n.pause = this.rng() < 0.5 ? 1 : 6 + Math.floor(this.rng() * 44); if (n.pause > 1) this.rest(n); }
      return;
    }
    if (--n.pause > 0) return;
    if (this.rng() < 0.5) n.facing = Math.floor(this.rng() * 4);
    const [dx, dy] = DIR_VEC[n.facing];
    const tx = n.x + dx * 24, ty = n.y + dy * 24;
    const near = area ? tx >= area[0] && tx <= area[2] && ty >= area[1] && ty <= area[3]
      : Math.abs(tx - n.home[0]) <= 72 && Math.abs(ty - n.home[1]) <= 72;
    const clear = n.flies || [8, 16, 24].every(k => this.walk.open(n.x + dx * k + 8, n.y + dy * k + 4));
    if (!near || !clear) { n.facing = Math.floor(this.rng() * 4); n.pause = 6; this.rest(n); return; }
    n.leg = Math.round(24 / speed);
    this.walking(n);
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
      if (p.state === 'ki' && p.timer === g.ki_projectile.spawn_frame_after_press) this.spawnKi(p);
      if (p.anim.done && (p.state !== 'ki' || p.timer >= g.ki_projectile.spawn_frame_after_press)) p.state = 'idle';
      else return;
    }
    if (inp.aPressed) {
      p.state = 'attack'; p.timer = 0; p.anim.set(G.attack, g.attack.ticks, false);
      this.events.push({ type: 'attack', x: p.x, y: p.y });
      return;
    }
    if (inp.bPressed && p.ep < g.ki.ep_cost) this.events.push({ type: 'noKi', x: p.x, y: p.y });
    if (inp.bPressed && p.ep >= g.ki.ep_cost) {   // no ki pose at 0 EP (observed)
      p.ep -= g.ki.ep_cost;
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
      this.walkPlayer(dx * v, dy * v);
      p.moving = true;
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

  alive(e) { return e.state !== 'dead' && e.state !== 'dying'; }

  meleeHit(p) {
    const { cx, cy } = this.hitbox(p, 14);
    for (const w of this.enemies) {
      if (!this.alive(w)) continue;
      if (Math.abs(w.x + 8 - cx) < 16 && Math.abs(w.y - 4 - cy) < 14) {
        this.damageEnemy(w, roll(this.rng, this.truth.gohan.attack.damage_vs_wolf), p);
      }
    }
    const [vx, vy] = DIR_VEC[p.facing], x = p.x + 8 + vx * PUNCH_X, y = p.y + 4 + vy * PUNCH_Y, s = PUNCH_SLACK;
    this.hitRock(this.rocks.find(o => x + s > o.x && x - s < o.x + o.w && y + s > o.y && y - s < o.y + o.h));
  }

  // Each punch takes one of the rock's hits (observed). Ki shots do nothing to rocks (observed).
  hitRock(r) {
    if (!r || !this.canBreak(r)) return;
    const at = { x: r.x + r.w / 2 - 8, y: r.y + r.h / 2 };
    if (--r.hits > 0) { this.events.push({ type: 'rockHit', ...at }); return; }
    this.rocks = this.rocks.filter(o => o !== r);
    this.hiddenProps.add(r.prop);
    this.events.push({ type: 'rockBreak', ...at });
    this.onBreak(r);
  }

  // An item pops out of a rock and lands beside its neighbours. id: entry of the item table.
  drop(id, rock) {
    const n = this.drops.filter(d => d.rock === rock).length, to = [0, -12, 12, -24, 24][n % 5] / HOP;
    this.drops.push({ kind: 'item', item: id, id: `${rock.prop}-${n}-${this.frame}`, rock, x: rock.x + rock.w / 2 - 8, y: rock.y, to, age: 0 });
  }

  stepDrops() {
    const p = this.player;
    for (const d of this.drops) {
      if (d.placed) continue;                        // taken with A, see world.js
      if (++d.age <= HOP) { d.x += d.to; d.y += 6 / HOP; continue; }
      if (p.x + BODY.w > d.x && p.x < d.x + 16 && p.y + BODY.h > d.y - 2 && p.y < d.y + 10) {
        d.taken = true;
        this.events.push({ type: 'pickup', item: d.item, x: d.x, y: d.y });
      }
    }
    this.drops = this.drops.filter(d => !d.taken);
  }

  spawnKi(p) {
    const k = this.truth.gohan.ki_projectile;
    const [vx, vy] = DIR_VEC[p.facing];
    const [ox, oy] = k.spawn_center_from_anchor[this.truth.gohan.facing[p.facing]];
    this.projectiles.push({
      x: p.x + ox, y: p.y + oy, vx: vx * k.speed_px_per_frame, vy: vy * k.speed_px_per_frame,
      facing: p.facing, age: 0, hold: 0, id: this.frame, dead: false,
    });
    this.events.push({ type: 'ki', x: p.x, y: p.y });
  }

  // Image index of a shot for the ki sprite (observed order 0,1,2,3,2 at 8 frames each; then
  // assumed to repeat). Frozen while the shot is held after hitting a wall.
  kiImage(s) {
    const k = this.truth.gohan.ki_projectile, order = k.anim_order;
    return order[Math.floor(s.age / k.anim_ticks) % order.length];
  }

  stepProjectiles() {
    const k = this.truth.gohan.ki_projectile;
    const [vw, vh] = this.view, [cx, cy] = this.camera(vw, vh);
    for (const s of this.projectiles) {
      if (s.shown) continue;                       // only part of a scene
      if (s.hold > 0) { if (--s.hold <= 0) s.dead = true; continue; }
      s.x += s.vx; s.y += s.vy; s.age++;
      // Gone once the 16x16 picture is fully outside the view (observed for 3 facings on the GBA).
      if (s.x + 8 <= cx || s.x - 8 >= cx + vw || s.y + 8 <= cy || s.y - 8 >= cy + vh) { s.dead = true; continue; }
      // Projectile mask: set bit lets shots through (sampled at the shot's ground position).
      if (!this.shots.open(s.x, s.y + 6)) {
        s.hold = k.on_block_hold_frames;
        this.events.push({ type: 'burst', x: s.x, y: s.y });
        continue;
      }
      const boulder = this.rocks.find(r => r.item.dialog && s.x > r.x && s.x < r.x + r.w && s.y + 6 > r.y - r.h && s.y + 6 < r.y + r.h);
      if (boulder) {
        s.dead = true;
        this.events.push({ type: 'burst', x: s.x, y: s.y });
        this.hitRock(boulder);
        continue;
      }
      for (const w of this.enemies) {
        if (!s.dead && this.alive(w) && Math.abs(w.x + 8 - s.x) < 12 && Math.abs(w.y - 6 - s.y) < 12) {
          this.damageEnemy(w, roll(this.rng, this.truth.gohan.ki.damage_vs_wolf), { x: s.x - 8 - s.vx * 4, y: s.y - s.vy * 4 });
          s.dead = true;
          this.events.push({ type: 'burst', x: s.x, y: s.y });
        }
      }
    }
    this.projectiles = this.projectiles.filter(s => !s.dead);
  }

  damageEnemy(w, amount, from) {
    const hurt = this.truth.wolf.hurt;   // 32-frame KnockbackSlide (observed on wolves; assumed for snakes)
    w.hp = Math.max(0, w.hp - amount);
    w.flash = 12;
    const d = Math.hypot(w.x - from.x, w.y - from.y) || 1;
    w.kx = (w.x - from.x) / d * hurt.knockback_px_per_frame; w.ky = (w.y - from.y) / d * hurt.knockback_px_per_frame;
    w.state = w.hp <= 0 ? 'dying' : 'hurt';
    w.timer = w.hp <= 0 ? 40 : hurt.frames;
    this.events.push({ type: 'hit', x: w.x, y: w.y, amount, kind: w.kind, id: w.id, dead: w.hp <= 0 });
  }

  // Enemy contact damage. The player is unhittable for the whole hit reaction (inferred from +0x162).
  hitPlayer(e, values, dx, dy, dist) {
    const p = this.player, h = this.truth.gohan.hit;
    if (p.state === 'hit') return false;
    const amount = roll(this.rng, values);
    p.hp = Math.max(0, p.hp - amount);
    p.flash = 20; p.state = 'hit'; p.timer = h.frames;
    const d = dist || 1;
    p.kx = (dx / d) * h.knockback_px_per_frame; p.ky = (dy / d) * h.knockback_px_per_frame;
    this.events.push({ type: 'bitten', x: p.x, y: p.y, amount });
    // The ROM plays the death group and goes to game over; the prototype refills instead.
    if (p.hp === 0) { p.hp = p.maxHp; p.ep = p.maxEp; this.events.push({ type: 'recover' }); }
    return true;
  }

  faceToward(e, tx, ty) {
    const dx = tx - e.x, dy = ty - e.y;
    e.facing = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? DIR.RIGHT : DIR.LEFT) : (dy > 0 ? DIR.DOWN : DIR.UP);
  }

  // Shared hurt / dying / dead handling. Returns true when the enemy's turn is used up.
  stepDowned(w) {
    if (w.flash > 0) w.flash--;
    switch (w.state) {
      case 'dead':
        if (--w.timer <= 0) Object.assign(w, this.makeEnemy(w.kind, w.spawn[0], w.spawn[1], w.id), { alpha: 0 });
        return true;
      case 'dying':
        this.tryMove(w, w.kx, w.ky);
        w.alpha = Math.max(0, w.timer / 40);
        if (--w.timer <= 0) { w.state = 'dead'; w.timer = 360; w.alpha = 0; }
        return true;
      case 'hurt':
        this.tryMove(w, w.kx, w.ky);
        w.anim.set(this.truth[w.kind].groups.idle, [8]);
        if (--w.timer <= 0) { w.state = w.kind === 'wolf' ? 'retreat' : 'idle'; w.timer = this.truth.wolf.cycle.retreat_frames; }
        w.anim.step();
        return true;
    }
    return false;
  }

  stepWolf(w) {
    const t = this.truth.wolf, G = t.groups, p = this.player;
    const walkTicks = [8, 8, 8, 8];
    if (this.stepDowned(w)) return;
    const dx = p.x - w.x, dy = p.y - w.y, dist = Math.hypot(dx, dy);
    switch (w.state) {
      case 'idle':
        w.alpha = Math.min(1, w.alpha + 0.05);
        w.anim.set(G.idle, [8]);
        if (dist < t.ai.spot_px) this.faceToward(w, p.x, p.y);
        if (--w.timer <= 0 && dist < t.ai.spot_px) w.state = 'approach';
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
        if (w.timer === 8) this.events.push({ type: 'lunge', x: w.x, y: w.y });
        if (w.timer === 8 && !w.bit && dist < 24) w.bit = this.hitPlayer(w, t.bite.damage_vs_gohan, dx, dy, dist);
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

  // Snake: ROM AI states 8-10 — idle until the player is within 72 px, chase at 179/256 px/frame,
  // strike in melee range (group 6, 4x4 ticks), rest ~32 frames, chase again (observed).
  // Strike reach and the contact frame are inferred (same as the wolf's).
  stepSnake(s) {
    const t = this.truth.snake, G = t.groups, p = this.player;
    if (this.stepDowned(s)) return;
    const dx = p.x - s.x, dy = p.y - s.y, dist = Math.hypot(dx, dy);
    switch (s.state) {
      case 'idle':
      case 'retreat':
        s.state = 'idle';
        s.alpha = Math.min(1, s.alpha + 0.05);
        s.anim.set(G.idle, [8]);
        if (dist < t.ai.spot_px) s.state = 'approach';
        break;
      case 'approach':
        this.faceToward(s, p.x, p.y);
        s.anim.set(G.walk, [8, 8, 8, 8]);
        if (dist > t.ai.spot_px * 2) { s.state = 'idle'; break; }
        this.tryMove(s, (dx / (dist || 1)) * t.ai.speed_chase, (dy / (dist || 1)) * t.ai.speed_chase);
        if (dist < 18) { s.state = 'bite'; s.timer = 0; s.bit = false; s.anim.set(G.strike, t.strike.ticks, false); }
        break;
      case 'bite':
        s.timer++;
        if (s.timer === 8) this.events.push({ type: 'lunge', x: s.x, y: s.y });
        if (s.timer === 8 && !s.bit && dist < 24) s.bit = this.hitPlayer(s, t.strike.damage_vs_gohan, dx, dy, dist);
        if (s.anim.done) { s.state = 'rest'; s.timer = t.ai.strike_rest_frames; s.anim.set(G.idle, [8]); }
        break;
      case 'rest':
        if (--s.timer <= 0) s.state = 'approach';
        break;
    }
    s.anim.step();
  }

  // Centre of the view: the player, or the scripted camera.
  focus() {
    return this.cam ? [this.cam.x + 120, this.cam.y + 80] : [this.player.x + 8, this.player.y];
  }

  camera(viewW = 240, viewH = 160) {
    const [fx, fy] = this.focus();
    const cx = Math.max(0, Math.min(fx - viewW / 2, this.map.width - viewW));
    const cy = Math.max(0, Math.min(fy - viewH / 2, this.map.height - viewH));
    return [Math.round(cx), Math.round(cy)];
  }

  // Props (doors, rocks, signs) still standing, drawn with the sprites.
  props() { return this.M.props.filter(p => !this.hiddenProps.has(p.index)); }

  // Sprites in draw order (back to front by anchor y), for both renderers.
  actors() {
    const list = [...this.enemies.filter(w => w.state !== 'dead'), ...this.npcs, ...this.animals];
    if (this.playerVisible) list.push(this.player);
    return list.sort((a, b) => a.y - b.y);
  }
}
