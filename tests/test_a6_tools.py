"""A6 helper invariants on synthetic bytes (no ROM data, no franchise pixels)."""
import struct
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tools"))
sys.path.insert(0, str(ROOT))

import build_prototype_assets as bpa  # noqa: E402
import extract_ki_projectile as eki  # noqa: E402
import measure_combat as mc  # noqa: E402


def fake_rom(size, patches):
    rom = bytearray(size)
    for addr, data in patches:
        o = addr - 0x08000000
        rom[o:o + len(data)] = data
    return bytes(rom)


def tiled_8bpp(pixels, w, h):
    """Row-major index grid -> GBA 8x8 tiled bytes (row-major tiles, 1D mapping)."""
    out = bytearray(w * h)
    tw = w // 8
    for y in range(h):
        for x in range(w):
            out[((y // 8) * tw + x // 8) * 64 + (y % 8) * 8 + x % 8] = pixels[y * w + x]
    return bytes(out)


class MeasureCombatTests(unittest.TestCase):
    def test_decode_stat_layout(self):
        entry = struct.pack("<iii", 45, 65, 74) + bytes([3, 4, 5, 6, 7, 0, 0, 0]) + struct.pack("<I", 0x81234567)
        rom = fake_rom(mc.STAT_TABLE - 0x08000000 + 3 * mc.STAT_SIZE, [(mc.STAT_TABLE + 2 * mc.STAT_SIZE, entry)])
        s = mc.decode_stat(rom, 2)
        self.assertEqual((s["exp"], s["hp"], s["ai_state"]), (45, 65, 74))
        self.assertEqual((s["STR"], s["POW"], s["END"], s["phys_taken"], s["ki_taken"]), (3, 4, 5, 6, 7))
        self.assertEqual(s["defeat_node"], "0x81234567")

    def test_decode_attack_power_is_fixed_point(self):
        entry = bytes([1, 9, 0, 0]) + struct.pack("<i", 1536)
        rom = fake_rom(mc.ATTACK_TABLE - 0x08000000 + 2 * mc.ATTACK_SIZE, [(mc.ATTACK_TABLE + mc.ATTACK_SIZE, entry)])
        self.assertEqual(mc.decode_attack(rom, 1), {"index": 1, "is_ki": True, "id": 9, "power": 1.5})

    def test_ai_state_reads_top_of_stack(self):
        brain = bytearray(8 + 8 * 5)
        struct.pack_into("<i", brain, 4, 2)
        struct.pack_into("<I", brain, 8 + 4, mc.AI_STATE_TABLE + 8 * 74)
        struct.pack_into("<I", brain, 16 + 4, mc.AI_STATE_TABLE + 8 * 1)
        self.assertEqual(mc.ai_state(bytes(brain)), 1)

    def test_ai_state_rejects_bad_depth(self):
        for depth in (0, -1, 6):
            brain = bytearray(48)
            struct.pack_into("<i", brain, 4, depth)
            self.assertIsNone(mc.ai_state(bytes(brain)))

    def test_runs_drops_open_tail(self):
        self.assertEqual(mc.runs([True, True, False, True, False, False, True, True, True]), [2, 1])
        self.assertEqual(mc.runs([]), [])

    def test_drops_only_decreases(self):
        self.assertEqual(mc.drops([85, 85, 72, 72, 80, 66]), [13, 14])


class KiCaptureTests(unittest.TestCase):
    PALETTE = struct.pack("<256H", *([0] + [i * 0x421 % 0x8000 for i in range(1, 256)]))

    def oam_entry(self, x, y, tile=eki.KI_TILE, bpp8=True, shape=0, size=1, hflip=False, vflip=False, hidden=False):
        a0 = (y & 255) | (0x200 if hidden else 0) | (0x2000 if bpp8 else 0) | (shape << 14)
        a1 = (x & 511) | (0x1000 if hflip else 0) | (0x2000 if vflip else 0) | (size << 14)
        return struct.pack("<HHHH", a0, a1, tile, 0)

    def test_find_ki_signed_coordinates_and_flips(self):
        oam = bytearray(1024)
        oam[0:8] = self.oam_entry(10, 10, tile=5)
        oam[8:16] = self.oam_entry(-4, 200, hflip=True)
        self.assertEqual(eki.find_ki(bytes(oam)), {"x": -4, "y": -56, "hflip": True, "vflip": False})

    def test_find_ki_skips_hidden_and_absent(self):
        oam = bytearray(1024)
        oam[0:8] = self.oam_entry(10, 10, hidden=True)
        self.assertIsNone(eki.find_ki(bytes(oam)))

    def test_find_ki_rejects_unexpected_shape(self):
        oam = bytearray(1024)
        oam[0:8] = self.oam_entry(10, 10, bpp8=False)
        with self.assertRaises(ValueError):
            eki.find_ki(bytes(oam))

    def test_decode_obj_8bpp_untiles_and_flips(self):
        px = [0] * 256
        px[0] = 1                # top-left
        px[9 * 16 + 12] = 2      # inside tile (1, 1)
        tiles = tiled_8bpp(px, 16, 16)
        plain = eki.decode_obj_8bpp(tiles, 16, 16, self.PALETTE, False, False)
        both = eki.decode_obj_8bpp(tiles, 16, 16, self.PALETTE, True, True)
        at = lambda img, x, y: img[(y * 16 + x) * 4:(y * 16 + x) * 4 + 4]  # noqa: E731
        self.assertEqual(at(plain, 0, 0), bytes(eki.rgb555(0x421)) + b"\xff")
        self.assertEqual(at(plain, 12, 9)[3], 255)
        self.assertEqual(at(plain, 1, 0), bytes(4))
        self.assertEqual(at(both, 15, 15), at(plain, 0, 0))
        self.assertEqual(at(both, 3, 6), at(plain, 12, 9))

    def test_cadence_run_length(self):
        self.assertEqual(eki.cadence(["a", "a", "b", "a"]), [["a", 2], ["b", 1], ["a", 1]])
        self.assertEqual(eki.cadence([]), [])

    def test_summarize_reports_exit(self):
        fr = [{"frame": 9 + i, "x": 100 + 3 * i, "y": 70, "player": [80, 70], "hflip": False, "vflip": False}
              for i in range(45)]
        s = eki.summarize({"facing": "RIGHT", "frames": fr})
        self.assertEqual(s["spawn_frame_after_press"], 9)
        self.assertEqual(s["step_px_per_frame"], [(3, 0)])
        self.assertEqual(s["spawn_center_offset_from_player"], [28, 8])
        self.assertEqual(s["end"], "left the 240x160 view")

    def test_summarize_reports_block(self):
        fr = [{"frame": 9 + i, "x": 100, "y": 70 + min(i, 3) * 3, "player": [100, 60], "hflip": False, "vflip": False}
              for i in range(8)]
        self.assertEqual(eki.summarize({"facing": "DOWN", "frames": fr})["end"], "stopped (blocked)")


class SpriteDecodeTests(unittest.TestCase):
    PALETTE = [(i, 255 - i, i // 2) for i in range(256)]

    def test_remap_applies_to_nonzero_only(self):
        px = [0, 1, 2, 3] + [0] * 60
        remap = bytes([7] + [(i + 100) % 256 for i in range(1, 256)])
        rgba = bpa.decode_sprite_frame(tiled_8bpp(px, 8, 8), 8, 8, remap, self.PALETTE, False)
        self.assertEqual(rgba[0:4], bytes(4))   # index 0 stays transparent even though remap[0] = 7
        self.assertEqual(rgba[4:8], bytes(self.PALETTE[101]) + b"\xff")
        self.assertEqual(rgba[12:16], bytes(self.PALETTE[103]) + b"\xff")

    def test_without_remap_and_flipped(self):
        px = [5] + [0] * 63
        rgba = bpa.decode_sprite_frame(tiled_8bpp(px, 8, 8), 8, 8, None, self.PALETTE, True)
        self.assertEqual(rgba[28:32], bytes(self.PALETTE[5]) + b"\xff")
        self.assertEqual(rgba[0:4], bytes(4))

    def test_multi_tile_frame_untiles(self):
        px = [0] * (16 * 32)
        px[31 * 16 + 15] = 9
        rgba = bpa.decode_sprite_frame(tiled_8bpp(px, 16, 32), 16, 32, None, self.PALETTE, False)
        self.assertEqual(rgba[-4:], bytes(self.PALETTE[9]) + b"\xff")

    def test_rejects_bad_size(self):
        with self.assertRaises(ValueError):
            bpa.decode_sprite_frame(bytes(10), 8, 8, None, self.PALETTE, False)


if __name__ == "__main__":
    unittest.main()
