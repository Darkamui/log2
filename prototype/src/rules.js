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
