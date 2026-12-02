// Story layer: which map is loaded, story flags, triggers, dialogue, cutscene scripts and warps.
// Everything it plays is read from the staged scene.json files (ROM tables and bytecode); this file only
// knows how the ROM runs them. Observed vs inferred behaviour: docs/DIALOGUE_AND_SCENES.md.
import { MAPS } from './assets.js';
import { Game, DIR, DIR_VEC } from './game.js';
import { DialogBox, Banner } from './dialog.js';
import { run, runNow } from './script.js';

const FADE = 31, SWAP = 31, SHOW = 49, LIT = 52, END = 82;   // warp timeline, frames since the door fired (observed)
const CAM_EASE = 18 / 256;
const PAN = 2.92 / 3;                                          // px per frame per unit of pan speed (observed at 3)
const ENTRY_HOLD = { hold_down_once: 'down', hold_up_once: 'up', hold_left_once: 'left', hold_right_once: 'right' };
const PRESS_FACING = { press_a_down: 0, press_a_up: 1, press_a_left: 2, press_a_right: 3 };
const KEY = ['down', 'up', 'left', 'right'];

// Proposed entry points (the ROM has one long story; these drop the player next to each scripted scene).
const BASE = [0, 1, 2, 8];
export const STARTS = {
  arrival: { label: 'Arrival in the forest', map: 'z2a6', at: [280, 284], facing: 0, flags: [...BASE, 11, 12], fade: true },
  phone: { label: 'Phone call at home', map: 'z2a20', at: [120, 330], facing: 1, flags: [...BASE, 10], fade: true },
  goku: { label: 'Goku returns (go inside)', map: 'z2a1', at: [612, 564], facing: 1, flags: [...BASE, 11, 12, 24, 28], fade: true },
  free: { label: 'Forest, no story', map: 'z2a6', at: [280, 284], facing: 0, flags: [...BASE, 11, 12, 28], fade: false },
};

const inside = ([x1, y1, x2, y2], p) => p.x >= x1 && p.x < x2 && p.y >= y1 && p.y < y2;

function hasWarp(x) {
  if (Array.isArray(x)) return (x[1] === 'call' && (x[2] === 38 || x[2] === 39)) || x.some(hasWarp);
  return !!x && typeof x === 'object' && Object.values(x).some(hasWarp);
}

const PEACEFUL = new Set(['z2a20', 'z2a21']);      // no punching or ki inside houses (observed)

export class World {
  constructor(A, start = 'arrival') {
    this.A = A;
    this.start = STARTS[start] ? start : 'arrival';
    const s = STARTS[this.start];
    this.flags = new Set(s.flags);
    this.ever = new Set([...s.flags, 59, 60]);
    this.dialog = null; this.banner = null; this.black = 0;
    this.notices = [];
    this.job = null;
    this.nameIndex = null;
    this.frame = 0;
    this.host = { call: (n, args) => this.call(n, args) };
    this.enter(s.map, { x: s.at[0], y: s.at[1], facing: s.facing });
    if (s.fade) { this.black = 1; this.job = this.fadeIn(false); } else this.nameIndex = this.mapName();
  }

  mapName() {
    const i = this.game.M.scene.map_name_index;
    return i >= 0x8000000 ? 203 : i;      // one record holds a pointer; the game shows name 203 there (observed)
  }

  // ---- map loading -------------------------------------------------------------------------------
  enter(name, player) {
    this.mapId = name;
    const M = this.A.maps[name];
    this.game = new Game({ truth: this.A.truth, M, player });
    this.camReturn = false;
    for (const s of M.scene.sprites) {
      const sprite = this.A.sprites[`s${String(s.sprite).padStart(3, '0')}`];
      if (s.type === 'enemy' || !sprite || !this.test(s.condition)) continue;
      if (s.type === 'npc') this.game.addCharacter(s.sprite, s.pos[0], s.pos[1], { dialog: s.dialog });
      else this.game.addCharacter(s.sprite, s.pos[0], s.pos[1], { animal: true, flies: s.sprite === 25 });
    }
    const defs = [...M.scene.triggers, ...(M.scene.variant_maps[0]?.doors ?? [])];
    this.triggers = defs.map(def => ({ def, enabled: false, fired: false, inside: false }));
    if (M.scene.entry_script) runNow(M.scene.entry_script, this.host);
    this.reload();
  }

