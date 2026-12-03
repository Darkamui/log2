"""Read the game's number tables from the owner's ROM (read-only, stdlib): party, forms, abilities, levels, enemy
values and behaviour trees, attacks, quests, maps.

Addresses and record layouts: docs/GAME_TABLES.md. The output holds game text, so it stays ignored.
Output: .build/prototype/assets/tables.json
usage: python tools/extract_tables.py [--rom .build/gate1b/ALFE.gba] [--out .build/prototype/assets/tables.json]
"""
from __future__ import annotations

import argparse
import hashlib
import json
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from extract_scene import BASE, MAP_COUNT, MAP_STRIDE, MAP_TABLE, ROM_SHA256, Rom, disasm, opcode_names  # noqa: E402

PARTY, DISPLAY, ABILITIES, EXP = 0x081D9548, 0x081D967C, 0x081D9900, 0x081D9834
STATS, STAT_COUNT = 0x086D56AC, 109
AI, AI_COUNT = 0x086D5194, 152
ATTACKS, ATTACK_COUNT = 0x086DB2CC, 16
QUESTS, QUEST_COUNT = 0x086D68DC, 43
GROWTH = 0x081D95F0
NAMES, NAME_FIRST, NAME_LAST = 0x080E2B2C, 187, 259       # place names: text pointers; number 221 shows nothing

# Behaviour tree nodes, by their first non-null function. p: a number, c: a child, n: a counted list of children.
NODES = {
    0x801B63F: ("sequence", "n"), 0x801B887: ("raceAny", "n"), 0x801B861: ("parallelAny", "n"),
    0x801AEF3: ("ifPlayerWithin", "pcc"), 0x801D749: ("ifSpottedPlayer", "pcc"), 0x801BA47: ("chance", "pc"),
    0x801C05B: ("whileMeleeRange", "c"), 0x801EA59: ("whileMeleeRange", "c"),
    0x801AB65: ("changeState", "p"), 0x801A71D: ("pushState", "p"), 0x801B511: ("useState", "p"), 0x801B525: ("useState", "p"),
    0x801BBAD: ("wait", "p"), 0x801B333: ("chase", "p"), 0x801B15F: ("lineUp", "p"), 0x801B4F3: ("backAway", "p"),
    0x801C2AD: ("flee", "p"), 0x801C431: ("retreat", "p"), 0x801C7F3: ("lunge", "pp"), 0x801D255: ("dashTackle", "pp"),
    0x801BE8B: ("melee", "p"), 0x801C95F: ("animTimed", "p"), 0x801CA85: ("sound", "p"), 0x801E145: ("energyWave", "p"),
    0x801A7DF: ("dropItem", "p"), 0x801A805: ("onHitBy", "pc"), 0x801ACD5: ("ifWallBehind", "cc"), 0x801C489: ("healOnHit", "p"),
    0x801A947: ("slide", ""), 0x801ACB7: ("slideB", ""), 0x801B991: ("contact", ""), 0x801BB6D: ("waveShot", ""),
    0x801BB89: ("done", ""), 0x801BC6F: ("kiBlast", ""), 0x801BCA9: ("flashOn", ""), 0x801BCF1: ("flashOffAnim", ""),
    0x801BD17: ("flashOff", ""), 0x801C085: ("idle", ""), 0x801C0D7: ("facePlayer", ""), 0x801C451: ("inherit", ""),
    0x801C5A3: ("flash12", ""), 0x801C82D: ("noBlock", ""), 0x801C85B: ("walkAnim", ""), 0x801CA43: ("selfDestruct", ""),
    0x801CCA9: ("throwBomb", ""), 0x801CF73: ("smallShot", ""), 0x801DBB3: ("grabDrain", ""), 0x801DCDB: ("breatheFire", ""),
    0x801E5C1: ("special", ""), 0x801E77B: ("hitboxStrike", ""), 0x801A825: ("null", ""), 0x801A98D: ("patrol", ""),
    0x801A9A5: ("popState", ""), 0x801A6E1: ("damage", ""),
}


def node(rom: Rom, t: int, depth: int = 0) -> list:
    """A template as [name, parameter..., child...]; children are lists again."""
    if not rom.ok(t, 12) or depth > 24:
        return ["null"]
    fn = rom.u32(t) or rom.u32(t + 4)
    name, layout = NODES.get(fn, (f"node_{fn:x}", "")) if fn else ("null", "")
    out, a = [name], t + 12
    for kind in layout:
        if kind == "p":
            out.append(struct.unpack_from("<i", rom.b, a - BASE)[0])
            a += 4
        elif kind == "c":
            out.append(node(rom, rom.u32(a), depth + 1))
            a += 4
        else:
            count = rom.u32(a)
            out += [node(rom, rom.u32(a + 4 + 4 * i), depth + 1) for i in range(count)]
            a += 4 + 4 * count
    return out


