"""Build original-reference sheets and independently reconstruct exported tile data.

Only Pillow is required. Inputs and outputs contain copyrighted source data and
must remain in ignored local directories. This does not generate remastered art.
"""
import argparse
from collections import Counter
import hashlib
import json
import math
from pathlib import Path
import struct

from PIL import Image, ImageChops, ImageDraw

ROOT = Path(__file__).resolve().parent.parent


def write_json(path, value):
    path.write_text(json.dumps(value, indent=2) + '\n', encoding='utf-8')


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read_palette(data):
    if len(data) != 512:
        raise ValueError('A GBA 256-color palette must contain 512 bytes')
    return [tuple(((v >> shift) & 31) * 33 >> 2 for shift in (0, 5, 10))
            for (v,) in struct.iter_unpack('<H', data)]


def untile(data, width, height):
    if width % 8 or height % 8 or width <= 0 or height <= 0 or len(data) != width * height:
        raise ValueError('Expected a complete 8bpp tiled image with 8-pixel dimensions')
    linear = bytearray(len(data))
    for y in range(height):
        for x in range(width):
            linear[y * width + x] = data[((y // 8) * (width // 8) + x // 8) * 64 + (y % 8) * 8 + x % 8]
    return bytes(linear)


def indexed(data, size, palette):
    out = Image.frombytes('P', size, data)
    out.putpalette([c for rgb in palette for c in rgb])
    out.info['transparency'] = 0
    return out


def checker(size):
    out = Image.new('RGBA', size, (215, 215, 215, 255))
    draw = ImageDraw.Draw(out)
    for y in range(0, size[1], 8):
        for x in range(0, size[0], 8):
            if (x // 8 + y // 8) % 2:
                draw.rectangle((x, y, x + 7, y + 7), fill=(175, 175, 175, 255))
    return out


def pixel_mismatches(a, b):
    a, b = a.convert('RGBA'), b.convert('RGBA')
    if a.size != b.size:
        raise ValueError(f'Image size mismatch: {a.size} vs {b.size}')
    return sum(x != y for x, y in zip(a.get_flattened_data(), b.get_flattened_data()))


def palette_bundle(source, output):
    output.mkdir(parents=True, exist_ok=True)
    result = {}
    for name in ('obj', 'bg'):
        path = source / f'{name}_palette.rgb555le.bin'
        raw = path.read_bytes()
        colors = read_palette(raw)
        words = [v for (v,) in struct.iter_unpack('<H', raw)]
        records = [{'index': i, 'rgb555_word': words[i], 'rgb8': c,
                    'transparent_for_sprite_or_bg_tile': i == 0} for i, c in enumerate(colors)]
        write_json(output / f'{name}_palette.json', {'source': path.relative_to(ROOT).as_posix(),
                   'sha256': sha(path), 'conversion': '(channel5 * 33) >> 2', 'colors': records})
        swatches = Image.new('RGB', (16 * 48, 16 * 40 + 30), '#22222c')
        draw = ImageDraw.Draw(swatches)
        draw.text((8, 8), f'{name.upper()} original RGB555 palette; index 0 shown literally (transparent in tiles)', fill='white')
        for i, color in enumerate(colors):
            x, y = (i % 16) * 48, (i // 16) * 40 + 30
            draw.rectangle((x, y, x + 47, y + 25), fill=color)
            draw.text((x + 3, y + 26), str(i), fill='white')
        swatches.save(output / f'{name}_palette_labelled.png')
        gpl = 'GIMP Palette\nName: LoG II ALFE original ' + name + '\nColumns: 16\n# Index 0 is transparent in sprite/tile use\n'
        gpl += '\n'.join(f'{r} {g} {b} index_{i:03}' for i, (r, g, b) in enumerate(colors)) + '\n'
        (output / f'{name}_palette.gpl').write_text(gpl)
        result[name] = colors
    return result


def sprites(source, output, ids):
    palettes = palette_bundle(source, output / 'palettes')
    results = []
    labels = {0: 'stand', 1: 'walk', 2: 'reaction pose', 3: 'reaction pose', 4: 'reaction pose',
              5: 'ki pose', 6: 'attack pose 1', 7: 'attack pose 2', 8: 'attack pose 3',
              18: 'beam pose', 19: 'spirit-bomb / grab pose'}
    for sid in ids:
        folder = source / f'sprite_{sid:03}'
        target = output / folder.name
        target.mkdir(parents=True, exist_ok=True)
        for sub in ('indexed', 'sheets', 'sequences'):
            (target / sub).mkdir(exist_ok=True)
        manifest = json.loads((folder / 'manifest.json').read_text())
        provenance = json.loads((folder / 'source.json').read_text())
        assert len(manifest['Frames']) == provenance['expected_descriptors']
        remap = (folder / 'colour_remap.bin').read_bytes() if provenance['colour_remap'] else None
        images, mismatches, metadata = {}, [], []
        source_frames = {(f['group'], f['slot'], f['frame']): f for f in provenance['frames']}
        for frame in manifest['Frames']:
            name = frame['File']
            raw_file = folder / 'bin' / (name + '.bin')
            linear = untile(raw_file.read_bytes(), frame['Width'], frame['Height'])
            if remap:
                linear = bytes(remap[x] if x else 0 for x in linear)
            im = indexed(linear, (frame['Width'], frame['Height']), palettes['obj'])
            if frame['Flipped']:
                im = im.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
            im.save(target / 'indexed' / (name + '.png'), transparency=0)
            rgba = im.convert('RGBA')
            upstream = Image.open(folder / 'png' / (name + '.png')).convert('RGBA')
            count = pixel_mismatches(rgba, upstream)
            if count:
                mismatches.append({'frame': name, 'pixels': count, 'remap_expected': remap is not None})
            images[name] = rgba
            pixels = list(rgba.get_flattened_data())
            meta = dict(source_frames[(frame['Group'], frame['Slot'], frame['Index'])])
            meta.update(file=name, raw_sha256=sha(raw_file), original_png_sha256=sha(folder / 'png' / (name + '.png')),
                        indexed_png_sha256=sha(target / 'indexed' / (name + '.png')),
                        rgba_pixel_sha256=hashlib.sha256(rgba.tobytes()).hexdigest(),
                        transparent_pixels=sum(p[3] == 0 for p in pixels), used_palette_indices=sorted(set(im.tobytes())),
                        alpha_bbox=rgba.getchannel('A').getbbox(), direction=['down', 'up', 'left', 'right'][frame['Slot']])
            metadata.append(meta)
        all_frames = manifest['Frames']
        minx = min(f['X'] for f in all_frames)
        miny = min(f['Y'] for f in all_frames)
        maxx = max(f['X'] + f['Width'] for f in all_frames)
        maxy = max(f['Y'] + f['Height'] for f in all_frames)
        canvas_size = (maxx - minx, maxy - miny)
        all_cells = []
        sequence_records = []
        for group in range(provenance['group_count']):
            group_frames = [f for f in all_frames if f['Group'] == group]
            ncols = max([f['Index'] + 1 for f in group_frames] or [1])
            cellw, cellh = max(64, canvas_size[0] + 10), canvas_size[1] + 31
            sheet = Image.new('RGBA', (100 + ncols * cellw, 58 + 4 * cellh), '#22222c')
            draw = ImageDraw.Draw(sheet)
            label = labels.get(group, 'unidentified pose')
            draw.text((8, 6), f'Sprite {sid} / group {group:02} / {label} (source-derived label)', fill='white')
            draw.text((8, 22), 'Source array order; shared origin cross. No runtime timing claim.', fill='white')
            for slot, direction in enumerate(('down', 'up', 'left', 'right')):
                selected = sorted([f for f in group_frames if f['Slot'] == slot], key=lambda f: f['Index'])
                draw.text((7, 58 + slot * cellh + 10), direction, fill='white')
                anchored = []
                for frame in selected:
                    image = images[frame['File']]
                    x, y = 100 + frame['Index'] * cellw, 58 + slot * cellh
                    cell = checker(canvas_size)
                    cell.alpha_composite(image, (frame['X'] - minx, frame['Y'] - miny))
                    mark = ImageDraw.Draw(cell)
                    mark.line((-minx - 2, -miny, -minx + 2, -miny), fill='red')
                    mark.line((-minx, -miny - 2, -minx, -miny + 2), fill='red')
                    sheet.alpha_composite(cell, (x, y))
                    draw.text((x, y + canvas_size[1] + 2), f'f{frame["Index"]} {frame["Width"]}x{frame["Height"]}', fill='white')
                    draw.text((x, y + canvas_size[1] + 15), f'{frame["X"]},{frame["Y"]}', fill='#bfc9d9')
                    transparent = Image.new('RGBA', canvas_size)
                    transparent.alpha_composite(image, (frame['X'] - minx, frame['Y'] - miny))
                    anchored.append(transparent)
                if anchored:
                    # APNG is lossless; preview speed is explicit, never asserted to be game timing.
                    name = f'g{group:02}_{direction}_array-preview.png'
                    anchored[0].save(target / 'sequences' / name, save_all=True, append_images=anchored[1:],
                                     duration=120, loop=0, disposal=0, blend=0)
                    sequence_records.append({'group': group, 'direction': direction, 'file': name,
                        'source_order': [f['File'] for f in selected], 'preview_ms_per_descriptor': 120,
                        'runtime_duration_ticks': None, 'runtime_order_verified': False})
            sheet.convert('RGB').save(target / 'sheets' / f'g{group:02}_native.png')
            sheet.resize((sheet.width * 3, sheet.height * 3), Image.Resampling.NEAREST).convert('RGB').save(target / 'sheets' / f'g{group:02}_3x.png')
            all_cells.append(sheet.convert('RGB'))
        overview = Image.new('RGB', (max(i.width for i in all_cells), sum(i.height for i in all_cells)), '#22222c')
        y = 0
        for im in all_cells:
            overview.paste(im, (0, y)); y += im.height
        overview.save(target / 'all_groups_native.png')
        write_json(target / 'frames.json', {'sprite': sid, 'anchor_bounds': [minx, miny, maxx, maxy], 'frames': metadata})
        write_json(target / 'sequences.json', sequence_records)
        summary = {'sprite': sid, 'descriptors': len(metadata), 'groups': provenance['group_count'],
                   'nonempty_direction_slots': len(sequence_records), 'unique_rgba_frames': len({f['rgba_pixel_sha256'] for f in metadata}),
                   'independent_decode_mismatches': mismatches, 'canvas': canvas_size,
                   'widths_heights': sorted({(f['width'], f['height']) for f in metadata})}
        write_json(target / 'validation.json', summary)
        results.append(summary)
    return results


def reconstruct_layer(entries, cols, rows, tile_lookup, offset_x=0, offset_y=0):
    if len(entries) != cols * rows * 2:
        raise ValueError('Tilemap length does not match grid dimensions')
    canvas = Image.new('RGBA', (cols * 8 - offset_x, rows * 8 - offset_y))
    missing = Counter()
    for cell, (value,) in enumerate(struct.iter_unpack('<H', entries)):
        tile_id = value & 1023
        if tile_id == 0:
            continue
        if tile_id not in tile_lookup:
            missing[tile_id] += 1
            continue
        tile = tile_lookup[tile_id]
        if value & 1024:
            tile = tile.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
        if value & 2048:
            tile = tile.transpose(Image.Transpose.FLIP_TOP_BOTTOM)
        canvas.alpha_composite(tile, ((cell % cols) * 8 - offset_x, (cell // cols) * 8 - offset_y))
    return canvas, dict(missing)


def map_bundle(source, output):
    output.mkdir(parents=True, exist_ok=True)
    palettes = palette_bundle(source, output / 'palettes')
    meta = json.loads((source / 'map.json').read_text())
    lookup, records = {}, json.loads((source / 'tileset_slots.json').read_text())
    banks = {x['bank']: (source / 'atlas' / f'bank_{x["bank"]:03}.bin').read_bytes() for x in records}
    for rec in records:
        start = rec['tile'] * 64
        tile = banks[rec['bank']][start:start + 64]
        if len(tile) != 64:
            raise ValueError('Atlas tile outside decoded bank')
        lookup[rec['slot']] = indexed(tile, (8, 8), palettes['bg']).convert('RGBA')
    animations = json.loads((source / 'animated_tiles.json').read_text())
    for sequence in animations:
        data = (source / sequence['phases'][0]['file']).read_bytes()
        for i in range(sequence['tile_count']):
            lookup[sequence['tile_start'] + i] = indexed(data[i * 64:(i + 1) * 64], (8, 8), palettes['bg']).convert('RGBA')
        strip_width = sequence['tile_count'] * 8
        phase_images = []
        phase_sheet = Image.new('RGB', (max(320, strip_width*4+100), 36+len(sequence['phases'])*54), '#22222c')
        pd = ImageDraw.Draw(phase_sheet)
        pd.text((8, 8), 'All animated tile phases; runtime timing unknown', fill='white')
        for phase in sequence['phases']:
            raw = (source / phase['file']).read_bytes()
            strip = indexed(untile(raw, strip_width, 8), (strip_width, 8), palettes['bg']).convert('RGBA')
            strip.save(output / f'animated_sequence{sequence["index"]}_phase{phase["phase"]}_native.png')
            phase_images.append(strip)
            y = 36+phase['phase']*54
            pd.text((8,y+8), f'phase {phase["phase"]}', fill='white')
            enlarged = strip.resize((strip.width*4,32),Image.Resampling.NEAREST)
            phase_sheet.paste(enlarged,(100,y),enlarged)
        phase_sheet.save(output / f'animated_sequence{sequence["index"]}_all_phases.png')
        phase_images[0].save(output / f'animated_sequence{sequence["index"]}_array_preview.png',
                            save_all=True, append_images=phase_images[1:], duration=250, loop=0, disposal=0, blend=0)
    tiles = Image.new('RGB', (16 * 52, math.ceil(len(lookup) / 16) * 52 + 30), '#22222c')
    td = ImageDraw.Draw(tiles)
    td.text((8, 7), 'Original map tile slots / 4x nearest-neighbor / animation phase 0', fill='white')
    for i, (tile_id, tile) in enumerate(sorted(lookup.items())):
        x, y = i % 16 * 52, i // 16 * 52 + 30
        tiles.paste(tile.resize((32, 32), Image.Resampling.NEAREST), (x, y), tile.resize((32, 32), Image.Resampling.NEAREST))
        td.text((x, y + 34), str(tile_id), fill='white')
    tiles.save(output / 'tileset_labelled_4x.png')
    native_tiles = Image.new('RGB', (16*36, math.ceil(len(lookup)/16)*30+30), '#22222c')
    nd = ImageDraw.Draw(native_tiles)
    nd.text((8,7),'Original tile slots / native 8x8 / phase 0',fill='white')
    for i,(tile_id,tile) in enumerate(sorted(lookup.items())):
        x,y=i%16*36,i//16*30+30
        native_tiles.paste(tile,(x,y),tile);nd.text((x,y+10),str(tile_id),fill='white')
    native_tiles.save(output/'tileset_labelled_native.png')
    layers, checks = {}, []
    for layer in meta['layers']:
        if layer['cols'] is None:
            raise ValueError('This independent renderer requires tiled layers')
        i = layer['index']
        raw = (source / f'layer{i}_tilemap.u16le.bin').read_bytes()
        im, missing = reconstruct_layer(raw, layer['cols'], layer['rows'], lookup, layer['offset_x'], layer['offset_y'])
        im.save(output / f'layer{i}_reconstructed.png')
        layers[i] = im
        checks.append({'layer': i, 'missing_tile_ids': missing, 'upstream_pixel_mismatches': pixel_mismatches(im, Image.open(source / f'layer{i}.png'))})
    canvas = Image.new('RGBA', (max(x.width for x in layers.values()), max(x.height for x in layers.values())))
    blend = meta['bg_blend_config'] & 0xffff
    if blend & 0x3f:
        raise ValueError('Explicit blend implementation required for this map')
    for layer in sorted(meta['layers'], key=lambda x: (x['priority'], x['index']), reverse=True):
        canvas.alpha_composite(layers[layer['index']])
    canvas.save(output / 'reconstructed_layers_full.png')
    original = Image.open(source / 'upstream_editor_composite.png').convert('RGBA')
    comparison = Image.new('RGB', (canvas.width*2, canvas.height+32), '#22222c')
    cd = ImageDraw.Draw(comparison)
    cd.text((8,8),'Legacy export from ROM',fill='white')
    cd.text((canvas.width+8,8),'Independent reconstruction from raw tiles + tilemaps',fill='white')
    comparison.paste(original,(0,32),original)
    comparison.paste(canvas,(canvas.width,32),canvas)
    comparison.save(output/'source_vs_reconstructed_native.png')
    comparison.resize((comparison.width*2,comparison.height*2),Image.Resampling.NEAREST).save(output/'source_vs_reconstructed_2x.png')
    bounds = (0, 0, meta['pixel_width'], meta['pixel_height'])
    canvas.crop(bounds).save(output / 'reconstructed_layers_bounds.png')
    entities = json.loads((source / 'entities.json').read_text())
    decorated = canvas.copy()
    decoration_count = 0
    for entry in entities:
        if entry['kind'] == 'Decoration':
            e = entry['data']
            path = source / 'decorations' / f'{e["SourceAddress"]:06X}.png'
            if not path.exists():
                raise ValueError(f'Missing decoration: {path}')
            decorated.alpha_composite(Image.open(path).convert('RGBA'), (e['X'], e['Y']))
            decoration_count += 1
    decorated.crop(bounds).save(output / 'reconstructed_with_decorations.png')
    annotated = decorated.crop(bounds).convert('RGB')
    draw = ImageDraw.Draw(annotated)
    for entry in entities:
        e = entry['data']; x, y = e['X'], e['Y']
        color = '#ff5151' if entry['kind'] == 'Enemy' else '#5ce0ff'
        draw.ellipse((x - 3, y - 3, x + 3, y + 3), outline=color, width=2)
        draw.text((x + 4, y), f'{entry["kind"]} {e["TypeId"]} ({x},{y})', fill=color, stroke_width=1, stroke_fill='black')
    annotated.save(output / 'entities_labelled.png')
    collision = (source / 'collision.bin').read_bytes()
    if len(collision) != 8192:
        raise ValueError('Collision grid must contain 65536 bits')
    mask = Image.frombytes('L', (256, 256), bytes(255 if collision[i // 8] & (1 << (i % 8)) else 0 for i in range(65536)))
    mask.save(output / 'collision_256x256.png')
    overlay = decorated.crop(bounds).convert('RGBA')
    blocked = Image.new('RGBA', overlay.size)
    bd = ImageDraw.Draw(blocked)
    for y in range(math.ceil(overlay.height / 8)):
        for x in range(math.ceil(overlay.width / 8)):
            if mask.getpixel((x, y)) == 0:
                bd.rectangle((x * 8, y * 8, x * 8 + 7, y * 8 + 7), fill=(255, 0, 0, 80))
    Image.alpha_composite(overlay, blocked).save(output / 'collision_overlay.png')
    result = {'map_index': meta['index'], 'variation_index': meta['variation_index'], 'size': list(bounds[2:]),
              'tiles': len(lookup), 'static_tile_slots': len(records), 'animated_sequences': animations,
              'layers': checks, 'decorations': decoration_count,
              'upstream_editor_composite_pixel_mismatches': pixel_mismatches(canvas, Image.open(source / 'upstream_editor_composite.png')),
              'note': 'Untinted independent tilemap reconstruction. Runtime entities are metadata, not baked into the static map.'}
    write_json(output / 'validation.json', result)
    return result


def main():
    p = argparse.ArgumentParser(__doc__)
    sub = p.add_subparsers(dest='mode', required=True)
    s = sub.add_parser('sprites'); s.add_argument('source', type=Path); s.add_argument('output', type=Path); s.add_argument('ids', type=int, nargs='+')
    m = sub.add_parser('map'); m.add_argument('source', type=Path); m.add_argument('output', type=Path)
    a = p.parse_args()
    source, output = a.source.resolve(), a.output.resolve()
    result = sprites(source, output, a.ids) if a.mode == 'sprites' else map_bundle(source, output)
    print(json.dumps(result, indent=2))


if __name__ == '__main__':
    main()
