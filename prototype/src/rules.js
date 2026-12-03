// Number rules of the game: levels, experience, damage. Decompiled facts, docs/GAME_TABLES.md.
export const MAX_LEVEL = 50;
export const UNIT = 256;                      // party values are stored in 1/256 steps
const STAT_CAP = 100 * UNIT;

// exp table: 50 numbers, experience needed for level 1, 2, ...
export function level(table, exp) {
  let i = table.length - 1;
  while (i > 0 && table[i] > exp) i--;
  return i + 1;
}

export const expForLevel = (table, lv) => table[Math.max(1, Math.min(table.length, lv)) - 1];

// What a defeated enemy worth `worth` gives: never less than 1/128 of the current level, never more than half of it.
export function expGain(table, exp, worth) {
  if (worth <= 5) return worth;
  const lv = level(table, exp);
  if (lv >= table.length) return 0;
  const span = table[lv] - table[lv - 1], lo = span >> 7, hi = span >> 1;
  return worth < lo ? lo : Math.min(worth, hi);
}

// Adds to a stored party value.
export const addStat = (value, whole) => Math.min(STAT_CAP, value + whole * UNIT);

// Raises a party member by n levels. growth: {str, pow, end} as [lowest, highest] gain per level. Returns the gain in whole points.
export function levelUp(c, growth, n, rng) {
  const gained = {};
  for (const k of ['str', 'pow', 'end']) {
    const [lo, hi] = growth[k], before = c[k];
    c[k] = Math.min(STAT_CAP, before + n * lo + Math.floor(rng() * n * (hi - lo + 1)));
    gained[k] = (c[k] >> 8) - (before >> 8);
  }
  for (let i = 0; i < n; i++) {
    c.hp = c.maxHp += c.maxHp * (0xE14 + Math.floor(rng() * 0x51F)) >> 16;
    c.ep = c.maxEp += 2 + Math.floor(rng() * 3);
  }
  return gained;
}

// Script: at least this level (never lowered).
export function setLevel(state, slot, target, rng) {
  const c = state.party[slot], n = Math.min(MAX_LEVEL, target) - level(state.exp, c.exp);
  if (n <= 0) return;
  state.gained = levelUp(c, state.growth[slot], n, rng);
  c.exp = expForLevel(state.exp, target);
}

// Experience for the one who is played; returns the number of levels gained.
export function gainExp(state, amount, rng) {
  const c = state.hero, before = level(state.exp, c.exp);
  c.exp = Math.max(c.exp, Math.min(expForLevel(state.exp, MAX_LEVEL), c.exp + amount));
  const n = level(state.exp, c.exp) - before;
  if (n > 0) state.gained = levelUp(c, state.growth[state.active], n, rng);
  return n;
}

// attack: {ki, power (1024 = 1.0)}; from: {str, pow} and to: {end, phys, ki} in whole points; phys/ki 128 = normal.
// share: multiplier of this hit, 1024 = 1.0. rng(): 0..1. Returns {amount, crit}.
export function damage(attack, from, to, rng, share = 1024) {
  let power = attack.power, crit = false;
  const stat = attack.ki ? from.pow : from.str, taken = attack.ki ? to.ki : to.phys;
  if (!attack.ki && rng() * 65536 < from.str * 0xA4) { crit = true; power *= 2; }
  const p = power * (128 - to.end) >> 7;
  const s = (((26 * stat - 701) * stat + 0x1C3A2) * stat) >> 8;
  const r = Math.floor(rng() * 26) + 256;
  let d = Math.floor(s * (r * p >> 8) / 262144);
  d = Math.floor(d * share / 1024);
  return { amount: Math.floor(d * taken / 128), crit };
}
