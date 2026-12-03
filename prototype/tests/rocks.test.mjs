// Walls, rocks, dropped items. Made-up maps only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, Bitmask } from '../src/game.js';
import { useBonus } from '../src/items.js';
import { eventSounds } from '../src/sounds.js';

const ROCK = '0x800f9a3', NONE = {};
const truth = { gohan: { stats: { hp: 85, ep: 20 }, groups: { idle: 0, walk: 1, attack: 2 }, walk: { speed_px_per_frame: 1.25, frames: 4, ticks_per_frame: 8 },
  attack: { ticks: [4, 4], damage_vs_wolf: [8] }, ki: { ep_cost: 5 }, ki_projectile: {}, facing: ['down', 'up', 'left', 'right'] } };

// A 320x320 open map. walls: pixel rectangles on the 8x8 grid. rocks: 32x32 sprites as [x, y, hits].
function game({ walls = [], rocks = [], at = [100, 100], facing = 0 } = {}) {
  const buf = new Uint32Array(2048), m = new Bitmask(buf.buffer);
  m.openRect(0, 0, 320, 320);
  for (const [x1, y1, x2, y2] of walls) {
    for (let y = y1; y < y2; y += 8) for (let x = x1; x < x2; x += 8) buf[y + (x >> 8)] &= ~(1 << (x >> 3 & 31));
  }
  const M = { walk: buf.buffer, shots: buf.buffer, meta: { width: 320, height: 320 }, scene: { sprites: [], items: rocks.map((r, i) => ({ item_index: i, handler: ROCK, count: r[2] })) },
    props: rocks.map(([x, y], index) => ({ index, x, y, w: 32, h: 32 })) };
  return new Game({ truth, M, player: { x: at[0], y: at[1], facing } });
}
const walk = (g, key, n) => { for (let i = 0; i < n; i++) g.step({ [key]: true }); };
const punch = g => {
  const got = [];
  for (let i = 0; i < 20; i++) { g.step(i ? NONE : { aPressed: true }); got.push(...g.events.map(e => e.type).filter(t => /rock/.test(t))); }
  return got;
};

test('a wall stops the 16x8 body exactly', () => {
  const g = game({ walls: [[160, 0, 168, 320]] });
  walk(g, 'right', 80);
  assert.equal(g.player.x, 144);
  const h = game({ walls: [[0, 40, 320, 48]] });
  walk(h, 'up', 80);
  assert.equal(h.player.y, 48);
});

test('a corner that sticks out a little is walked round', () => {
  const g = game({ walls: [[160, 104, 168, 112]], at: [100, 100] });   // overlaps the body by 4 px
  walk(g, 'right', 100);
  assert.ok(g.player.x > 168, `stuck at ${g.player.x}`);
  const h = game({ walls: [[160, 96, 168, 112]], at: [100, 96] });     // a real wall
  walk(h, 'right', 100);
  assert.equal(h.player.x, 144);
});

test('the lower half of a rock blocks, the upper half does not', () => {
  const g = game({ rocks: [[150, 80, 3]], at: [100, 100] });           // blocks 150..182 x 96..112
  walk(g, 'right', 80);
  assert.equal(g.player.x, 134);
  const h = game({ rocks: [[150, 80, 3]], at: [100, 84] });
  walk(h, 'right', 80);
  assert.ok(h.player.x > 182);
});

test('punches break a rock and free its place', () => {
  const g = game({ rocks: [[150, 80, 3]], at: [100, 100], facing: 3 });
  const broken = [];
  g.onBreak = r => broken.push(r.prop);
  assert.deepEqual(punch(g), []);                                      // too far away
  walk(g, 'right', 80);
  assert.deepEqual([punch(g), punch(g)], [['rockHit'], ['rockHit']]);
  assert.deepEqual(punch(g), ['rockBreak']);
  assert.deepEqual([broken, g.props().length], [[0], 0]);
  walk(g, 'right', 80);
  assert.ok(g.player.x > 182);
});

test('a gated rock takes no hits', () => {
  const g = game({ rocks: [[150, 80, 1]], at: [134, 100], facing: 3 });
  g.canBreak = () => false;
  assert.deepEqual(punch(g), []);
  assert.equal(g.rocks[0].hits, 1);
});

test('a dropped item lands, waits and is picked up by touch', () => {
  const g = game({ rocks: [[150, 80, 1]], at: [134, 100], facing: 3 });
  g.onBreak = r => { g.drop(12, r); g.drop(14, r); };
  const got = [], step = inp => { g.step(inp); for (const e of g.events) if (e.type === 'pickup') got.push(e.item); };
  step({ aPressed: true });
  for (let i = 0; i < 15; i++) step(NONE);
  assert.deepEqual([got, g.drops.length], [[], 2]);                    // still hopping
  for (let i = 0; i < 40; i++) step(NONE);
  assert.deepEqual([got, g.drops.map(d => d.item)], [[14], [12]]);      // the second one lands at the player's feet
  for (let i = 0; i < 40; i++) step({ right: true });
  assert.deepEqual([got, g.drops], [[14, 12], []]);
});

test('bonus items give a share of the maximum, others go into the bag', () => {
  const p = { hp: 10, maxHp: 85, ep: 19, maxEp: 20 };
  assert.deepEqual([useBonus(12, p), p.hp], [{ what: 'hp', amount: 17 }, 27]);
  assert.deepEqual([useBonus(16, p), p.ep], [{ what: 'ep', amount: 6 }, 20]);
  assert.equal(useBonus(0, p), null);
});

test('rocks and items have sounds', () => {
  assert.ok(eventSounds({ type: 'rockHit' }, () => 0).length === 1);
  assert.ok(eventSounds({ type: 'rockBreak' }, () => 0).includes(42));
  assert.deepEqual(eventSounds({ type: 'pickup' }), [16]);
});

test('ki shots end outside the view they were given', () => {
  const g = game();
  g.truth = { ...truth, gohan: { ...truth.gohan, ki_projectile: {} } };
  const shot = x => { g.projectiles = [{ x, y: 100, vx: 0, vy: 0, hold: 0, age: 0 }]; g.stepProjectiles(); return g.projectiles.length; };
  assert.equal(shot(250), 0);
  g.view = [320, 224];
  assert.equal(shot(250), 1);
});
