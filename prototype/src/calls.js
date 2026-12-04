// What the calls of the ROM's scene scripts do (numbers: docs/DIALOGUE_AND_SCENES.md). A call returns a value, nothing,
// or a generator when it takes time. "ours": the look or the time is not measured.
import { spriteKey } from './assets.js';
import { DIR, DIR_VEC } from './game.js';
import { HEROES } from './state.js';
import { gainExp, setLevel } from './rules.js';

export const FADE = { out: 64, in: 16 };                       // map changes by script (decompiled)
const SHOT = 1966 / 65536;                                     // px per frame per unit of shot speed (decompiled)
const FLY = 512 / 256;                                          // px per frame (decompiled)
const TOUCH_WAIT = 64;                                         // ours

export function call(w, n, a) {
  const g = w.game, s = w.state, e = w.entity(a[0]);
  // A command for a character: at once, or queued while a batch is being collected.
  const act = it => {
    if (!w.batch) return it;
    if (!w.batch.has(e)) w.batch.set(e, []);
    w.batch.get(e).push(it);
    return undefined;
  };
  switch (n) {
    // ---- questions
    case 4: case 5: return 0;
    case 8: return g.M.scene.zone;
    case 9: return g.M.scene.area;
    case 11: return s.active;
    case 12: case 75: return HEROES[s.active].toUpperCase();
    case 13: return s.hero.hp;
    case 14: return s.hero.maxHp;
    case 15: return s.hero.ep;
    case 16: return s.hero.maxEp;
    case 17: return Math.floor(g.rng() * Math.max(1, a[0]));
    case 18: return +(g.rng() * 100 < a[0]);                    // presumed
    case 19: return +w.flags.has(a[0]);
    case 20: return +!w.flags.has(a[0]);
    case 21: return (w.bag[a[0]] ?? 0) + g.drops.filter(d => !d.placed && d.item === a[0]).length;
    case 22: return s.level(a[0]);
    case 23: return +!!(s.party[a[0]]?.flags & (4 << a[1]));
    case 88: return 0;
    case 126: return s.display().flags & 1;
    case 131: return s.gained.end;
    case 132: return s.gained.pow;
    case 133: return s.gained.str;
    case 143: return e ? Math.round(e.x) << 16 | (Math.round(e.y) & 0xFFFF) : 0;

    // ---- story, party, things
    case 27: w.flags.add(a[0]); w.ever.add(a[0]); return undefined;
    case 28: w.flags.delete(a[0]); return undefined;
    case 26: w.store(a[0]); return undefined;
    case 76: w.lose(a[0], 1); return undefined;
    case 77: w.lose(a[0], a[1]); return undefined;
    case 70: case 115: s.active = a[0]; w.becomeHero(); return undefined;
    case 73: s.transform(a[0], a[1]); w.becomeHero(); return undefined;
    case 79: s.party[a[0]].flags |= 1; return undefined;
    case 91: s.party[a[0]].flags &= ~1; return undefined;
    case 80: s.party[a[0]].flags |= 2; return undefined;
    case 81: s.party[a[0]].flags &= ~2; return undefined;
    case 82: s.party[a[0]].flags |= 32; return undefined;
    case 83: case 128: s.party[a[0]].flags |= 4 << a[1]; return undefined;
    case 98: setLevel(s, a[0], a[1], g.rng); return undefined;
    case 139: gainExp(s, a[0], g.rng); return undefined;
    case 109: s.hero.hp = Math.min(s.hero.maxHp, a[1] || s.hero.maxHp); return undefined;
    case 110: s.hero.ep = Math.min(s.hero.maxEp, a[1] || s.hero.maxEp); return undefined;

    // ---- the map
    case 24: g.layersOff.add(a[0]); return undefined;
    case 25: g.layersOff.delete(a[0]); return undefined;
    case 30: g.hiddenProps.add(a[0]); return undefined;
    case 127: g.hiddenProps.delete(a[0]); return undefined;
    case 71: g.walk.openRect(...a); return undefined;
    case 72: g.walk.closeRect(...a); return undefined;
    case 117: g.shots.openRect(...a); return undefined;                 // the mask for ki shots (inferred)
    case 74: w.reload(); return undefined;
    case 87: case 92: if (w.broken) g.drop(a[0], w.broken); return undefined;
    case 34: w.restorable = true; return undefined;
    case 35: case 36: return w.travel(a, { cutscene: true, ...FADE });
    case 37: return w.restoreMap(FADE);
    case 38: return w.travel(a, FADE);
    case 39: return w.travel(a);

    // ---- picture and camera
    case 40: return w.fadeTo('0,0,0', a[0], 1);
    case 41: return w.fadeTo('0,0,0', a[0], 0);
    case 42: return w.fadeTo('255,255,255', a[0], 1);
    case 43: return w.fadeTo('255,255,255', a[0], 0);
    case 44: w.flash('255,255,255', a[0] || 16); return undefined;
    case 135: w.flash(a.slice(1, 4).map(v => (v > 31 ? v : v << 3)).join(), Math.max(1, a[4])); return undefined;
    case 134: w.shake(a[2]); return undefined;
    case 65: w.shake(a[0]); w.sound(43); return w.wait(a[1]);
    case 31: return w.pan(...a);
    case 32: return e ? w.pan(e.x + 8 - 120, e.y - 80, 3) : undefined;
    case 33: w.camReturn = true; return undefined;

    // ---- sound
    case 46: case 111: w.sound(a[0]); return undefined;
    case 112: w.sound(a[1]); return undefined;
    case 49: w.music = a[0]; return undefined;
    case 50: w.music = null; return undefined;

    // ---- characters
    case 51: {
      const sprite = a[0] > 0 && a[0] < 7 ? s.display(a[0] - 1).sprite : a[0];
      w.A.sprite(spriteKey(sprite));
      g.addCharacter(sprite, a[1], a[2], { spawned: true });
      return undefined;
    }
    case 52: case 104: w.remove(e); return undefined;
    case 53: return act(w.moveTo(e, a[1], a[2], 1));
    case 54: return act(fly(w, e, a[1], a[2]));
    case 144: return act(w.moveTo(e, a[1] >> 16, a[1] << 16 >> 16, 1));
    case 136: return act(w.moveTo(e, a[1], a[2], Math.max(0.25, Math.abs(a[3]) / 256 || 1)));
    case 89: { const o = w.entity(a[1]); return act(o ? w.moveTo(e, o.x + a[2], o.y + a[3], 1) : w.wait(0)); }
    case 55: return act(w.face(e, a[1]));
    case 56: return act(turnTo(e, w.entity(a[1])));                     // decompiled: 0x0800DF98
    case 57: return act(gesture(w, e, a[1]));
    case 121: pose(e, PICTURES[a[1]] ?? a[1], [16, 16, 16, 16], false); return undefined;
    case 140: pose(e, PICTURES[a[1]] ?? a[1], [60000], true); return undefined;
    case 58: return act(w.wait(a[1]));
    case 60: return act(touched(w, e));
    case 62: if (e) { e.x = a[1]; e.y = a[2]; } return undefined;
    case 95: if (e) e.flash = 20; return undefined;
    case 96: case 142: return act(shoot(w, e, w.entity(a[1]), a[2]));
    case 99: return act(shoot(w, e, { x: a[1], y: a[2] }, a[3]));
    case 137: return act(beam(w, e, a[1]));
    case 100: w.effect({ type: 'rockBreak', x: a[1], y: a[2] }); return undefined;
    case 63: w.batch = new Map(); return undefined;
    case 64: { const b = w.batch; w.batch = null; return b ? together(b) : undefined; }
    case 67: return w.confirm();
    case 68: case 69: return w.wait(a[0]);
    // Palettes, HUD and control locks, boss bars (we show our own), tiny tile effects: nothing to do here.
    default: return undefined;
  }
}

