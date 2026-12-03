// Which sound belongs to what. The numbers are entries of the game's own sound table, as seen in the running game
// (docs/SOUND.md). Where the game uses one of several, the choice looks random.
import { PICKUP } from './items.js';

export const SWING = [37, 38], IMPACT = [34, 35, 36], SHOT = [13, 14];
export const DEATH = 32, NO_KI = 19, TEXT = 6, MENU_OPEN = 48, MENU_CLOSE = 49, ROCK = 42;
export const MENU = { open: MENU_OPEN, close: MENU_CLOSE, move: TEXT };   // the sound for moving in our menus: proposed

const EVENTS = {
  attack: () => [SWING],
  lunge: () => [SWING],
  ki: () => [SHOT],
  noKi: () => [[NO_KI]],
  hit: ev => (ev.dead ? [IMPACT, [DEATH]] : [IMPACT]),
  bitten: () => [IMPACT],
  rockHit: () => [IMPACT],
  rockBreak: () => [IMPACT, [ROCK]],
  pickup: () => [[PICKUP]],
};

// The sounds of one game event.
export function eventSounds(ev, random = Math.random) {
  return (EVENTS[ev.type]?.(ev) ?? []).map(list => list[Math.floor(random() * list.length)]);
}

// Left (-1) to right (1) for a map position, gently. The game itself plays everything in the middle: proposed.
export function pan(x, centre) { return Math.max(-0.6, Math.min(0.6, (x - centre) / 200)); }
