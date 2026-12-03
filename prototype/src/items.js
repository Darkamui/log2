// What picked-up items do. The numbers are entries of the game's item table (tools/extract_items.py).
// 11-13 give life, 14-16 ki, as a share of the maximum (observed for 10 and 20 %; 30 % is inferred).
export const PICKUP = 16;                                     // sound, observed
export const BONUS = {
  11: ['hp', 10], 12: ['hp', 20], 13: ['hp', 30],
  14: ['ep', 10], 15: ['ep', 20], 16: ['ep', 30],
};

// Takes a bonus item: it works at once. Returns {what, amount}, or null for an item that goes into the bag.
export function useBonus(id, p) {
  const b = BONUS[id];
  if (!b) return null;
  const [what, percent] = b, max = what === 'hp' ? p.maxHp : p.maxEp, gain = Math.floor(max * percent / 100);
  p[what] = Math.min(max, p[what] + gain);
  return { what, amount: gain };
}
