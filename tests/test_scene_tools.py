"""Scene, dialogue and layer tools on hand-made bytes and images (no ROM data)."""
import struct
import sys
import unittest
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
sys.path.insert(0, str(ROOT))

import extract_scene as es  # noqa: E402
import extract_ui as ui  # noqa: E402
from build_hd_assets import cover_filler  # noqa: E402
from log2re import png  # noqa: E402
from build_prototype_assets import blend_config, planes, sheet, switched_layers  # noqa: E402


def stream(bits: str) -> bytes:
    """MSB-first bits packed into little-endian words, as JCALG1 reads them."""
    bits = bits.replace(" ", "")
    bits += "0" * (-len(bits) % 32)
    return b"".join(struct.pack("<I", int(bits[i:i + 32], 2)) for i in range(0, len(bits), 32))


def lit(c: str) -> str:
    return "1" + format(ord(c), "08b")


END = "000 0000000 00"            # short match, distance 0, length 2


class Jcalg1(unittest.TestCase):
    def test_literals(self):
        self.assertEqual(es.jcalg1(stream(lit("H") + lit("i") + END), 0), b"Hi")

    def test_short_match(self):
        self.assertEqual(es.jcalg1(stream(lit("a") + lit("b") + "000 0000010 10" + END), 0), b"ababab")

    def test_single_byte_ops(self):
        self.assertEqual(es.jcalg1(stream(lit("x") + "001 0010" + "001 0001" + END), 0), b"xx\0")

    def test_bad_distance(self):
        with self.assertRaises(ValueError):
            es.jcalg1(stream(lit("a") + "000 0000101 00" + END), 0)


class Bytecode(unittest.TestCase):
    def listing(self, data):
        return es.disasm(es.Rom(bytes(data) + bytes(8)), es.BASE, {19: "Flag"})

    def test_push_call_end(self):
        self.assertEqual(self.listing([0x00, 8, 0x02, 19, 0x11]), [[0, "push", 8], [2, "call", 19, "Flag"], [4, "end"]])

    def test_varint_sign_and_length(self):
        self.assertEqual(self.listing([0x01, 10, 0x11])[0], [0, "push", 5])
        self.assertEqual(self.listing([0x01, 11, 0x11])[0], [0, "push", -5])
        self.assertEqual(self.listing([0x01, 0x82, 0x00, 0x11])[0], [0, "push", 128])

    def test_end_inside_a_branch_does_not_stop_the_listing(self):
        out = self.listing([0x00, 1, 0x13, 3, 0x00, 2, 0x11, 0x00, 3, 0x11])
        self.assertEqual([o[1] for o in out], ["push", "jz", "push", "end", "push", "end"])
        self.assertEqual(out[1][2], 7)

    def test_format_prefix(self):
        self.assertEqual(es.split_format("@^Hello"), ("Hello", {"box_y": 80, "center": True}))
        self.assertEqual(es.split_format("Hi!"), ("Hi!", {}))


class Ui(unittest.TestCase):
    def test_atlas_puts_a_glyph_in_its_cell(self):
        w, h, px = ui.font_atlas({str(0x20 + 17): [0b11]})
        a = np.frombuffer(px, np.uint8).reshape(h, w, 4)
        ys, xs = np.nonzero(a[..., 3])
        self.assertEqual(list(zip(xs.tolist(), ys.tolist())), [(ui.CELL + 1, ui.CELL + 1), (ui.CELL + 1, ui.CELL + 2)])

    def test_speakers_are_collected_without_roles(self):
        node = {"a": [{"text": "x", "character": 43}, {"text": "y", "character": 2}], "b": {"character": 9}}
        self.assertEqual(ui.speakers(node), {43})

    def test_color_zero_is_transparent(self):
        self.assertEqual(ui.to_rgba(b"\0\1", [(9, 9, 9), (1, 2, 3)]), bytes([0, 0, 0, 0, 1, 2, 3, 255]))


class Records(unittest.TestCase):
    def rom(self, *parts):
        b = bytearray(0x400)
        for at, words in parts:
            struct.pack_into(f"<{len(words)}I", b, at, *words)
        return es.Rom(bytes(b))

    def test_behaviours(self):
        rom = self.rom((0x10, (2, es.BASE + 0x40, es.BASE + 0x60)), (0x40, (0x0800CB0F, 0x00020040)),
                       (0x60, (0x0800D5FF, 0x00300010, 64)))
        self.assertEqual(es.behaviours(rom, es.BASE + 0x10), [["face", 2, 0x40], ["walkTo", 0x10, 0x30, 64]])

    def test_a_sheet_holds_every_frame_once(self):
        frames = [{"file": "a", "w": 2, "h": 1}, {"file": "b", "w": 1, "h": 2}]
        px = {"a": b"" * 8, "b": b"" * 8}
        w, h, out = png.decode(sheet(frames, px))
        self.assertEqual((w, h), (1024, 2))
        for f in frames:
            for y in range(f["h"]):
                o = ((f["sy"] + y) * w + f["sx"]) * 4
                self.assertEqual(out[o:o + 4 * f["w"]], px[f["file"]][:4 * f["w"]])


class Layers(unittest.TestCase):
    def test_planes_split_around_the_sprites(self):
        layers = [{"index": i, "priority": p} for i, p in enumerate([2, 1, 3, 3])]
        self.assertEqual(planes(layers, None), {"ground": [3, 2], "canopy": [0, 1], "overlay": []})
        self.assertEqual(planes(layers, {"eva": 8, "layers": [0]}), {"ground": [3, 2], "canopy": [1], "overlay": [0]})

    def test_switched_layers_get_their_own_plane(self):
        layers = [{"index": i, "priority": p} for i, p in enumerate([2, 1, 3, 3])]
        self.assertEqual(planes(layers, None, {3, 1}), {"ground": [2], "canopy": [0], "overlay": [], "under3": [3], "over1": [1]})
        self.assertEqual(planes(layers, {"layers": [0]}, {0, 1}), {"ground": [3, 2], "canopy": [1], "overlay": [0]})
        script = [[0, "push", 1], [4, "call", 24], [8, "push", 3], [12, "call", 31]]
        self.assertEqual(switched_layers({"a": [{"script": script}]}), {1})

    def test_blend_config(self):
        self.assertEqual(blend_config(0x0C084041), {"bldcnt": 0x4041, "eva": 8, "evb": 12, "layers": [0]})
        self.assertIsNone(blend_config(0))

    def test_hidden_flat_ground_shows_the_canopy(self):
        ground = np.zeros((8, 16, 4), np.uint8)
        ground[..., 3] = 255
        ground[3, 12, 0] = 7                     # second cell is not flat
        canopy = np.full((8, 16, 4), 200, np.uint8)
        out = cover_filler(ground, canopy)
        self.assertTrue((out[:, :8] == 200).all())
        self.assertTrue((out[:, 8:] == ground[:, 8:]).all())


if __name__ == "__main__":
    unittest.main()
