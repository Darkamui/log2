"""Behaviour trees, on a made-up ROM."""
import struct
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
from extract_scene import BASE, Rom  # noqa: E402
from extract_tables import node  # noqa: E402


class Tree(unittest.TestCase):
    def rom(self, *parts):
        b = bytearray(0x400)
        for at, words in parts:
            struct.pack_into(f"<{len(words)}i", b, at, *words)
        return Rom(bytes(b))

    def test_children_and_numbers(self):
        rom = self.rom(
            (0x10, (0x801D749, 0, 0, 6400, BASE + 0x40, BASE + 0x60)),       # ifSpottedPlayer number, two children
            (0x40, (0, 0x801AB65, 0, 75)),                                  # changeState, by its second function
            (0x60, (0x801B63F, 0, 0, 2, BASE + 0x80, BASE + 0xA0)),          # sequence of two
            (0x80, (0x801BBAD, 0, 0, -3)), (0xA0, (0x801A98D, 0, 0)))
        self.assertEqual(node(rom, BASE + 0x10), ["ifSpottedPlayer", 6400, ["changeState", 75], ["sequence", ["wait", -3], ["patrol"]]])

    def test_odd_nodes(self):
        rom = self.rom((0x10, (0, 0, 0)), (0x20, (0x8099999, 0, 0)))
        self.assertEqual(node(rom, BASE + 0x10), ["null"])
        self.assertEqual(node(rom, BASE + 0x20), ["node_8099999"])
        self.assertEqual(node(rom, 0), ["null"])


if __name__ == "__main__":
    unittest.main()
