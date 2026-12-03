# Number tables of the game

## Status

`tools/extract_tables.py` reads the game's number tables from the owner's ROM into
`.build/prototype/assets/tables.json` (ignored, because it holds game text). `prototype/src/rules.js` holds the
formulas. Checked by hand against DBZKit's format notes (facts only, no code used) and the running game where noted.

## Use it

    python tools/extract_tables.py

## Where things are (US ROM, SHA-256 6e6c370c...)

| Table | Address | Records | Record |
|---|---|---|---|
| Party at game start | 0x081D9548 | 6 × 28 bytes | u16 hp, max hp, ep, max ep; u8 form, ability; u16 strength, power, endurance (1/256 points); u32 experience, flags; 4 × u8 abilities |
| Forms (sprite sets) | 0x081D967C | 22 × 20 | u8 flags, sprite, portrait, card, next form, form to fall back to, min/max frames, sprite of the change; +12 u32 multiplier |
| Experience per level | 0x081D9834 | 50 × u32 | experience needed for level 1, 2, ... |
| Abilities | 0x081D9900 | 14 × 16 | pointers, kept as hex |
| Enemy values | 0x086D56AC | 109 × 24 | u32 experience, hp, first behaviour; u8 strength, power, endurance, physical taken, ki taken (128 = normal); +20 what happens on defeat |
| Enemy behaviours | 0x086D5194 | 152 × 8 | pointers to two trees: every step, and when hit |
| Attacks | 0x086DB2CC | 16 × 8 | u8 is ki, id; +4 u32 power (1024 = 1.0) |
| Quests | 0x086D68DC | 43 × 16 | u32 priority, script "open", script "done", name |
| Maps | 0x08409368 | 327 × 0x38 | see DIALOGUE_AND_SCENES.md |

Party order: Gohan, Piccolo, Vegeta, Trunks, Goku, Hercule.

A behaviour tree node is 12 bytes (two functions and a third word), then its numbers and children. The first function
that is not zero names the node. `NODES` in the tool lists every one; no node of the 152 behaviours is unknown.

## Formulas (decompiled; `prototype/src/rules.js`)

- **Level:** the last table entry that is not above the experience.
- **Experience for a defeat:** values up to 5 count as they are. Others count at least 1/128 and at most 1/2 of what
  the current level needs.
- **Damage:** with stat `s` (strength for punches, power for ki) and target endurance `e`:
  `p = power * (128 - e) / 128`, `b = ((26 s - 701) s + 115618) s / 256`, `r` = 256 to 281 at random,
  `damage = b * (r * p / 256) / 262144`, then times the hit's share, then times what the target takes / 128.
  A punch is critical (double power) when a random 0..65535 is below strength × 164.

## Proof

- Unit tests with made-up tables: `tests/test_tables.py`, `prototype/tests/rules.test.mjs`.
- Gohan's 85 life / 20 ki and the wolf's 65 life match values measured in the running game (RUNTIME_Z2A6.md).

## Known limits

- What the party flags and the ability pointers mean in full is unknown.
- Crit and the random range are read from the code, not measured.
