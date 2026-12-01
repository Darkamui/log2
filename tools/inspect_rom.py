"""Read-only GBA ROM identification. Never writes ROM contents to disk."""
import argparse
import hashlib
import json
from pathlib import Path
import zipfile

MAX_ROM = 32 * 1024 * 1024

def inspect(data):
    if len(data) < 0xc0:
        raise ValueError('File too small for GBA header')
    expected = (-sum(data[0xa0:0xbd]) - 0x19) & 255
    return {
        'size_bytes': len(data),
        'title': data[0xa0:0xac].rstrip(b'\0').decode('ascii', 'replace'),
        'game_code': data[0xac:0xb0].decode('ascii', 'replace'),
        'maker_code': data[0xb0:0xb2].decode('ascii', 'replace'),
        'software_version': data[0xbc],
        'header_complement_valid': expected == data[0xbd],
        'fixed_header_byte_valid': data[0xb2] == 0x96,
        'sha256': hashlib.sha256(data).hexdigest(),
        'sha1': hashlib.sha1(data).hexdigest(),
        'note': 'Header and hashes only; authenticity and extractor compatibility not established.'
    }

def read_rom(path):
    if path.suffix.lower() == '.zip':
        with zipfile.ZipFile(path) as z:
            entries = [x for x in z.infolist() if not x.is_dir() and x.filename.lower().endswith('.gba')]
            if len(entries) != 1:
                raise ValueError('ZIP must contain exactly one .gba entry; select the intended ROM locally.')
            entry = entries[0]
            if entry.file_size > MAX_ROM:
                raise ValueError('ROM exceeds 32 MiB inspection limit')
            return z.read(entry), entry.filename
    if path.suffix.lower() != '.gba':
        raise ValueError('Expected a .gba or .zip file')
    if path.stat().st_size > MAX_ROM:
        raise ValueError('ROM exceeds 32 MiB inspection limit')
    return path.read_bytes(), path.name

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('path', type=Path)
    args = parser.parse_args()
    try:
        data, entry = read_rom(args.path)
        result = inspect(data)
        result['entry'] = entry
        print(json.dumps(result, indent=2))
    except (OSError, ValueError, zipfile.BadZipFile, RuntimeError) as exc:
        parser.exit(1, f'Inspection failed: {exc}\n')

if __name__ == '__main__':
    main()
