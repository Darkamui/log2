"""Synthetic fixtures only: no ROM, savestate or franchise asset is needed."""
import json
import shutil
import struct
import subprocess
import sys
import unittest
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tools"))

from log2re import png  # noqa: E402
from log2re.probe import keymask  # noqa: E402
from log2re.savestate import PNG_MAGIC, png_chunks, raw_state  # noqa: E402
from build_prototype_assets import decode_8bpp_strip, rgb555  # noqa: E402


def collision_open(words, px, py):
    """Reference implementation of the observed collision layout (mirrors prototype/src/game.js)."""
    tx, ty = px // 8, py // 8
    return bool((words[8 * ty + (tx >> 5)] >> (tx & 31)) & 1)


class PngTests(unittest.TestCase):
    def test_rgba_round_trip(self):
        w, h = 5, 3
        pixels = b"".join(bytes((x * 40, y * 80, (x + y) * 20, 255 - x)) for y in range(h) for x in range(w))
        self.assertEqual(png.decode(png.encode(w, h, pixels, 4)), (w, h, pixels))

    def test_rgb_decodes_opaque(self):
        rgb = bytes([1, 2, 3, 4, 5, 6])
        self.assertEqual(png.decode(png.encode(2, 1, rgb, 3))[2], bytes([1, 2, 3, 255, 4, 5, 6, 255]))

    def test_all_filter_types(self):
        # Hand-build a 2x5 gray image whose rows use filters 0..4.
        rows = [bytes([f, 10 + f, 20 + f]) for f in range(5)]
        ihdr = struct.pack(">IIBBBBB", 2, 5, 8, 0, 0, 0, 0)

        def chunk(kind, body):
            return struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body))
        data = PNG_MAGIC + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(b"".join(rows))) + chunk(b"IEND", b"")
        _, _, out = png.decode(data)
        gray = out[0::4]
        # Recompute expected values with the PNG filter definitions.
        prev, expect = [0, 0], []
        for f, *vals in rows:
            line = []
            for i, v in enumerate(vals):
                a = line[i - 1] if i else 0
                b, c = prev[i], (prev[i - 1] if i else 0)
                pred = [0, a, b, (a + b) >> 1, png._paeth(a, b, c)][f]
                line.append((v + pred) & 255)
            expect += line
            prev = line
        self.assertEqual(list(gray), expect)

    def test_size_mismatch_rejected(self):
        with self.assertRaises(ValueError):
            png.encode(2, 2, bytes(3), 3)


class SavestateTests(unittest.TestCase):
    def test_raw_state_passthrough_and_png_unwrap(self):
        core = b"core-bytes" * 10
        self.assertEqual(raw_state(core), core)
        body = zlib.compress(core)
        chunk = struct.pack(">I", len(body)) + b"gbAs" + body + struct.pack(">I", zlib.crc32(b"gbAs" + body))
        wrapped = png.encode(1, 1, bytes(3), 3)
        wrapped = wrapped[:-12] + chunk + wrapped[-12:]   # insert before IEND
        self.assertEqual([k for k, _ in png_chunks(wrapped)], ["IHDR", "IDAT", "gbAs", "IEND"])
        self.assertEqual(raw_state(wrapped), core)

    def test_png_without_state_rejected(self):
        with self.assertRaises(ValueError):
            raw_state(png.encode(1, 1, bytes(3), 3))


class ProbeTests(unittest.TestCase):
    def test_keymask(self):
        self.assertEqual(keymask(None), 0)
        self.assertEqual(keymask(""), 0)
        self.assertEqual(keymask("A"), 0x001)
        self.assertEqual(keymask("up+a"), 0x041)
        self.assertEqual(keymask("LEFT,DOWN"), 0x0A0)
        self.assertEqual(keymask(0x3FF), 0x3FF)
        with self.assertRaises(KeyError):
            keymask("TURBO")


