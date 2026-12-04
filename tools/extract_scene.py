"""Read one map's triggers, exits, NPCs, items and dialogue from the owner's ROM (read-only, stdlib).

The output holds game text, so it goes only to ignored directories (reviews/C, .build).
Record layouts: DBZKit DrGero/Types.cs, Rendering.cs, ScriptScan.cs and Dialog_Format.md, cross-checked
against this ROM. Fields whose meaning is not known are kept as raw numbers.

usage: python tools/extract_scene.py 2 6 [--rom .build/gate1b/ALFE.gba] [--out reviews/C/scenes]
       python tools/extract_scene.py --list            # every (zone, area) in the map table
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import json
import struct
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ROM_SHA256 = "6e6c370c339ec9171cb1956adf837a0d342a197f78964882ef46c3086656ff75"
BASE = 0x08000000
MAP_TABLE, MAP_COUNT, MAP_STRIDE = 0x08409368, 0x147, 0x38
# Handler addresses as stored in the records.
H_DIALOG, H_SCRIPT, H_DOOR, H_EDGE, H_SAVE = 0x0800D7E1, 0x0800C2C3, 0x0800C233, 0x0800D9C3, 0x08010AC7
H_NPC, H_ENEMY = 0x0800B711, 0x0800E77F
# What a defeated enemy does (its action record's first word), and what characters do all day (behaviour records).
DEFEAT = {0x0801069B: "script", 0x080106B3: "dialog"}
BEHAVIOUR = {0x08010099: "wait", 0x0800CB0F: "face", 0x0800CFDD: "wanderSolid", 0x0800D061: "wander", 0x0800D0AF: "wanderEnemy",
             0x0800D0FD: "wanderTable", 0x0800D00F: "wanderRect", 0x0800D5FF: "walkTo", 0x0800D625: "walkToAnimated"}
# Trigger record +4: what makes it fire (DBZKit TriggerActivations, traced there in IDA).
ACTIVATION = {0x0800D765: "touch_once", 0x0800D8EB: "step_in", 0x0800D839: "press_a",
              0x0800D87F: "press_a_up", 0x0800D883: "press_a_down", 0x0800D88F: "press_a_left", 0x0800D889: "press_a_right",
              0x0801087B: "hold_up_once", 0x0801087F: "hold_down_once", 0x08010885: "hold_left_once",
              0x0801088B: "hold_right_once", 0x0800D8AF: "inside"}
CONDITION = {0: "event", 1: "set", 2: "not_set", 3: "set_then_cleared"}
OPCODES = ROOT / "third_party/gate1a-alfe/Legacy/OpCodes.csv"
BINOPS = {4: "and", 5: "not", 6: "neg", 7: "add", 8: "sub", 9: "mul", 10: "div",
          11: "eq", 12: "ne", 13: "gt", 14: "ge", 15: "lt", 16: "le"}


class Rom:
    def __init__(self, data: bytes):
        self.b = data

    def ok(self, a: int, n: int = 4) -> bool:
        return BASE <= a and a + n <= BASE + len(self.b)

    def u8(self, a):
        return self.b[a - BASE]

    def u16(self, a):
        return struct.unpack_from("<H", self.b, a - BASE)[0]

    def s16(self, a):
        return struct.unpack_from("<h", self.b, a - BASE)[0]

    def u32(self, a):
        return struct.unpack_from("<I", self.b, a - BASE)[0]

    def cstr(self, a: int) -> str:
        end = self.b.index(0, a - BASE)
        return self.b[a - BASE:end].decode("latin-1")


class Bits:
    """MSB-first bits over little-endian 32-bit words."""

    def __init__(self, data: bytes, pos: int):
        self.d, self.p, self.buf, self.n = data, pos, 0, 0

    def bits(self, count: int) -> int:
        v = 0
        for _ in range(count):
            if not self.n:
                self.buf = struct.unpack_from("<I", self.d, self.p)[0] if self.p + 4 <= len(self.d) else 0
                self.p, self.n = self.p + 4, 32
            self.n -= 1
            v = v << 1 | (self.buf >> self.n & 1)
        return v

    def integer(self) -> int:
        v = 1
        while True:
            v = (v << 1) + self.bits(1)
            if not self.bits(1):
                return v


def jcalg1(data: bytes, pos: int, limit: int = 1 << 20) -> bytes:
    """Raw JCALG1 stream (format by Jeremy Collake; same op set as DBZKit's reader)."""
    b, out = Bits(data, pos), bytearray()
    last, base, lit_bits, lit_off = 1, 8, 8, 0

    def copy(dist, n):
        if not 0 < dist <= len(out):
            raise ValueError("bad match distance")
        for _ in range(n):
            out.append(out[-dist])

    while len(out) <= limit:
        if b.bits(1):
            out.append((b.bits(lit_bits) + lit_off) & 0xFF)
        elif b.bits(1):
            high = b.integer()
            if high == 2:
                copy(last, b.integer())
            else:
                last = ((high - 3) << base) + b.bits(base)
                n = b.integer()
                n += 3 if last >= 0x10000 else 2 if last >= 0x37FF else 1 if last >= 0x27F else 4 if last <= 127 else 0
                copy(last, n)
        elif b.bits(1):
            v = b.bits(4) - 1
            if v == 0:
                out.append(0)
            elif v > 0:
                copy(v, 1)
            elif b.bits(1):
                while True:
                    out.extend(b.bits(8) for _ in range(256))
                    if not b.bits(1):
                        break
            else:
                lit_bits = 7 + b.bits(1)
                lit_off = b.bits(8) if lit_bits != 8 else 0
        else:
            dist, n = b.bits(7), 2 + b.bits(2)
            if dist == 0:
                if n == 2:
                    return bytes(out)
                base = b.bits(n + 1)
            else:
                last = dist
                copy(dist, n)
    raise ValueError("JCALG1 stream too long")


def resource(rom: "Rom", a: int) -> bytes:
    """{u32 mode, u32 size, data}: mode 0 stored, otherwise JCALG1."""
    size = rom.u32(a + 4)
    out = rom.b[a - BASE + 8:a - BASE + 8 + size] if rom.u32(a) == 0 else jcalg1(rom.b, a - BASE + 8)
    if len(out) != size:
        raise ValueError(f"{a:#x}: {len(out)} bytes, header says {size}")
    return out


def opcode_names() -> dict[int, str]:
    if not OPCODES.exists():
        return {}
    with OPCODES.open(encoding="utf-8-sig") as f:
        return {int(r[0]): r[1].removeprefix("BytecodeVM_") for r in csv.reader(f) if r and r[0].isdigit()}


def disasm(rom: Rom, addr: int, names: dict[int, str], limit: int = 0x1000) -> list[list]:
    """Linear bytecode listing: [byte offset, mnemonic, operands...]. An END only stops the listing
    when no forward jump goes past it."""
    out, pos, far = [], 0, 0

    def u8():
        nonlocal pos
        v = rom.u8(addr + pos)
        pos += 1
        return v

    def varint():
        v = 0
        while True:
            b = u8()
            v = (v << 7) | (b & 0x7F)
            if not b & 0x80:
                return -(v >> 1) if v & 1 else v >> 1

    while pos < limit and rom.ok(addr + pos, 1):
        at, op = pos, u8()
        if op == 0x00:
            out.append([at, "push", u8()])
        elif op == 0x01:
            out.append([at, "push", varint()])
        elif op == 0x02:
            i = u8()
            out.append([at, "call", i, names.get(i, f"op{i}")])
        elif op == 0x03:
            out.append([at, "typehandler", u8()])
        elif op in BINOPS:
            out.append([at, BINOPS[op]])
        elif op == 0x11:
            out.append([at, "end"])
            if pos > far:
                break
        elif op in (0x12, 0x13):
            d = u8()
            d = d - 256 if d > 127 else d
            far = max(far, pos + d)
            out.append([at, "jump" if op == 0x12 else "jz", pos + d])
        elif op == 0x14:
            out.append([at, "pop"])
        elif 0x15 <= op <= 0x1A:
            out.append([at, f"post{op:02x}", u8(), u8()])
        elif op == 0x1B:
            out.append([at, "alt"])
        elif op == 0x1C:
            out.append([at, "loop", u8()])
        elif op == 0x1D:
            out.append([at, "pushn", [varint() for _ in range(u8())]])
        else:
            out.append([at, "bad", op])
            break
    return out


def split_format(text: str) -> tuple[str, dict]:
    """Leading box controls: '!' '@' '#' = box Y 40/80/120, then '^' = centred."""
    fmt = {}
    if text[:1] in ("!", "@", "#"):
        fmt["box_y"] = {"!": 40, "@": 80, "#": 120}[text[0]]
        text = text[1:]
    if text[:1] == "^":
        fmt["center"] = True
        text = text[1:]
    return text, fmt


def compressed_text(rom: Rom, a: int) -> str:
    out = resource(rom, a) if rom.u32(a) <= 1 and rom.u32(a + 4) < 0x2000 else jcalg1(rom.b, a - BASE)
    return out.split(b"\0", 1)[0].decode("latin-1")


def condition(rom: Rom, word: int, names) -> dict | None:
    """Condition_Evaluate word (DBZKit): 0 always; high half 1/2/3 = story flag set / not set / set then cleared;
    otherwise a pointer to a bytecode script."""
    if word == 0:
        return None
    if rom.ok(word):
        return {"script": disasm(rom, word, names)}
    return {"flag": word & 0xFFFF, "test": CONDITION.get(word >> 16, hex(word >> 16))}


def dialog_table(rom: Rom, arr: int, names: dict[int, str], depth: int = 0) -> dict:
    """Every reachable slot (Index links, script 'push N; end' = go to slot N, end-marker restarts)."""
    slots, todo = {}, [0]
    while todo:
        n = todo.pop()
        if n in slots or not rom.ok(arr + n * 4) or not 0 <= n <= 200:
            continue
        p = rom.u32(arr + n * 4)
        if p >> 16 == 0:
            slots[n] = {"end": True, "next_talk_slot": p}
            if 0 < p < 200:
                todo.append(p)
            continue
        if not rom.ok(p, 8) or rom.u8(p + 2) > 5:
            slots[n] = {"bad_pointer": hex(p)}
            continue
        mode = rom.u8(p + 2)
        e = {"rom": hex(p), "next": rom.u16(p), "mode": mode}
        todo.append(e["next"])
        if mode == 0:
            e["script"] = disasm(rom, p + 3, names)
            for i, ins in enumerate(e["script"]):
                if ins[1] == "end" and i and e["script"][i - 1][1] == "push":
                    todo.append(e["script"][i - 1][2])
        elif mode == 1:
            e["character"] = rom.u8(p + 3)
            e["raw"] = rom.cstr(p + 4)
            e["text"], e["format"] = split_format(e["raw"])
        elif mode == 3:
            e["character"] = rom.u8(p + 3)
            e["raw"] = rom.cstr(rom.u32(p + 4))
            e["text"], e["format"] = split_format(e["raw"])
            e["script"] = disasm(rom, p + 8, names)
        elif mode == 5:
            e["jump"] = hex(rom.u32(p + 4))
            if depth < 4:
                e["table"] = dialog_table(rom, rom.u32(p + 4), names, depth + 1)
        else:
            e["character"] = rom.u8(p + 3)
            e["raw"] = compressed_text(rom, p + 4 if e["mode"] == 2 else p + 8)
            e["text"], e["format"] = split_format(e["raw"])
            if e["mode"] == 4:
                e["script"] = disasm(rom, rom.u32(p + 4), names)
        slots[n] = e
    return {"rom": hex(arr), "slots": {str(k): slots[k] for k in sorted(slots)}}


def maybe_dialog(rom: Rom, q: int, names) -> dict | None:
    if rom.ok(q) and rom.ok(rom.u32(q), 4) and rom.u8(rom.u32(q) + 2) <= 5:
        return dialog_table(rom, q, names)
    return None


def rect(rom: Rom, a: int) -> list[int]:
    x1, y1, x2, y2 = (rom.s16(a + i) for i in (0, 2, 4, 6))
    return [min(x1, x2), min(y1, y2), max(x1, x2), max(y1, y2)]


def trigger(rom: Rom, p: int, names) -> dict:
    """Trigger record: handler, +4 nested object, +8 rect corners (upper bound exclusive), +0x10 payload."""
    h = rom.u32(p)
    sub = rom.u32(p + 4)
    t = {"rom": hex(p), "handler": hex(h), "activation": ACTIVATION.get(sub, hex(sub)), "rect": rect(rom, p + 8)}
    if h == H_DIALOG:
        t["type"] = "dialog"
        t["dialog"] = dialog_table(rom, rom.u32(p + 16), names)
    elif h == H_SCRIPT:
        t["type"] = "script"
        t["script"] = disasm(rom, rom.u32(p + 16), names)
    elif h in (H_DOOR, H_EDGE):
        # Edge: facing = side, and arrival is the matching edge strip's corner (offset along the edge is kept).
        t["type"] = "door" if h == H_DOOR else "edge"
        t["facing"] = rom.u8(p + 16) & 0xF
        t["zone"], t["area"], t["variant"] = (rom.u8(p + i) for i in (17, 18, 19))
        t["arrival"] = [rom.s16(p + 20), rom.s16(p + 22)]
    else:
        t["type"] = "save" if h == H_SAVE else "unknown"
    t["bytes"] = rom.b[p - BASE:p - BASE + 24].hex()
    return t


def behaviours(rom: Rom, a: int) -> list[list]:
    """{u32 count, pointers}: a list that runs round and round. Each record: create function, then its numbers."""
    out = []
    for k in range(min(rom.u32(a), 64)):
        p = rom.u32(a + 4 + 4 * k)
        if not rom.ok(p, 12):
            continue
        name = BEHAVIOUR.get(rom.u32(p), hex(rom.u32(p)))
        w = rom.u32(p + 4)
        if name == "face":
            out.append([name, w >> 16 & 0xFF, w & 0xFFFF])                    # facing, ticks
        elif name.startswith("walkTo"):
            out.append([name, rom.u16(p + 4), rom.u16(p + 6), rom.u32(p + 8)])   # x, y, speed
        elif name == "wanderRect":
            out.append([name, w, [rom.s16(p + 8 + 2 * i) for i in range(4)]])
        else:
            out.append([name, w])
    return out


def defeat_action(rom: Rom, a: int, names) -> dict | None:
    if not rom.ok(a, 8):
        return None
    kind, p = DEFEAT.get(rom.u32(a)), rom.u32(a + 4)
    if kind == "script" and rom.ok(p):
        return {"script": disasm(rom, p, names)}
    if kind == "dialog" and rom.ok(p):
        return {"dialog": dialog_table(rom, p, names)}
    return None


def level_gates(rom: Rom, a: int, count: int) -> list[dict]:
    """8-byte records: the numbers drawn on a level gate. What opens it is the item with the same number."""
    if not rom.ok(a):
        return []
    return [{"pos": [rom.s16(p), rom.s16(p + 2)], "prop": rom.u8(p + 4), "style": rom.u8(p + 5), "level": rom.u8(p + 6), "character": rom.u8(p + 7)}
            for p in (a + 8 * k for k in range(count))]


def find_map(rom: Rom, zone: int, area: int) -> tuple[int, int]:
    for i in range(MAP_COUNT):
        e = MAP_TABLE + i * MAP_STRIDE
        if (rom.u8(e), rom.u8(e + 1)) == (zone, area):
            return i, e
    raise SystemExit(f"no map Z{zone}A{area}")


def scene(rom: Rom, zone: int, area: int, names) -> dict:
    i, e = find_map(rom, zone, area)
    nv, nt, ns, ni, no, ng = (rom.u8(e + k) for k in (2, 3, 4, 5, 6, 7))
    tp, sp, ip, op = (rom.u32(e + k) for k in (0x10, 0x14, 0x18, 0x1C))
    d = {"map_index": i, "zone": zone, "area": area, "variants": nv, "flags": hex(rom.u32(e + 8)),
         "map_name_index": rom.u32(e + 12), "music_id": rom.u32(e + 0x24), "record": hex(e), "level_gates": level_gates(rom, rom.u32(e + 0x20), ng)}
    if rom.ok(d["music_id"]):                                  # a script that picks the song
        d["music"] = disasm(rom, d["music_id"], names)
    for off, key in ((0x28, "variation_script"), (0x30, "entry_script"), (0x34, "exit_script")):
        a = rom.u32(e + off)
        d[key] = disasm(rom, a, names) if rom.ok(a) else None
    d["triggers"] = []
    for k in range(nt):
        t = trigger(rom, rom.u32(tp + k * 8 + 4), names)
        t["condition"] = condition(rom, rom.u32(tp + k * 8), names)
        d["triggers"].append(t)
    d["sprites"] = []
    for k in range(ns):
        r = rom.u32(sp + k * 4)
        if not rom.ok(r):
            continue
        h = rom.u32(r)
        s = {"rom": hex(r), "handler": hex(h), "condition": condition(rom, rom.u32(r + 4), names),
             "bytes": rom.b[r - BASE:r - BASE + 32].hex()}
        if h == H_ENEMY:
            s.update(type="enemy", stat=rom.u32(r + 8), pos=[rom.s16(r + 12), rom.s16(r + 14)], sprite=rom.u32(r + 16),
                     defeat=defeat_action(rom, rom.u32(r + 20), names), behaviours=behaviours(rom, r + 24))
        elif h == H_NPC:
            s.update(type="npc", pos=[rom.s16(r + 8), rom.s16(r + 10)], sprite=rom.u32(r + 16),
                     dialog=maybe_dialog(rom, rom.u32(r + 12), names), behaviours=behaviours(rom, r + 20))
        else:
            s.update(type="character", pos=[rom.s16(r + 8), rom.s16(r + 10)], sprite=rom.u32(r + 12), behaviours=behaviours(rom, r + 16))
        d["sprites"].append(s)
    d["items"] = []
    for k in range(ni):
        r = rom.u32(ip + k * 4)
        it = {"rom": hex(r), "condition": condition(rom, rom.u32(r), names), "item_index": rom.u8(r + 4), "count": rom.u8(r + 5),
              "handler": hex(rom.u32(r + 8)), "payload": hex(rom.u32(r + 12))}
        dlg = maybe_dialog(rom, rom.u32(r + 12), names)
        if dlg:
            it["dialog"] = dlg
        elif rom.ok(rom.u32(r + 12)):
            it["script"] = disasm(rom, rom.u32(r + 12), names)
        d["items"].append(it)
    d["objects"] = []
    for k in range(no):
        r = rom.u32(op + k * 4)
        ob = {"rom": hex(r), "condition": condition(rom, rom.u32(r), names), "item_id": rom.u32(r + 4),
              "pos": [rom.s16(r + 8), rom.s16(r + 12)], "handler": hex(rom.u32(r + 16))}
        dlg = maybe_dialog(rom, rom.u32(r + 0x14), names)
        if dlg:
            ob["dialog"] = dlg
        d["objects"].append(ob)
    # Each variant is its own map; its own trigger list (+0x40 count, +0x44 array) holds the door warps.
    va = rom.u32(e + 0x2C)
    d["variant_maps"] = []
    for v in range(nv):
        m = rom.u32(va + v * 4)
        n, arr = rom.u32(m + 0x40), rom.u32(m + 0x44)
        doors = [trigger(rom, rom.u32(arr + j * 4), names) for j in range(n)] if rom.ok(arr) else []
        d["variant_maps"].append({"variant": v, "rom": hex(m), "doors": doors})
    return d


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("zone", type=int, nargs="?")
    ap.add_argument("area", type=int, nargs="?")
    ap.add_argument("--rom", default=str(ROOT / ".build/gate1b/ALFE.gba"))
    ap.add_argument("--out", default=str(ROOT / "reviews/C/scenes"))
    ap.add_argument("--list", action="store_true")
    a = ap.parse_args(argv)
    data = Path(a.rom).read_bytes()
    if hashlib.sha256(data).hexdigest() != ROM_SHA256:
        raise SystemExit("unexpected ROM hash (ALFE rev 0 required)")
    rom = Rom(data)
    if a.list:
        for i in range(MAP_COUNT):
            e = MAP_TABLE + i * MAP_STRIDE
            print(i, f"Z{rom.u8(e)}A{rom.u8(e + 1)} variants={rom.u8(e + 2)} triggers={rom.u8(e + 3)}")
        return 0
    if a.zone is None or a.area is None:
        ap.error("zone and area are required unless --list is given")
    d = scene(rom, a.zone, a.area, opcode_names())
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    p = out / f"z{a.zone}a{a.area}.json"
    p.write_text(json.dumps(d, indent=1))
    print(p)
    return 0


if __name__ == "__main__":
    sys.exit(main())
