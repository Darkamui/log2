"""A6: measure Z2A6 combat numbers from the ROM tables and the headless harness (read-only).

Static (ROM, ALFE rev 0; layouts from the upstream ALFE docs, docs/enemy_ai.md):
  g_ScouterStatDatabase 0x086D56AC, 24-byte entries (wolf = 17, snake = 53)
  g_AttackDefTable      0x086DB2CC, 8-byte entries {u8 isKi; u8 id; pad; s32 power/1024}
Runtime (log2probe, savestate z2a6-wolves-visible):
  g_PartyState 0x03000E90: characters[0] at +0x0C {u16 hp, u16 maxHp, s16 ep, u16 maxEp, ...}
  g_PlayerObject 0x03001FA8: +0x40/+0x44 screen xy, +0x10 facing, +0x4C anim group ptr, +0x162 flags
  wolf CombatEntity (found by AIBrain self-pointer at +0x19C): +0x180 stat ptr, +0x188 s32 hp,
     +0x1A0 brain depth, +0x1A4 + 8*i {node, AIStateEntry*}; state = (entry - 0x086D5194) / 8

Three scripted runs from the same state (deterministic):
  idle  - Gohan stands still; the wolves attack     -> bite damage, player hit-reaction frames
  punch - bot walks to the nearest wolf and taps A -> punch damage, wolf knockback frames
  ki    - bot lines up and taps B                  -> ki damage, EP cost

usage: python tools/measure_combat.py [--rom .build/gate1b/ALFE.gba]
       [--state .build/log2re/states/z2a6-wolves-visible.raw] [--out .build/a6/combat.json]
"""
from __future__ import annotations

import argparse
import hashlib
import json
import struct
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

ROM_SHA256 = "6e6c370c339ec9171cb1956adf837a0d342a197f78964882ef46c3086656ff75"
STAT_TABLE, STAT_SIZE = 0x086D56AC, 24
ATTACK_TABLE, ATTACK_SIZE = 0x086DB2CC, 8
AI_STATE_TABLE = 0x086D5194
PARTY_CHAR0 = 0x03000E90 + 0x0C
PLAYER_PTR = 0x03001FA8
HITTABLE_BIT = 0x8000          # player +0x162: cleared for the whole hit reaction (inferred meaning)
KNOCKBACK_STATES = (1, 2)      # AI states 1/2 = KnockbackSlide(B) then PopAIState
FACING = {"DOWN": 0, "UP": 1, "LEFT": 2, "RIGHT": 3}


def decode_stat(rom: bytes, index: int) -> dict:
    o = STAT_TABLE - 0x08000000 + index * STAT_SIZE
    e = rom[o:o + STAT_SIZE]
    exp, hp, ai = struct.unpack_from("<iii", e)
    return {"index": index, "exp": exp, "hp": hp, "ai_state": ai, "STR": e[12], "POW": e[13], "END": e[14],
            "phys_taken": e[15], "ki_taken": e[16], "defeat_node": f"{struct.unpack_from('<I', e, 20)[0]:#x}"}


def decode_attack(rom: bytes, index: int) -> dict:
    o = ATTACK_TABLE - 0x08000000 + index * ATTACK_SIZE
    is_ki, aid = rom[o], rom[o + 1]
    power = struct.unpack_from("<i", rom, o + 4)[0]
    return {"index": index, "is_ki": bool(is_ki), "id": aid, "power": power / 1024}


def ai_state(brain: bytes) -> int | None:
    """brain = entity bytes from +0x19C. Returns the top AI state index, or None."""
    depth = struct.unpack_from("<i", brain, 4)[0]
    if not 0 < depth <= 5:
        return None
    return (struct.unpack_from("<I", brain, 8 + 8 * (depth - 1) + 4)[0] - AI_STATE_TABLE) // 8


def runs(flags: list[bool]) -> list[int]:
    """Lengths of complete True runs (a run still open at the end is dropped)."""
    out, n = [], 0
    for f in flags:
        if f:
            n += 1
        elif n:
            out.append(n)
            n = 0
    return out


def drops(values: list[int]) -> list[int]:
    return [a - b for a, b in zip(values, values[1:]) if b < a]


def find_wolves(p) -> list[int]:
    ew = p.read(0x02000000, 0x40000)
    wolf_stat = STAT_TABLE + 17 * STAT_SIZE
    out = []
    for a in range(0, len(ew) - 0x1A0, 4):
        if struct.unpack_from("<I", ew, a + 0x19C)[0] == 0x02000000 + a and \
                struct.unpack_from("<I", ew, a + 0x180)[0] == wolf_stat:
            out.append(0x02000000 + a)
    return out