  // ROM ReloadMap: no fade, nothing moves; trigger conditions are looked at again (inferred scope).
  reload() { for (const t of this.triggers) t.enabled = this.test(t.def.condition); }

  test(c) {
    if (!c) return true;
    if (c.script) return !!runNow(c.script, this.host);
    const set = this.flags.has(c.flag);
    if (c.test === 'set') return set;
    return c.test === 'not_set' ? !set : this.ever.has(c.flag) && !set;
  }

  // ---- one frame ---------------------------------------------------------------------------------
  step(input) {
    this.frame++;
    this.input = input;
    this.live = false;                    // true when this frame ran normal gameplay
    if (this.banner) { this.banner.step(); if (this.banner.done) this.banner = null; }
    if (!this.job && input.aPressed) this.job = this.interact();
    if (this.job) {
      this.game.freeze();
      if (this.job.next().done) { this.job = null; if (this.game.cam) this.camReturn = true; }
    } else {
      this.game.step(PEACEFUL.has(this.mapId) ? { ...input, aPressed: false, bPressed: false } : input);
      this.live = true;
      this.job = this.touch(input);
    }
    if (this.camReturn) this.easeCamera();
  }

  easeCamera() {
    const g = this.game, c = g.cam;
    if (!c) { this.camReturn = false; return; }
    g.cam = null;
    const [tx, ty] = g.camera();
    c.x += (tx - c.x) * CAM_EASE; c.y += (ty - c.y) * CAM_EASE;
    if (Math.abs(tx - c.x) < 1 && Math.abs(ty - c.y) < 1) this.camReturn = false; else g.cam = c;
  }

  // A button: talk first, then the A-press triggers. Returns a job or null (then A attacks).
  interact() {
    const g = this.game, p = g.player;
    if (p.state !== 'idle' && p.state !== 'walk') return null;
    const [vx, vy] = DIR_VEC[p.facing], x = p.x + vx * 12, y = p.y - 8 + vy * 12;   // reach is inferred
    const npc = g.npcs.find(n => n.dialog && Math.abs(n.x - x) < 16 && Math.abs(n.y - 8 - y) < 16);
    if (npc) {
      npc.facing = p.facing ^ 1;
      return this.play(npc.dialog, { x: p.x - npc.x, y: p.y - npc.y }, npc);
    }
    for (const t of this.triggers) {
      const { def } = t;
      if (!t.enabled || !inside(def.rect, p)) continue;
      if (def.activation !== 'press_a' && PRESS_FACING[def.activation] !== p.facing) continue;
      if (def.type === 'save') { this.notice('Saving is not part of this prototype.'); return this.idle(); }
      return this.fire(t);
    }
    return null;
  }

  *idle() { this.game.rest(this.game.player); }

  // Triggers that fire by standing or moving somewhere.
  touch(input) {
    const p = this.game.player;
    if (p.state === 'hit') return null;
    let job = null;
    for (const t of this.triggers) {
      const { def } = t, now = inside(def.rect, p);
      if (now && job) continue;                 // looked at again after the running event
      const entered = now && !t.inside;
      t.inside = now;
      if (!now || !t.enabled || t.fired) continue;
      if (def.type === 'door' || def.type === 'edge') {
        if (!input[KEY[def.facing]]) { t.inside = false; continue; }
        const target = MAPS[`${def.zone}:${def.area}`];
        if (target) job = this.warp(def, target);
        else if (entered) this.notice('That way leads outside this prototype.');
      } else if (def.activation === 'touch_once' || (ENTRY_HOLD[def.activation] && input[ENTRY_HOLD[def.activation]])) {
        t.fired = true;
        job = this.fire(t);
      } else if (def.activation === 'step_in' && entered) job = this.fire(t);
    }
    return job;
  }