def party(rom: Rom) -> list[dict]:
    out = []
    for i in range(6):
        a = PARTY + 28 * i
        hp, max_hp, ep, max_ep = struct.unpack_from("<4H", rom.b, a - BASE)
        out.append({"hp": hp, "maxHp": max_hp, "ep": ep, "maxEp": max_ep, "display": rom.u8(a + 8), "ability": rom.u8(a + 9),
                    "str": rom.u16(a + 10), "pow": rom.u16(a + 12), "end": rom.u16(a + 14), "exp": rom.u32(a + 16),
                    "flags": rom.u32(a + 20), "abilities": [rom.u8(a + 24 + k) for k in range(4)]})
    return out


def display(rom: Rom) -> list[dict]:
    keys = ("flags", "sprite", "portrait", "card", "transformed", "detransformed", "minFrames", "maxFrames", "transformed2")
    return [{**{k: rom.u8(DISPLAY + 20 * i + n) for n, k in enumerate(keys)}, "multiplier": rom.u32(DISPLAY + 20 * i + 12)}
            for i in range(22)]


def growth(rom: Rom) -> list[dict]:
    """What a party member gains per level, in 1/256: [lowest, highest]."""
    return [{k: [rom.u16(GROWTH + 12 * i + 4 * n), rom.u16(GROWTH + 12 * i + 4 * n + 2)] for n, k in enumerate(("str", "pow", "end"))}
            for i in range(6)]


def maps(rom: Rom, names) -> list[dict]:
    out = []
    for i in range(MAP_COUNT):
        e = MAP_TABLE + i * MAP_STRIDE
        name = rom.u32(e + 12)                       # a name number, or a script that picks one
        if rom.ok(name):
            name = disasm(rom, name, names)
        for v in range(rom.u8(e + 2)):
            m = rom.u32(rom.u32(e + 0x2C) + 4 * v)
            out.append({"index": i, "zone": rom.u8(e), "area": rom.u8(e + 1), "variant": v + 1,
                        "spawn": [rom.s16(m + 0x30), rom.s16(m + 0x32)], "name": name})
    return out


def tables(rom: Rom) -> dict:
    names = opcode_names()
    stats = []
    for i in range(STAT_COUNT):
        a = STATS + 24 * i
        stats.append({"exp": rom.u32(a), "hp": rom.u32(a + 4), "ai": rom.u32(a + 8), "str": rom.u8(a + 12), "pow": rom.u8(a + 13),
                      "end": rom.u8(a + 14), "phys": rom.u8(a + 15), "ki": rom.u8(a + 16), "defeat": node(rom, rom.u32(a + 20))})
    ai = [{"do": node(rom, rom.u32(AI + 8 * i)), "hit": node(rom, rom.u32(AI + 8 * i + 4))} for i in range(AI_COUNT)]
    attacks = [{"ki": rom.u8(ATTACKS + 8 * i), "id": rom.u8(ATTACKS + 8 * i + 1), "power": rom.u32(ATTACKS + 8 * i + 4)}
               for i in range(ATTACK_COUNT)]
    quests = []
    for i in range(QUEST_COUNT):
        a = QUESTS + 16 * i
        scripts = [disasm(rom, rom.u32(a + k), names) if rom.ok(rom.u32(a + k)) else None for k in (4, 8)]
        quests.append({"priority": rom.u32(a), "open": scripts[0], "done": scripts[1], "name": rom.u32(a + 12)})
    return {"rom_sha256": ROM_SHA256, "party": party(rom), "display": display(rom),
            "abilities": [rom.b[ABILITIES + 16 * i - BASE:ABILITIES + 16 * i + 16 - BASE].hex() for i in range(14)],
            "exp": [rom.u32(EXP + 4 * i) for i in range(50)], "growth": growth(rom), "stats": stats, "ai": ai, "attacks": attacks,
            "quests": quests, "maps": maps(rom, names),
            "names": {i: rom.cstr(rom.u32(NAMES + 4 * (i - NAME_FIRST))) for i in range(NAME_FIRST, NAME_LAST + 1) if i != 221}}


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--rom", default=".build/gate1b/ALFE.gba")
    ap.add_argument("--out", default=".build/prototype/assets/tables.json")
    a = ap.parse_args()
    data = Path(a.rom).read_bytes()
    if hashlib.sha256(data).hexdigest() != ROM_SHA256:
        raise SystemExit("unexpected ROM")
    t = tables(Rom(data))
    Path(a.out).write_text(json.dumps(t))
    print({k: len(v) for k, v in t.items() if isinstance(v, list)})
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