class PrototypeAssetTests(unittest.TestCase):
    def test_rgb555_expansion_matches_mgba(self):
        self.assertEqual(rgb555(0x0000), (0, 0, 0))
        self.assertEqual(rgb555(0x7FFF), (255, 255, 255))
        self.assertEqual(rgb555(0x0010), (132, 0, 0))   # 16 -> (16<<3)|(16>>2)
        self.assertEqual(rgb555(0x8000 | 0x03E0), (0, 255, 0))  # bit 15 ignored

    def test_8bpp_strip_order_and_transparency(self):
        palette = [(0, 0, 0)] + [(i, 255 - i, 7) for i in range(1, 256)]
        tile0 = bytes([0] + [1] * 63)
        tile1 = bytes([2] * 64)
        w, h, rgba = decode_8bpp_strip(tile0 + tile1, palette)
        self.assertEqual((w, h), (16, 8))
        self.assertEqual(rgba[0:4], bytes(4))                       # index 0 transparent
        self.assertEqual(rgba[4:8], bytes((1, 254, 7, 255)))
        self.assertEqual(rgba[8 * 4:9 * 4], bytes((2, 253, 7, 255)))  # second tile starts at x=8

    def test_collision_bit_indexing(self):
        words = [0] * (256 * 8)
        for tx, ty in [(0, 0), (31, 0), (32, 0), (62, 64), (255, 255)]:
            words[8 * ty + (tx >> 5)] |= 1 << (tx & 31)
        self.assertTrue(collision_open(words, 0, 0))
        self.assertTrue(collision_open(words, 31 * 8 + 7, 7))
        self.assertTrue(collision_open(words, 32 * 8, 0))
        self.assertFalse(collision_open(words, 33 * 8, 0))
        self.assertTrue(collision_open(words, 62 * 8 + 3, 64 * 8 + 5))
        self.assertTrue(collision_open(words, 255 * 8, 255 * 8))
        self.assertFalse(collision_open(words, 8, 8))


class PrototypeDataTests(unittest.TestCase):
    def test_runtime_truth_has_statuses(self):
        truth = json.loads((ROOT / "prototype/data/runtime_truth.json").read_text())
        for key in ["screen", "camera", "animated_tiles", "collision"]:
            self.assertIn("status", truth[key])
        self.assertEqual(truth["animated_tiles"]["frames_per_phase"], 20)
        # A6: every gameplay value is observed or inferred, none left as a placeholder.
        def statuses(node):
            if isinstance(node, dict):
                if "status" in node:
                    yield node["status"]
                for v in node.values():
                    yield from statuses(v)
        found = list(statuses(truth))
        self.assertGreater(len(found), 15)
        self.assertFalse([s for s in found if s.startswith("placeholder")])
        self.assertEqual((truth["wolf"]["hp"]["value"], truth["snake"]["hp"]["value"]), (65, 35))
        self.assertEqual((truth["gohan"]["stats"]["hp"], truth["gohan"]["stats"]["ep"]), (85, 20))

    def test_js_bitmask_matches_reference(self):
        if not shutil.which("node"):
            self.skipTest("node not available")
        words = [0] * (256 * 8)
        cells = [(0, 0), (5, 3), (40, 17), (62, 64)]
        for tx, ty in cells:
            words[8 * ty + (tx >> 5)] |= 1 << (tx & 31)
        probes = [(tx * 8 + 4, ty * 8 + 4) for tx, ty in cells] + [(6 * 8, 3 * 8), (-1, 0), (2048, 0)]
        expect = [collision_open(words, x, y) if 0 <= x < 2048 else False for x, y in probes]
        script = (
            "import('./prototype/src/game.js').then(({Bitmask}) => {"
            f"const w = new Uint32Array({json.dumps(words)});"
            "const m = new Bitmask(w.buffer);"
            f"console.log(JSON.stringify({json.dumps(probes)}.map(([x,y]) => m.open(x,y))));"
            "});"
        )
        out = subprocess.run(["node", "--input-type=module", "-e", script], cwd=ROOT, capture_output=True, text=True)
        self.assertEqual(out.returncode, 0, out.stderr)
        self.assertEqual(json.loads(out.stdout), expect)


if __name__ == "__main__":
    unittest.main()