  fire({ def }) {
    if (hasWarp(def.dialog ?? def.script)) { this.notice('This part of the story leads outside this prototype.'); return this.idle(); }
    if (def.type === 'script') return this.playScript(def.script);
    if (def.type === 'dialog') return this.play(def.dialog, { x: -1, y: -1 });
    return null;
  }

  notice(text) { this.notices.push(text); }

  // ---- jobs: generators, one step per frame --------------------------------------------------------
  *playScript(script) {
    yield* run(script, this.host);
  }

  *play(dialog, dir, npc = null) {
    this.game.rest(this.game.player);
    // Two empty frames separate boxes. Script commands run after the first one and add their own time (observed).
    let owed = false;
    for (let id = npc?.talk ?? 0; id !== null && id !== undefined;) {
      const s = dialog.slots[id];
      if (!s) break;
      if (s.end) { if (npc) npc.talk = s.next_talk_slot ?? npc.talk; break; }
      const value = s.script ? yield* run(s.script, this.host) : undefined;
      if (s.mode === 0) { id = value ?? s.next; continue; }
      if (owed) yield;
      owed = true;
      yield* this.say(s, dir, s.mode >= 3 ? s.text.replace(/%[sd]/, value) : s.text);
      id = s.next;
    }
    if (owed) yield;
  }

  *say(slot, dir, text) {
    const { font, meta, images } = this.A.ui, who = slot.character;
    const portrait = who === 0 ? null : who < 8 ? meta.active_portrait : who;
    this.banner?.close();
    const box = this.dialog = new DialogBox({
      font, text, speaker: who, dir, boxY: slot.format?.box_y, center: !!slot.format?.center,
      portrait: images[`portrait${portrait}`] ? portrait : null,
    });
    for (;;) {
      box.step(this.input);
      if (box.done) break;
      yield;
    }
    this.dialog = null;
    yield;
  }

  *warp(def, target) {
    const p0 = this.game.player;
    const to = def.type === 'edge'
      ? { x: p0.x + def.arrival[0] - def.rect[0], y: p0.y + def.arrival[1] - def.rect[1] }
      : { x: def.arrival[0], y: def.arrival[1] };
    const [vx, vy] = DIR_VEC[def.facing];
    this.walkPose(p0, def.facing);
    for (let t = 1; t <= FADE; t++) {
      this.black = Math.min(1, t / FADE);
      p0.x += vx / 2; p0.y += vy / 2;
      p0.anim.step();
      if (t < SWAP) yield;
    }
    this.enter(target, { ...to, facing: def.facing, hp: p0.hp, ep: p0.ep });
    this.game.playerVisible = false;
    for (let t = SWAP; t < SHOW; t++) yield;
    this.game.playerVisible = true;
    yield* this.fadeIn(true);
  }

  *fadeIn(walk) {
    const p = this.game.player, [vx, vy] = DIR_VEC[p.facing];
    this.black = 1;
    if (walk) this.walkPose(p, p.facing);
    for (let t = SHOW; t <= END; t++) {
      if (t >= LIT) this.black = Math.max(0, 1 - (t - LIT + 1) / FADE);
      if (t === LIT) this.showName();
      if (walk && t > SHOW && t < END) { p.x += vx / 2; p.y += vy / 2; p.anim.step(); }
      if (t < END) yield;
    }
    this.black = 0;
    this.game.rest(p);
  }

  showName() {
    const name = this.mapName();
    if (name !== this.nameIndex && this.A.ui.banner.files[name]) this.banner = new Banner(name, this.A.ui.banner);
    this.nameIndex = name;
  }

  // ---- script calls --------------------------------------------------------------------------------
  // Entity ids in scripts: 0 is the player, anything else is a sprite number.
  entity(id) {
    return id === 0 ? this.game.player : this.game.npcs.findLast(n => n.sprite === id);
  }

  walkPose(e, facing) {
    e.scripted = true;
    e.facing = facing;
    const n = e === this.game.player ? this.A.truth.gohan.walk.frames : 4;
    e.anim.set(e === this.game.player ? this.A.truth.gohan.groups.walk : 1, Array(n).fill(8));
  }

