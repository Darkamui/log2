"""Render sequences from inspected native animation rules; keep tick and timing caveats."""
import argparse
import hashlib
import itertools
import json
from fractions import Fraction
from pathlib import Path
from PIL import Image


def schedules():
    # Tick zero is the Enter state. Each subsequent tick is one Update call.
    return [
        (0, 'idle', [int((t & 255) > 240) for t in range(256)], 0x7570, 'Loop, unless interrupted.'),
        (1, 'walk', [(t & 31) >> 3 for t in range(32)], 0x7532, 'Loop while this state remains active.'),
        (2, 'reaction_2', [t >> 3 for t in range(32)], 0xe222, 'Returns to idle at update 32.'),
        (3, 'reaction_3', [t >> 4 for t in range(64)], 0xe142, 'Calls previous-state handler at update 64.'),
        (4, 'reaction_4', [t >> 4 for t in range(64)], 0xe10a, 'Returns to idle at update 64.'),
        (5, 'ki_single', [0]*16+[1]*16, 0x14df4, 'Player state 34, no continuation request; returns to idle at update 32.'),
        (5, 'ki_conditional_repeat', [0]*16+[1]*16+[2]*16+[1]*16, 0x14df4,
         'Illustrative branch: continuation flag and sufficient energy permit alternating frames 1/2 every 16 calls. Not an unconditional loop.'),
        (6, 'attack_pose_1', [t >> 2 for t in range(16)], 0xe19c, 'Wolf melee uses state 6. Player/shared poses require their own dispatch conditions.'),
        (7, 'attack_pose_2', [t >> 2 for t in range(16)], 0xe19c, 'Shared pose handler; not proof this costume reaches this action during normal play.'),
        (8, 'attack_pose_3', [t >> 2 for t in range(16)], 0xe19c, 'Shared pose handler; not proof this costume reaches this action during normal play.'),
        (11, 'state_11', [0]*17+[1]*80, 0xe80a, 'Returns to idle at update 97; semantic action name unresolved.'),
        (12, 'state_12', [(t & 31) >> 3 for t in range(32)], 0xe7b4, 'Loop; semantic action name unresolved.'),
        (13, 'state_13', [(t & 31) >> 3 for t in range(32)], 0xe7d8, 'Loop; semantic action name unresolved.'),
        (14, 'state_14_initial_and_hold', [t >> 5 if t < 128 else (4 if ((t+128)&255)<241 else 3)
                                         for t in range(384)], 0xe884,
         'Initial frames 0..3 then frame 4 with periodic frame 3; 384-call excerpt, not a seamless full state loop.'),
        (17, 'state_17', [(t & 127) >> 6 for t in range(128)], 0x1a2b8, 'Loop; semantic action name unresolved.'),
    ]


def build(source, output, rom):
    data = rom.read_bytes()
    assert hashlib.sha256(data).hexdigest() == '6e6c370c339ec9171cb1956adf837a0d342a197f78964882ef46c3086656ff75'
    results = []
    for sid in (57, 146):
        root = source / f'sprite_{sid:03}'
        meta = json.loads((root/'frames.json').read_text())
        frames = {(f['group'],f['slot'],f['frame']):f for f in meta['frames']}
        minx,miny,maxx,maxy = meta['anchor_bounds']
        dest = output/f'sprite_{sid:03}'/'code_sequences'; dest.mkdir(parents=True,exist_ok=True)
        sequences = []
        for group,name,indices,address,note in schedules():
            for slot,direction in enumerate(('down','up','left','right')):
                if not all((group,slot,index) in frames for index in set(indices)):
                    continue
                runs = [(index,len(list(values))) for index,values in itertools.groupby(indices)]
                images = []
                for index,ticks in runs:
                    frame = frames[group,slot,index]
                    image = Image.open(root/'indexed'/(frame['file']+'.png')).convert('RGBA')
                    canvas = Image.new('RGBA',(maxx-minx,maxy-miny))
                    canvas.alpha_composite(image,(frame['source_x']-minx,frame['source_y']-miny))
                    images.append(canvas)
                filename = f'g{group:02}_{name}_{direction}.png'
                images[0].save(dest/filename,save_all=True,append_images=images[1:],
                               duration=[Fraction(ticks*1000,60) for _,ticks in runs],loop=0,disposal=0,blend=0)
                sequences.append({'group':group,'name':name,'direction':direction,'file':filename,
                    'tick_zero':'Enter state before first Update call',
                    'frame_runs':[{'frame':index,'update_calls':ticks} for index,ticks in runs],
                    'native_update_address':0x08000000+address,
                    'native_first_16_bytes_sha256':hashlib.sha256(data[address:address+16]).hexdigest(),
                    'evidence':'reviews/1B/native-animation/', 'classification':'code-derived',
                    'runtime_sequence_verified':False,'preview_updates_per_second':60,
                    'preview_note':'Nominal 60 updates/s for viewing; tick counts are authoritative. PNG repeats excerpts for review.',
                    'conditions':note})
        (dest/'sequences.json').write_text(json.dumps(sequences,indent=2)+'\n')
        results.append({'sprite':sid,'code_derived_direction_sequences':len(sequences)})
    return results


if __name__ == '__main__':
    p=argparse.ArgumentParser(__doc__)
    p.add_argument('references',type=Path);p.add_argument('output',type=Path);p.add_argument('rom',type=Path)
    a=p.parse_args();print(json.dumps(build(a.references,a.output,a.rom),indent=2))
