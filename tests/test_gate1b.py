"""Synthetic fixtures only; tests never need ROMs or franchise assets."""
import json
from pathlib import Path
import struct
import sys
import unittest
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'tools'))
from gate1b_refs import read_palette, untile, indexed, reconstruct_layer, pixel_mismatches
from gate1b_runtime_check import decode_oam
from gate1b_native import audit_descriptors
from gate1b_sequences import schedules


class ReferenceTests(unittest.TestCase):
    def test_palette_bit15_is_ignored_and_index_zero_is_transparent(self):
        words=[0x001f,0x03e0,0x7c00,0xffff]+[0]*252
        palette=read_palette(struct.pack('<256H',*words))
        self.assertEqual(palette[:4],[(255,0,0),(0,255,0),(0,0,255),(255,255,255)])
        pixels=list(indexed(bytes([0,1]),(2,1),palette).convert('RGBA').get_flattened_data())
        self.assertEqual(pixels,[(255,0,0,0),(0,255,0,255)])

    def test_four_tile_positions(self):
        linear=untile(bytes([1])*64+bytes([2])*64+bytes([3])*64+bytes([4])*64,16,16)
        self.assertEqual(linear[:16],bytes([1])*8+bytes([2])*8)
        self.assertEqual(linear[8*16:9*16],bytes([3])*8+bytes([4])*8)

    def test_invalid_decode_lengths(self):
        for data,w,h in [(bytes(64),9,8),(bytes(63),8,8),(b'',0,8)]:
            with self.assertRaises(ValueError):untile(data,w,h)
        with self.assertRaises(ValueError):read_palette(bytes(511))

    def test_tile_flip_crop_and_missing_ids(self):
        tile=Image.new('RGBA',(8,8));tile.putpixel((0,0),(255,0,0,255));tile.putpixel((7,7),(0,0,255,255))
        result,missing=reconstruct_layer(struct.pack('<3H',1|1024|2048,0,7),3,1,{1:tile},1,0)
        self.assertEqual(result.size,(23,8))
        self.assertEqual(result.getpixel((6,7)),(255,0,0,255))
        self.assertEqual(missing,{7:1})
        self.assertEqual(result.getpixel((8,0))[3],0)

    def test_alpha_is_part_of_pixel_comparison(self):
        a=Image.new('RGBA',(2,2),(1,2,3,0));b=a.copy();b.putpixel((1,1),(1,2,3,255))
        self.assertEqual(pixel_mismatches(a,b),1)
        with self.assertRaises(ValueError):pixel_mismatches(a,Image.new('RGB',(1,1)))

    def test_oam_one_dimensional_and_flip(self):
        oam=bytearray(struct.pack('<4H',512,0,0,0)*128)
        struct.pack_into('<4H',oam,0,0x2000,0x1000,0,0)
        vram=bytearray(0x18000);vram[0x10000]=9
        result=decode_oam(oam,vram,64)
        self.assertEqual(len(result),1)
        self.assertEqual(result[0]['indices'][7],9)
        self.assertEqual(sum(result[0]['indices']),9)

    def test_oam_two_dimensional_stride(self):
        oam=bytearray(struct.pack('<4H',512,0,0,0)*128)
        struct.pack_into('<4H',oam,0,0x2000,0x4000,0,0) # 16x16
        vram=bytearray(0x18000);vram[0x10000:0x10080]=bytes([3])*128
        vram[0x10400:0x10480]=bytes([7])*128
        result=decode_oam(oam,vram,0)[0]
        self.assertEqual(result['indices'],bytes([3])*128+bytes([7])*128)

    def test_audit_detects_ninth_descriptor(self):
        rom=bytearray(2048)
        for k in range(9):struct.pack_into('<bbBBII',rom,256+k*12,0,0,8,8,0,0x08000400)
        source={'record_address':0,'slots':[{'pointer':0x08000100,'group':0,'slot':0,'frame_count':8}]}
        audit=audit_descriptors(rom,source)
        self.assertFalse(audit['all_counts_match']);self.assertEqual(audit['max_count'],9)

    def test_code_timing_boundaries(self):
        rules={name:frames for _,name,frames,_,_ in schedules()}
        self.assertEqual(rules['idle'],[0]*241+[1]*15)
        self.assertEqual(rules['walk'],[0]*8+[1]*8+[2]*8+[3]*8)
        self.assertEqual(rules['attack_pose_1'],[0]*4+[1]*4+[2]*4+[3]*4)
        self.assertEqual(rules['state_14_initial_and_hold'][128:369],[4]*241)
        self.assertEqual(rules['state_14_initial_and_hold'][369:],[3]*15)


if __name__ == '__main__':unittest.main()