  call(n, a) {
    const g = this.game, p = g.player;
    switch (n) {
      case 4: case 11: case 21: return 0;
      case 13: return p.hp;
      case 14: return p.maxHp;
      case 15: return p.ep;
      case 16: return p.maxEp;
      case 17: return Math.floor(g.rng() * Math.max(1, a[0]));
      case 19: return +this.flags.has(a[0]);
      case 20: return +!this.flags.has(a[0]);
      case 22: return 1;
      case 27: this.flags.add(a[0]); this.ever.add(a[0]); return undefined;
      case 28: this.flags.delete(a[0]); return undefined;
      case 30: g.hiddenProps.add(a[0]); return undefined;
      case 31: return this.pan(...a);
      case 33: this.camReturn = true; return undefined;
      case 51: g.addCharacter(a[0], a[1], a[2], { spawned: true }); return undefined;
      case 52: g.npcs = g.npcs.filter(e => e !== this.entity(a[0])); return undefined;
      case 53: return this.moveTo(this.entity(a[0]), a[1], a[2], 1);
      case 54: return this.moveTo(this.entity(a[0]), a[1], a[2], 2);    // flight speed is a placeholder
      case 55: return this.face(this.entity(a[0]), a[1]);
      case 57: return this.gesture(this.entity(a[0]), a[1]);
      case 62: { const e = this.entity(a[0]); if (e) { e.x = a[1]; e.y = a[2]; } return undefined; }
      case 69: return this.wait(a[0]);
      case 71: g.walk.openRect(...a); return undefined;
      case 74: this.reload(); return undefined;
      case 75: return 'GOHAN';
      case 38: case 39: throw new Error('story warp outside the prototype');
      // Audio, palettes, HUD and control locks: nothing to do here.
      default: return undefined;
    }
  }

  *wait(n) { for (let i = 0; i < n; i++) yield; }

  *face(e, facing) {
    if (e) e.facing = facing;
    yield; yield;
  }

  // Walk, turn and gesture all cost one frame more than the movement itself (observed against mGBA).
  // 4 frames x 16, then idle; the script waits (observed).
  *gesture(e, group) {
    if (!e) return;
    e.scripted = true;
    e.anim.done = true;
    e.anim.set(group, [16, 16, 16, 16], false);
    for (let i = 0; i < 64; i++) { yield; e.anim.step(); }
    this.game.rest(e);
    yield;
  }

  // Straight moves at `speed` px per frame and axis, through anything (observed for walking).
  *moveTo(e, x, y, speed) {
    if (!e) return;
    const turn = () => {
      const dx = x - e.x, dy = y - e.y;
      this.walkPose(e, Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? DIR.RIGHT : DIR.LEFT) : (dy > 0 ? DIR.DOWN : DIR.UP));
    };
    if (e.x !== x || e.y !== y) turn();        // one frame in the walking pose before the first step (observed)
    yield;
    while (e.x !== x || e.y !== y) {
      turn();
      e.anim.step();
      e.x += Math.sign(x - e.x) * Math.min(speed, Math.abs(x - e.x));
      e.y += Math.sign(y - e.y) * Math.min(speed, Math.abs(y - e.y));
      if (e.x === x && e.y === y) this.game.rest(e);
      yield;
    }
  }

  // Moves the camera's top-left corner, clamped to the map.
  *pan(x, y, speed) {
    const g = this.game, [cx, cy] = g.camera();
    this.camReturn = false;
    const tx = Math.max(0, Math.min(x, g.map.width - 240)), ty = Math.max(0, Math.min(y, g.map.height - 160));
    const c = g.cam = { x: cx, y: cy };
    for (;;) {
      const d = Math.hypot(tx - c.x, ty - c.y), v = speed * PAN;
      if (d <= v) { c.x = tx; c.y = ty; yield; return; }
      c.x += (tx - c.x) / d * v; c.y += (ty - c.y) / d * v;
      yield;
    }
  }
}
