"""Hash the selected local Gate 1B bundle and compare a fresh extraction."""
import hashlib
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def inventory(root):
    return {p.relative_to(root).as_posix():sha(p) for p in sorted(root.rglob('*')) if p.is_file()}


def main():
    selected = [
        ('assets/original/gate1b/characters/sprite_057','reviews/1B/repeat/characters/sprite_057'),
        ('assets/original/gate1b/characters/sprite_146','reviews/1B/repeat/characters/sprite_146'),
        ('assets/original/gate1b/map_012_v0','reviews/1B/repeat/map_012_v0')]
    checks = []
    for source,repeat in selected:
        a,b = inventory(ROOT/source),inventory(ROOT/repeat)
        differences = [p for p in sorted(a.keys()|b.keys()) if a.get(p)!=b.get(p)]
        checks.append({'source':source,'repeat':repeat,'file_count':len(a),'differing_files':differences})
    evidence = {}
    roots = [a for a,_ in selected] + ['references/gate1b/characters','references/gate1b/map_012_v0',
             'references/gate1b/runtime_gohan','reviews/1B/native-metadata','reviews/1B/native-states','reviews/1B/native-animation']
    for name in roots:
        for rel,digest in inventory(ROOT/name).items():evidence[name+'/'+rel]=digest
    for palette in ('obj_palette.rgb555le.bin','bg_palette.rgb555le.bin'):
        path=ROOT/'assets/original/gate1b/characters'/palette
        evidence[path.relative_to(ROOT).as_posix()]=sha(path)
    output=ROOT/'reviews/1B'
    (output/'repeat-validation.json').write_text(json.dumps(checks,indent=2)+'\n')
    (output/'artifact-manifest.json').write_text(json.dumps({'algorithm':'SHA-256','files':evidence},indent=2)+'\n')
    print(json.dumps({'repeat_checks':checks,'manifest_files':len(evidence),
                      'manifest_sha256':sha(output/'artifact-manifest.json')},indent=2))
    if any(c['differing_files'] for c in checks):raise ValueError('Extraction is not reproducible')


if __name__=='__main__':main()
