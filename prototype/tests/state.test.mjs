// Save files. Made-up party and story only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { State, Saves, playTime } from '../src/state.js';

const hero = { hp: 50, maxHp: 50, ep: 20, maxEp: 20, exp: 0, abilities: [1, 2, 3, 4] };
const tables = { exp: [0, 50, 150], party: Array(6).fill(hero) };
class Store {
  constructor() { this.d = new Map(); }
  getItem(k) { return this.d.get(k) ?? null; }
  setItem(k, v) { this.d.set(k, v); }
  removeItem(k) { this.d.delete(k); }
}
const place = { map: 'm1', x: 10, y: 20, facing: 1, name: 'Somewhere' };

test('a new state does not share its party with the tables', () => {
  const s = new State(tables);
  s.hero.hp = 1; s.hero.abilities[0] = 9;
  assert.equal(tables.party[0].hp, 50);
  assert.equal(new State(tables).hero.abilities[0], 1);
});

test('a save comes back the same', () => {
  const saves = new Saves(tables, new Store()), s = new State(tables, { flags: [3] });
  s.active = 3; s.hero.exp = 60; s.hero.hp = 7; s.flags.delete(3); s.flags.add(9); s.ever.add(9);
  s.visited.add(12); s.bag[17] = 2; s.globals[4] = 5; s.frames = 777; s.place = place;
  saves.write(2, s);
  const r = saves.read(2);
  assert.deepEqual(r.toJSON(), s.toJSON());
  assert.equal(r.hero.hp, 7);
  assert.equal(r.level(), 2);
  assert.ok(r.ever.has(3) && !r.flags.has(3));
});

test('slot list, latest save, empty and damaged files', () => {
  const store = new Store(), saves = new Saves(tables, store), s = new State(tables);
  assert.equal(saves.latest(), null);
  s.place = place; s.frames = 59.7275 * 3725;
  saves.write(3, s, new Date(1000)); saves.write(1, s, new Date(2000));
  store.setItem('log2-save-2', '{"version":99}');
  assert.equal(saves.latest(), 1);
  const [a, b, c] = saves.list();
  assert.deepEqual([a.hero, a.level, a.place, playTime(a.frames)], ['Gohan', 1, 'Somewhere', '1:02']);
  assert.deepEqual([b.empty, b.damaged], [true, true]);
  saves.remove(3);
  assert.equal(saves.read(3), null);
  assert.deepEqual([c.empty, saves.info(3).damaged], [false, false]);
});
