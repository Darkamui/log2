// Everything a save file remembers, and the three save slots. What happens on one map only (broken rocks, who said
// what, positions of people) is not part of it, as in the game.
import { level } from './rules.js';

const VERSION = 1, KEY = 'log2-save-';
export const SLOTS = [1, 2, 3];
export const HEROES = ['Gohan', 'Piccolo', 'Vegeta', 'Trunks', 'Goku', 'Hercule'];      // party slots
const ALWAYS = [59, 60];                         // flags that count as "was set once" from the start

export class State {
  // tables: tables.json. flags: story flags to begin with (checks only; a new game has none).
  constructor(tables, { flags = [], active = 0 } = {}) {
    this.party = tables.party.map(c => ({ ...c, abilities: [...c.abilities] }));
    this.active = active;
    this.flags = new Set(flags);
    this.ever = new Set([...flags, ...ALWAYS]);  // flags that were set at some time
    this.visited = new Set();                    // numbers of the maps seen
    this.bag = {};                               // item number -> how many
    this.globals = {};                           // numbers the scripts store for themselves
    this.frames = 0;                             // play time in game steps
    this.place = null;                           // {map, x, y, facing, name}: set when saving
    this.exp = tables.exp;
    this.growth = tables.growth;
    this.forms = tables.display;
    this.gained = { str: 0, pow: 0, end: 0 };    // by the last level-up
  }

  get hero() { return this.party[this.active]; }
  // How a party member looks now: {sprite, portrait, flags}.
  display(slot = this.active) { return this.forms[this.party[slot].display]; }
  transform(slot, sprite) {
    const i = this.forms.findIndex(d => d.sprite === sprite);
    if (i >= 0) this.party[slot].display = i;
  }
  level(slot = this.active) { return level(this.exp, this.party[slot].exp); }

  toJSON() {
    const { party, active, bag, globals, frames, place } = this;
    return { version: VERSION, party, active, bag, globals, frames, place, flags: [...this.flags], ever: [...this.ever], visited: [...this.visited] };
  }

  // Throws on a file this version cannot read.
  static from(tables, d) {
    if (d?.version !== VERSION || d.party?.length !== tables.party.length || !d.place?.map) throw new Error('unreadable save');
    const s = new State(tables, { flags: d.flags, active: d.active });
    s.party = d.party.map((c, i) => ({ ...s.party[i], ...c }));
    s.ever = new Set(d.ever);
    s.visited = new Set(d.visited);
    Object.assign(s, { bag: { ...d.bag }, globals: { ...d.globals }, frames: d.frames, place: { ...d.place } });
    return s;
  }
}

// Saves live in the browser on this computer. store: localStorage or anything like it.
export class Saves {
  constructor(tables, store) { this.tables = tables; this.store = store; }

  write(slot, state, date = new Date()) {
    this.store.setItem(KEY + slot, JSON.stringify({ ...state.toJSON(), date: date.toISOString() }));
  }

  // The state in a slot, or null when it is empty or damaged.
  read(slot) {
    try { return State.from(this.tables, JSON.parse(this.store.getItem(KEY + slot))); } catch { return null; }
  }

  remove(slot) { this.store.removeItem(KEY + slot); }

  // For the slot list: {slot, empty} or {slot, hero, level, place, frames, date}.
  info(slot) {
    const s = this.read(slot);
    if (!s) return { slot, empty: true, damaged: this.store.getItem(KEY + slot) !== null };
    const { date } = JSON.parse(this.store.getItem(KEY + slot));
    return { slot, empty: false, hero: HEROES[s.active], level: s.level(), place: s.place.name, frames: s.frames, date };
  }

  list() { return SLOTS.map(s => this.info(s)); }

  // Slot that was saved last, or null.
  latest() {
    const used = this.list().filter(i => !i.empty).sort((a, b) => b.date.localeCompare(a.date));
    return used[0]?.slot ?? null;
  }
}

export function playTime(frames) {
  const s = Math.floor(frames / 59.7275), two = n => String(n).padStart(2, '0');
  return `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}`;
}
