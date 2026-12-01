"""Read-only header/8-MiB-window survey; never exports or patches ROM bytes."""
import argparse
import hashlib
import json
from pathlib import Path

if __package__:
    from .inspect_rom import inspect, read_rom
else:
    from inspect_rom import inspect, read_rom


def survey(data):
    # Reuse the supplied header's logo bytes, rather than embedding ROM content.
    logo = data[4:0xa0]
    candidates = []
    start = 0
    while logo and (hit := data.find(logo, start)) >= 0:
        base = hit - 4
        if base >= 0 and base + 0xc0 <= len(data):
            header = inspect(data[base:base + 0xc0])
            candidates.append({
                'offset_hex': hex(base),
                **{key: header[key] for key in ('title', 'game_code',
                    'software_version', 'header_complement_valid', 'fixed_header_byte_valid')}
            })
        start = hit + 1
    size = 8 * 1024 * 1024
    windows = [{
        'offset_hex': hex(base), 'length': size,
        'sha1': hashlib.sha1(data[base:base + size]).hexdigest(),
        'sha256': hashlib.sha256(data[base:base + size]).hexdigest()
    } for base in range(0, len(data) - size + 1, size)]
    return {
        'sha256': hashlib.sha256(data).hexdigest(),
        'logo_matched_header_candidates': candidates,
        'aligned_8mib_windows': windows,
        'limitations': 'Header candidates and aligned-window hashes only. Absence does not '
                        'exclude embedded data. No decoder, relocation analysis, or slice export.'
    }


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('rom', type=Path)
    args = parser.parse_args()
    data, _ = read_rom(args.rom)
    print(json.dumps(survey(data), indent=2))
