// Story layer: which map is loaded, story flags, triggers, dialogue, cutscene scripts and warps.
// Everything it plays is read from the staged scene.json files (ROM tables and bytecode); this file only
// knows how the ROM runs them. Observed vs inferred behaviour: docs/DIALOGUE_AND_SCENES.md.
import { spriteKey } from './assets.js';
import { Game, DIR, DIR_VEC } from './game.js';
import { DialogBox, Banner } from './dialog.js';
import { Speech } from './speech.js';
import { PLACES } from './labels.js';
import { run, runNow } from './script.js';
import { TEXT } from './sounds.js';
import { useBonus } from './items.js';
import { State } from './state.js';

// Warp timelines, frames since the door fired: the game's own (observed), and the quicker modern one. Both walk the
// player 16 px out of the door, so they end in the same state.
const WARP = {
  classic: { fade: 31, swap: 31, show: 49, lit: 52, end: 82, walk: 0.5 },
  modern: { fade: 18, swap: 20, show: 22, lit: 22, end: 39, walk: 1 },
};
const VIEW = [540, 224];                                       // the modern view outdoors at its widest
const SKIP_FADE = 12, SKIP_GUARD = 60000;                     // scene skip: black, run to the end, light again
const FAST = 3;                                                // scene steps per frame while fast-forwarding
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
  // modern: our own text panel and door timing; otherwise the frame-exact ones (?dev=1).
  // state: a loaded save to go on with instead of the start. save(state): writes the current save file.
  constructor(A, start = 'arrival', { modern = false, options = {}, state = null, save = null } = {}) {
    this.A = A;
    this.modern = modern;
    this.options = options;
    this.time = WARP[modern ? 'modern' : 'classic'];
    this.scene = null;                    // set while a conversation or scripted scene runs: {cinematic, npc}
    this.skipping = null;
    this.history = [];                    // every line shown: {name, text}
    this.place = null;                    // modern place title: {name, at}
    this.spoke = -99;
    this.start = STARTS[start] ? start : 'arrival';
    const s = STARTS[this.start];
    this.state = state ?? new State(A.tables, { flags: s.flags });
    this.save = save;
    this.dialog = null; this.banner = null; this.black = 0;
    this.notices = [];
    this.sounds = [];                     // sound numbers to play now, taken out by main.js
    this.music = null;                    // song number
    this.job = null;
    this.nameIndex = null;
    this.frame = 0;
    this.host = { call: (n, args) => this.call(n, args) };
    const at = state?.place ?? { map: s.map, x: s.at[0], y: s.at[1], facing: s.facing };
    this.enter(at.map, { x: at.x, y: at.y, facing: at.facing });
    if (state?.place || s.fade) { this.black = 1; this.job = this.fadeIn(false); } else this.nameIndex = this.mapName();
  }

  get flags() { return this.state.flags; }
  get ever() { return this.state.ever; }
  get bag() { return this.state.bag; }

  mapName() {
    const i = this.game.M.scene.map_name_index;
    return i >= 0x8000000 ? 203 : i;      // one record holds a pointer; the game shows name 203 there (observed)
  }

  // ---- map loading -------------------------------------------------------------------------------
  enter(name, player) {
    this.mapId = name;
    const M = this.A.maps[name];
    this.A.used(name);
    this.state.visited.add(M.scene.map_index);
    player.hero = this.state.hero;
    this.game = new Game({ truth: this.A.truth, M, player, view: this.modern ? VIEW : undefined });
    this.game.canBreak = rock => this.test(rock.item.condition);          // e.g. a level gate; looked at per hit (inferred)
    this.game.onBreak = rock => {
      this.broken = rock;                  // where op 92 puts its item
      if (rock.item.script) runNow(rock.item.script, this.host);
    };
    this.camReturn = false;
    for (const s of M.scene.sprites) {
      const sprite = this.A.sprites[spriteKey(s.sprite)];
      if (s.type === 'enemy' || !sprite || !this.test(s.condition)) continue;
      if (s.type === 'npc') this.game.addCharacter(s.sprite, s.pos[0], s.pos[1], { dialog: s.dialog });
      else this.game.addCharacter(s.sprite, s.pos[0], s.pos[1], { animal: true, flies: s.sprite === 25 });
    }
    const defs = [...M.scene.triggers, ...(M.scene.variant_maps[M.scene.variant]?.doors ?? [])];
    this.triggers = defs.map(def => ({ def, enabled: false, fired: false, inside: false }));
    this.music = M.scene.music ? runNow(M.scene.music, this.host) : M.scene.music_id;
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
    this.state.frames++;
    this.input = input;
    this.live = false;                    // true when this frame ran normal gameplay
    if (this.banner) { this.banner.step(); if (this.banner.done) this.banner = null; }
    if (!this.job && input.aPressed) this.job = this.interact();
    if (this.skipping) {
      this.game.freeze();
      if (this.skipping.next().done) this.skipping = null;
    } else if (this.job) {
      for (let n = this.modern && this.scene && input.b ? FAST : 1; n > 0 && this.job; n--) {
        this.game.freeze();
        if (this.job.next().done) this.endJob();
        this.input = { ...input, aPressed: false };
      }
    } else {
      this.game.step(PEACEFUL.has(this.mapId) ? { ...input, aPressed: false, bPressed: false } : input);
      this.live = true;
      for (const ev of this.game.events) if (ev.type === 'pickup') Object.assign(ev, useBonus(ev.item, this.game.player) ?? this.store(ev.item));
      this.job = this.touch(input);
    }
    if (this.camReturn) this.easeCamera();
  }

  store(id) { this.bag[id] = (this.bag[id] ?? 0) + 1; return { what: 'bag', amount: 1 }; }

  endJob() {
    this.job = this.scene = null;
    if (this.game.cam) this.camReturn = true;
  }

  // Runs the rest of the scene unseen. The same script runs to its end, so flags and places come out the same.
  skip() { if (this.modern && this.scene && this.job && !this.skipping) this.skipping = this.skipScene(); }

  *skipScene() {
    for (let t = 1; t <= SKIP_FADE; t++) { this.black = t / SKIP_FADE; yield; }
    this.instant = true;
    this.input = {};
    let n = 0;
    while (!this.job.next().done) {
      if (this.loading) { yield; continue; }
      if (++n > SKIP_GUARD) throw new Error('scene did not end');
    }
    this.instant = false;
    this.dialog = null;
    this.game.cam = null;
    this.camReturn = false;
    this.endJob();
    for (let t = SKIP_FADE - 1; t >= 0; t--) { this.black = t / SKIP_FADE; yield; }
  }

  easeCamera() {
    const g = this.game, c = g.cam;
    if (!c) { this.camReturn = false; return; }
    g.cam = null;
    const [tx, ty] = g.camera();
    c.x += (tx - c.x) * CAM_EASE; c.y += (ty - c.y) * CAM_EASE;
    if (Math.abs(tx - c.x) < 1 && Math.abs(ty - c.y) < 1) this.camReturn = false; else g.cam = c;
  }

  // What A would use now: talk first, then the A-press triggers. Changes nothing.
  target() {
    const g = this.game, p = g.player;
    if (p.state !== 'idle' && p.state !== 'walk') return null;
    const [vx, vy] = DIR_VEC[p.facing], x = p.x + vx * 12, y = p.y - 8 + vy * 12;   // reach is inferred
    const npc = g.npcs.find(n => n.dialog && Math.abs(n.x - x) < 16 && Math.abs(n.y - 8 - y) < 16);
    if (npc) return { npc };
    const trigger = this.triggers.find(({ def, enabled }) => enabled && inside(def.rect, p)
      && (def.activation === 'press_a' || PRESS_FACING[def.activation] === p.facing));
    return trigger ? { trigger } : null;
  }

  // Returns a job or null (then A attacks).
  interact() {
    const { npc, trigger } = this.target() ?? {}, p = this.game.player;
    if (npc) {
      npc.facing = p.facing ^ 1;
      this.scene = { cinematic: false, npc };
      return this.play(npc.dialog, { x: p.x - npc.x, y: p.y - npc.y }, npc);
    }
    if (!trigger) return null;
    if (trigger.def.type === 'save') return this.savePoint();
    return this.fire(trigger);
  }

  // Small prompt for the modern view: {x, y, label} in map pixels.
  hint() {
    if (this.job || this.skipping) return null;
    const t = this.target();
    if (!t) return null;
    if (t.npc) return { x: t.npc.x + 8, y: t.npc.y - 24, label: 'Talk' };
    const p = this.game.player;
    return { x: p.x + 8, y: p.y - 34, label: t.trigger.def.type === 'save' ? 'Save' : 'Look' };
  }

  // Nothing is healed (observed). Only this place, the party, flags and items are kept.
  *savePoint() {
    const { game: g, state } = this, p = g.player;
    state.place = { map: this.mapId, x: p.x, y: p.y, facing: p.facing, name: PLACES[this.mapName()] ?? '' };
    const kept = this.save ? this.save(state) : false;
    this.scene = { cinematic: false, npc: null };
    const text = kept ? 'Game saved!' : 'This run has no save file, so nothing was saved.';
    yield* this.play({ slots: { 0: { mode: 1, next: 1, character: 0, text, format: { center: true } }, 1: { end: true } } }, { x: -1, y: -1 });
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
        const target = this.layout(def.zone, def.area);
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
    if (def.type !== 'script' && def.type !== 'dialog') return null;
    this.scene = { cinematic: !/^press/.test(def.activation), npc: null };
    return def.type === 'script' ? this.playScript(def.script) : this.play(def.dialog, { x: -1, y: -1 });
  }

  sound(id) { if (!this.instant) this.sounds.push(id); }       // a skipped scene is silent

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
    if (this.modern) { yield* this.speak(who, portrait, text); return; }
    this.banner?.close();
    const box = this.dialog = new DialogBox({
      font, text, speaker: who, dir, boxY: slot.format?.box_y, center: !!slot.format?.center,
      portrait: images[`portrait${portrait}`] ? portrait : null,
    });
    for (;;) {
      const { phase } = box;
      box.step(this.input);
      if (phase === 'text' && box.phase !== 'text') this.sound(TEXT);
      if (box.done) break;
      yield;
    }
    this.dialog = null;
    yield;
  }

  *speak(speaker, portrait, text) {
    const speech = new Speech({
      text, speaker, portrait: this.A.ui.images[`portrait${portrait}`] ? portrait : null,
      speed: this.options.speed, follows: this.frame - this.spoke <= 8,
    });
    this.history.push({ name: speech.name, text: speech.pages.join(' ') });
    if (this.instant) return;
    this.dialog = speech;
    for (;;) {
      if (speech.step(this.input)) this.sound(TEXT);
      if (speech.done || this.instant) break;         // instant: the scene was skipped while this box was open
      yield;
    }
    this.spoke = this.frame;
    this.dialog = null;
    yield;
  }

  *warp(def, target) {
    const p0 = this.game.player, T = this.time;
    const to = def.type === 'edge'
      ? { x: p0.x + def.arrival[0] - def.rect[0], y: p0.y + def.arrival[1] - def.rect[1] }
      : { x: def.arrival[0], y: def.arrival[1] };
    const [vx, vy] = DIR_VEC[def.facing];
    this.walkPose(p0, def.facing);
    for (let t = 1; t <= T.swap; t++) {
      this.black = Math.min(1, t / T.fade);
      p0.x += vx * T.walk; p0.y += vy * T.walk;
      p0.anim.step();
      if (t < T.swap) yield;
    }
    yield* this.load(target);
    this.enter(target, { ...to, facing: def.facing });
    this.game.playerVisible = false;
    for (let t = T.swap; t < T.show; t++) yield;
    this.game.playerVisible = true;
    yield* this.fadeIn(true);
  }

  // Which layout of a place the story asks for now (the ROM's own script decides, when there are two).
  layout(zone, area) {
    const first = this.A.mapName(zone, area), pick = first && this.A.index[first].pick;
    return pick ? this.A.mapName(zone, area, runNow(pick, this.host) ?? 1) : first;
  }

  // Waits until a map is loaded.
  *load(name) {
    if (this.A.ready(name)) return;
    this.A.need(name).catch(() => {});
    this.loading = name;
    while (!this.A.ready(name)) {
      if (this.A.failed[name]) throw new Error(this.A.failed[name]);
      yield;
    }
    this.loading = null;
  }

  *fadeIn(walk) {
    const p = this.game.player, [vx, vy] = DIR_VEC[p.facing], T = this.time;
    this.black = 1;
    if (walk) this.walkPose(p, p.facing);
    for (let t = T.show; t <= T.end; t++) {
      if (t >= T.lit) this.black = Math.max(0, 1 - (t - T.lit + 1) / T.fade);
      if (t === T.lit) this.showName();
      if (walk && t > T.show && t < T.end) { p.x += vx * T.walk; p.y += vy * T.walk; p.anim.step(); }
      if (t < T.end) yield;
    }
    this.black = 0;
    this.game.rest(p);
  }

  showName() {
    const name = this.mapName();
    if (name !== this.nameIndex) {
      if (this.modern) this.place = PLACES[name] ? { name: PLACES[name], at: this.frame } : null;
      else if (this.A.ui.banner.files[name]) this.banner = new Banner(name, this.A.ui.banner);
    }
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
      case 22: return this.state.level(a[0]);
      case 27: this.flags.add(a[0]); this.ever.add(a[0]); return undefined;
      case 28: this.flags.delete(a[0]); return undefined;
      case 30: g.hiddenProps.add(a[0]); return undefined;
      case 31: return this.pan(...a);
      case 33: this.camReturn = true; return undefined;
      case 46: this.sound(a[0]); return undefined;
      case 49: this.music = a[0]; return undefined;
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
      case 92: if (this.broken) g.drop(a[0], this.broken); return undefined;
      case 117: g.shots.openRect(...a); return undefined;                 // the mask for ki shots (inferred)
      case 75: return 'GOHAN';
      case 38: case 39: throw new Error('story warp outside the prototype');
      // Palettes, HUD and control locks: nothing to do here.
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