// Every character works through its own list, all lists at the same time.
function* together(batch) {
  let live = [...batch.values()].map(chain);
  while ((live = live.filter(l => !l.next().done)).length) yield;
}
function* chain(list) { for (const it of list) yield* it; }

function pose(e, group, ticks, loop) {
  if (!e) return;
  e.scripted = true;
  e.anim.done = true;
  e.anim.set(group, ticks, loop);
}

// Waits until a character reaches the player (inferred from its name; never for long).
function* touched(w, e) {
  const p = w.game.player;
  for (let t = 0; e && e !== p && t < TOUCH_WAIT; t++) {
    if (Math.abs(e.x - p.x) < 12 && Math.abs(e.y - p.y) < 10) return;
    yield;
  }
}

// The number in a script is a state of the character; some states show the pictures of another group (decompiled from
// the table of player states; that everyone else uses the same numbers is inferred).
const PICTURES = { 23: 9, 24: 9, 25: 10, 26: 19, 27: 19, 28: 19, 29: 2, 30: 18, 31: 2, 33: 3, 44: 5 };
const TICKS = { 2: [8, 8, 8, 8], 6: [4, 4, 4, 4], 7: [4, 4, 4, 4], 8: [4, 4, 4, 4], 10: [4, 4, 4, 4], 26: [24, 24, 24, 24], 28: [2, 2, 2, 2] };
// Going Super Saiyan: two frames of effort, then hair and eyes flicker. 23 fails and goes back again.
const CHANGE = { 9: 160, 23: 256, 24: 184 };

