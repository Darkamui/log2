"""Hash a local Gate 1A review bundle and inventory dependencies; never export ROM data."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import xml.etree.ElementTree as ET


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--evidence', type=Path, default=Path('reviews/1A/alfe-20261130'))
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[1]
    review = root / args.evidence

    def digest(path):
        return {'path': path.relative_to(root).as_posix(), 'size': path.stat().st_size,
                'sha256': hashlib.sha256(path.read_bytes()).hexdigest()}

    def save(name, data):
        (review / name).write_text(json.dumps(data, indent=2) + '\n', encoding='utf-8')

    packages = []
    for spec in sorted((root / '.build/gate1a-alfe/nuget-packages').glob('*/*/*.nuspec')):
        fields = {}
        for item in ET.parse(spec).getroot().iter():
            tag = item.tag.rsplit('}', 1)[-1]
            if tag in ('id', 'version', 'license', 'licenseUrl', 'projectUrl'):
                fields[tag] = item.text
        source = spec.parent / '.nupkg.metadata'
        if source.exists():
            fields['source'] = json.loads(source.read_text(encoding='utf-8-sig')).get('source')
        fields['packages'] = [digest(p) for p in spec.parent.glob('*.nupkg')]
        packages.append(fields)
    save('nuget-inventory.json', packages)

    binaries = list((root / 'third_party/gate1a-alfe/Legacy/DBZKit/Build/Release').glob('*.exe'))
    binaries += list((root / 'third_party/gate1a-alfe/Legacy/DBZKit/Build/Release').glob('*.dll'))
    binaries += list((root / '.build/gate1a-alfe/dragonbytez/Release').glob('*.exe'))
    binaries += [root / '.build/gate1a-alfe/mgba/mGBA.exe']
    save('binary-hashes.json', [digest(p) for p in sorted(binaries)])

    # Record the exact upstream build, detector, profile and license source used.
    source_files = []
    for name in ('Legacy', 'DragonByteZ'):
        repo = root / 'third_party/gate1a-alfe' / name
        paths = subprocess.check_output(['git', '-C', str(repo), 'ls-files', '-z']).decode().split('\0')
        for relative in paths:
            p = repo / relative
            if p.is_file() and (p.suffix.lower() in ('.cs', '.csproj', '.slnx', '.cpp', '.hpp', '.json', '.props', '.targets')
                               or p.name in ('README.md', 'LICENSE', 'License.txt', 'gpl.txt',
                                             'THIRD_PARTY_NOTICES.md', 'CMakeLists.txt', 'build_windows.bat', 'release.yml')):
                source_files.append(p)
    save('upstream-source-hashes.json', [digest(p) for p in sorted(source_files)])

    files = [root / p for p in ('PROGRESS.md', 'DECISIONS.md', 'README.md', '.gitignore',
        'docs/PHASE_1.md', 'docs/PHASE_1_REPORT.md', 'docs/GATE_1A_REPRODUCIBILITY.md')]
    files += [p for p in (root / 'tools').rglob('*') if p.is_file()
              and 'obj' not in p.parts and '__pycache__' not in p.parts]
    files += list((root / 'tests').glob('*.py'))
    save('project-file-hashes.json', [digest(p) for p in sorted(files)])

    dat = Path('C:/Users/danny/Downloads/mGBA-0.10.5-win32/mGBA-0.10.5-win32/nointro.dat')
    sha1 = '18e0715dec419f3501c301511530d2edcd590f8b'
    save('dat-reference.json', {
        'source_path': str(dat), 'version': '20240104-012251',
        'sha256': hashlib.sha256(dat.read_bytes()).hexdigest(),
        'matching_entries': [line.strip() for line in dat.read_text(encoding='utf-8').splitlines() if sha1 in line],
        'limitation': 'Existing local reference metadata; not independently authenticated.'
    })
    before = json.loads((review / 'rom-before.json').read_text(encoding='utf-8'))
    after = json.loads((review / 'rom-after.json').read_text(encoding='utf-8'))
    expected = '6e6c370c339ec9171cb1956adf837a0d342a197f78964882ef46c3086656ff75'
    rom = root / 'roms/Dragon Ball Z - The Legacy of Goku II (USA).gba'
    if not (before['sha256'] == after['sha256'] == hashlib.sha256(rom.read_bytes()).hexdigest() == expected):
        raise RuntimeError('ROM hash mismatch')
    save('input-integrity.json', {'sha256_before': before['sha256'], 'sha256_after': after['sha256'],
                                 'sha256_current': expected, 'unchanged': True})
    manifest = [digest(p) for p in sorted(review.rglob('*')) if p.is_file()
                and p.name != 'artifact-manifest.json']
    save('artifact-manifest.json', manifest)
    print(f'ROM unchanged; {len(packages)} packages, {len(binaries)} binaries, {len(manifest)} review artifacts hashed.')


if __name__ == '__main__':
    main()
