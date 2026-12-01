"""Compare existing mGBA memory evidence with extracted frames, without playing the game."""
import argparse
import hashlib
import json
from pathlib import Path
import struct
from PIL import Image, ImageDraw
from gate1b_refs import untile, read_palette, indexed

SIZES = (((8, 8), (16, 16), (32, 32), (64, 64)),
         ((16, 8), (32, 8), (32, 16), (64, 32)),
         ((8, 16), (8, 32), (16, 32), (32, 64)))


def decode_oam(oam, vram, dispcnt):
    result = []
    for slot in range(128):
        a, b, c, _ = struct.unpack_from('<4H', oam, slot * 8)
        if a & 0x100 or a & 0x200 or not a & 0x2000 or a >> 14 == 3:
            continue  # This verifier handles non-affine, visible, 8bpp sprites only.
        width, height = SIZES[a >> 14][b >> 14]
        start = 0x10000 + (c & 1022) * 32
        if dispcnt & 64:
            tiled = vram[start:start + width * height]
        else:
            tiled = b''.join(vram[start + row * 1024:start + row * 1024 + width * 8]
                             for row in range(height // 8))
        if len(tiled) != width * height:
            raise ValueError('OAM tile outside captured VRAM')
        image = Image.frombytes('L', (width, height), untile(tiled, width, height))
        if b & 0x1000:
            image = image.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
        if b & 0x2000:
            image = image.transpose(Image.Transpose.FLIP_TOP_BOTTOM)
        x, y = b & 511, a & 255
        result.append({'oam_slot': slot, 'x': x if x < 256 else x - 512,
                       'y': y if y < 160 else y - 256, 'width': width, 'height': height,
                       'tile_index': c & 1022, 'indices': image.tobytes(), 'priority': (c >> 10) & 3})
    return result


def check(stem, source, output):
    output.mkdir(parents=True, exist_ok=True)
    evidence = {}
    def read(suffix):
        path = Path(str(stem) + suffix)
        data = path.read_bytes()
        evidence[path.as_posix()] = hashlib.sha256(data).hexdigest()
        return data
    iwram, ewram = read('-iwram.bin'), read('-ewram.bin')
    oam, vram, pal, registers = read('-oam.bin'), read('-vram.bin'), read('-palette.bin'), read('-registers.bin')
    screenshot = Image.open(Path(str(stem) + '.png')).convert('RGBA')
    player = struct.unpack_from('<I', iwram, 0x1fa8)[0]
    offset = player - 0x02000000
    if not 0 <= offset < len(ewram) - 0x160:
        raise ValueError('Expected player object in captured EWRAM')
    record, group_pointer = struct.unpack_from('<II', ewram, offset + 0x48)
    facing = ewram[offset + 0x10]
    frame = struct.unpack_from('<H', ewram, offset + 0x14)[0]
    group = (group_pointer - record - 0x4c) // 16
    provenance = json.loads((source / 'source.json').read_text())
    assert record == 0x08000000 + provenance['record_address'], 'Snapshot uses another sprite'
    matches = []
    palette = read_palette(pal[512:])
    source_pal = (source.parent / 'obj_palette.rgb555le.bin').read_bytes()
    manifest = json.loads((source / 'manifest.json').read_text())
    active = next(f for f in manifest['Frames'] if (f['Group'], f['Slot'], f['Index']) == (group, facing, frame))
    raw = (source / 'bin' / (active['File'] + '.bin')).read_bytes()
    expected = Image.frombytes('L', (active['Width'], active['Height']), untile(raw, active['Width'], active['Height']))
    if active['Flipped']:
        expected = expected.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
    if provenance['colour_remap']:
        raise ValueError('Explicit remap support required for this verifier')
    colors_used = sorted(set(expected.tobytes()) - {0})
    for entry in decode_oam(oam, vram, struct.unpack_from('<H', registers)[0]):
        if (entry['width'], entry['height']) != expected.size or entry['indices'] != expected.tobytes():
            continue
        rendered = indexed(entry.pop('indices'), expected.size, palette).convert('RGBA')
        actual = screenshot.crop((entry['x'], entry['y'], entry['x'] + rendered.width, entry['y'] + rendered.height))
        opaque = [(x, y) for y in range(rendered.height) for x in range(rendered.width) if rendered.getpixel((x, y))[3]]
        mismatches = sum(rendered.getpixel(p)[:3] != actual.getpixel(p)[:3] for p in opaque)
        entry.update(opaque_pixels=len(opaque), screenshot_opaque_pixel_mismatches=mismatches)
        matches.append(entry)
        rendered.save(output / 'active_frame_from_oam.png')
        actual.save(output / 'emulator_crop.png')
        sheet = Image.new('RGB', (360, 170), '#22222c')
        draw = ImageDraw.Draw(sheet)
        for x, title, image in [(8, 'ROM frame', Image.open(source / 'png' / (active['File'] + '.png'))),
                                (126, 'mGBA OAM/VRAM', rendered), (244, 'mGBA screen', actual)]:
            draw.text((x, 8), title, fill='white')
            enlarged = image.convert('RGBA').resize((image.width * 3, image.height * 3), Image.Resampling.NEAREST)
            sheet.paste(enlarged, (x, 32), enlarged)
        draw.text((8, 140), f'G{group} direction {facing} F{frame}; opaque mismatches: {mismatches}', fill='white')
        sheet.save(output / 'comparison.png')
    result = {'snapshot': str(stem), 'sprite_id': provenance['sprite_id'], 'player_address': player,
              'map_zone_area_runtime_variant': list(iwram[0x2080:0x2083]),
              'active_group': group, 'active_direction_slot': facing, 'active_frame': frame,
              'used_obj_palette_indices': colors_used,
              'used_palette_rgb555_mismatches': [i for i in colors_used
                  if (int.from_bytes(source_pal[i*2:i*2+2], 'little') & 0x7fff) !=
                     (int.from_bytes(pal[512+i*2:514+i*2], 'little') & 0x7fff)],
              'palette_note': 'RGB555 ignores bit 15; raw ROM words remain preserved separately.',
              'matching_oam_entries': matches, 'memory_sha256': evidence,
              'limitation': 'One captured frame; does not prove animation timing or unvisited map/enemy rendering.'}
    (output / 'validation.json').write_text(json.dumps(result, indent=2) + '\n')
    if not matches:
        raise ValueError('Active ROM frame not found in captured OAM/VRAM')
    print(json.dumps(result, indent=2))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(__doc__)
    parser.add_argument('snapshot', type=Path); parser.add_argument('source', type=Path); parser.add_argument('output', type=Path)
    args = parser.parse_args()
    check(args.snapshot, args.source, args.output)