function* gesture(w, e, state) {
  if (!e) return;
  if (!CHANGE[state]) { yield* w.gesture(e, PICTURES[state] ?? state, TICKS[state]); return; }
  pose(e, 9, [60000], true);
  for (let t = 1; t < CHANGE[state]; t++) {
    const back = state === 23 && t > 224;
    e.anim.frame = back ? (256 - t) >> 4 : t < 32 ? t >> 4 : 2 + (t >> 4 & 1);
    e.aura = back ? null : { color: GOLD, power: Math.min(1, t / 40) };
    yield;
  }
  e.aura = null;
  w.game.rest(e);
  yield;
}

const GOLD = '#ffd24a', KI = '#a8d8ff';

// A glow while someone flies (ours; the game draws none).
function* fly(w, e, x, y) {
  if (!e) return;
  const sprite = e === w.game.player ? w.state.display().sprite : e.sprite;
  const gold = sprite === 54 || w.A.tables.display.some(d => d.sprite === sprite && d.flags & 1);
  e.aura = { color: gold ? GOLD : KI, power: 1 };
  yield* w.moveTo(e, x, y, FLY);
  e.aura = null;
}

function* turnTo(e, to) { if (e && to) face(e, to); }

function face(e, to) {
  const dx = to.x - e.x, dy = to.y - e.y;
  e.facing = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? DIR.RIGHT : DIR.LEFT) : (dy > 0 ? DIR.DOWN : DIR.UP);
}

// A ki ball that flies to a place. The script deals with what it does there.
function* shoot(w, e, to, speed) {
  if (!e || !to) return;
  face(e, to);
  pose(e, 5, [8, 16], false);
  for (let t = 0; t < 16; t++) { e.anim.step(); yield; }
  const [vx, vy] = DIR_VEC[e.facing], x = e.x + 8 + vx * 12, y = e.y - 8 + vy * 12;
  const dx = to.x + 8 - x, dy = to.y - 8 - y, steps = Math.ceil(Math.hypot(dx, dy) / Math.max(0.5, speed * SHOT)) || 1;
  const ball = { x, y, facing: e.facing, age: 0, hold: 0, id: `s${w.frame}`, vx: dx / steps, vy: dy / steps, shown: true };
  w.sound(6);
  w.game.projectiles.push(ball);
  for (let t = 0; t < steps; t++) {
    if (t === 16) w.game.rest(e);
    ball.x += ball.vx; ball.y += ball.vy; ball.age++;
    yield;
  }
  w.game.rest(e);
  w.game.projectiles = w.game.projectiles.filter(b => b !== ball);
  w.effect({ type: 'burst', x: ball.x, y: ball.y });
}

// A beam held for some frames (ours: a row of bursts).
function* beam(w, e, frames) {
  if (!e) return;
  pose(e, 18, [16, 16, 16, 60000], false);
  const [vx, vy] = DIR_VEC[e.facing];
  for (let t = 0; t < frames; t++) {
    e.anim.step();
    if (t > 40 && t % 6 === 0) w.effect({ type: 'burst', x: e.x + 8 + vx * (12 + (t * 5) % 90), y: e.y - 8 + vy * (12 + (t * 5) % 90) });
    yield;
  }
  w.game.rest(e);
}