def scenario(probe_cls, rom: Path, state: Path, frames: int, button: str | None, reach: int) -> list[dict]:
    """Run one deterministic scenario; return one sample per frame."""
    samples = []
    with probe_cls() as p:
        p.rom(rom)
        p.loadstate(state)
        wolves = find_wolves(p)
        pl = p.u32(PLAYER_PTR)
        ranges = [(PARTY_CHAR0, 8), (pl, 0x50), (pl + 0x160, 4)]
        ranges += [(w, 0x48) for w in wolves] + [(w + 0x180, 0x40) for w in wolves]
        keys, last_press = None, -99
        for i in range(frames):
            (frame, mem), = p.trace(1, keys, ranges)
            party, pe, flags = mem[0], mem[1], mem[2]
            n = len(wolves)
            s = {
                "frame": frame, "keys": keys,
                "hp": struct.unpack_from("<H", party, 0)[0], "ep": struct.unpack_from("<h", party, 4)[0],
                "xy": struct.unpack_from("<ii", pe, 0x40), "facing": pe[0x10],
                "group": struct.unpack_from("<I", pe, 0x4C)[0],
                "hittable": bool(struct.unpack_from("<H", flags, 2)[0] & HITTABLE_BIT),
                "wolves": [{"hp": struct.unpack_from("<i", mem[3 + n + k], 8)[0],
                            "ai": ai_state(mem[3 + n + k][0x1C:]),
                            "xy": struct.unpack_from("<ii", mem[3 + k], 0x40)} for k in range(n)],
            }
            samples.append(s)
            keys = None
            live = [w for w in s["wolves"] if w["hp"] > 0]
            if button is None or not live:
                continue
            px, py = s["xy"]
            wx, wy = min((w["xy"] for w in live), key=lambda q: (q[0] - px) ** 2 + (q[1] - py) ** 2)
            dx, dy = wx - px, wy - py
            want = ("RIGHT" if dx > 0 else "LEFT") if abs(dx) >= abs(dy) else ("DOWN" if dy > 0 else "UP")
            if abs(dx) + abs(dy) > reach:
                keys = want
            elif i - last_press >= 20:
                keys = button if s["facing"] == FACING[want] else want
                if keys == button:
                    last_press = i
    return samples


def summarize(idle: list[dict], punch: list[dict], ki: list[dict]) -> dict:
    def wolf_drops(samples):
        out = []
        for k in range(len(samples[0]["wolves"])):
            out += drops([s["wolves"][k]["hp"] for s in samples])
        return out

    def wolf_knockback(samples):
        out = []
        for k in range(len(samples[0]["wolves"])):
            out += runs([s["wolves"][k]["ai"] in KNOCKBACK_STATES for s in samples])
        return out

    ki_shots = drops([s["ep"] for s in ki])
    return {
        "player_start": {"hp": idle[0]["hp"], "ep": idle[0]["ep"]},
        "bite_damage": drops([s["hp"] for s in idle]),
        "player_unhittable_frames": runs([not s["hittable"] for s in idle]),
        "player_bitten_until_hp0_frames": next((i for i, s in enumerate(idle) if s["hp"] == 0), None),
        "punch_damage": wolf_drops(punch),
        "wolf_knockback_frames_after_punch": wolf_knockback(punch),
        "ki_damage": wolf_drops(ki),
        "ki_ep_cost": ki_shots,
        "ki_shots_fired": len(ki_shots),
        "ki_with_zero_ep": "no shot (EP stays 0, no ki pose)" if ki[-1]["ep"] == 0 else "not reached",
        "wolf_knockback_frames_after_ki": wolf_knockback(ki),
    }


def main() -> int:
    from log2re.probe import Probe

    ap = argparse.ArgumentParser()
    ap.add_argument("--rom", default=".build/gate1b/ALFE.gba")
    ap.add_argument("--state", default=".build/log2re/states/z2a6-wolves-visible.raw")
    ap.add_argument("--out", default=".build/a6/combat.json")
    a = ap.parse_args()
    rom_path, state = Path(a.rom), Path(a.state)
    rom = rom_path.read_bytes()
    if hashlib.sha256(rom).hexdigest() != ROM_SHA256:
        print("ROM hash mismatch; expected ALFE rev 0", file=sys.stderr)
        return 1

    static = {"wolf": decode_stat(rom, 17), "snake": decode_stat(rom, 53),
              "attack_defs": [decode_attack(rom, i) for i in range(6)]}
    idle = scenario(Probe, rom_path, state, 900, None, 0)
    punch = scenario(Probe, rom_path, state, 700, "A", 30)
    ki = scenario(Probe, rom_path, state, 500, "B", 60)
    result = {"rom_sha256": ROM_SHA256, "state": state.as_posix(),
              "state_sha256": hashlib.sha256(state.read_bytes()).hexdigest(),
              "static": static, "measured": summarize(idle, punch, ki)}
    if hashlib.sha256(rom_path.read_bytes()).hexdigest() != ROM_SHA256:
        print("ROM changed during the run", file=sys.stderr)
        return 1
    out = Path(a.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(result, indent=1))
    (out.parent / "combat_trace.json").write_text(json.dumps({"idle": idle, "punch": punch, "ki": ki}))
    print(json.dumps(result["measured"], indent=1))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
