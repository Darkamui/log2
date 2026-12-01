"""Send a JSON action list to the local mGBA evidence script and record it."""
import argparse
from datetime import datetime, timezone
import json
from pathlib import Path
import time


def main():
    p = argparse.ArgumentParser(__doc__)
    p.add_argument('actions', help='JSON list, or keys:frames[:capture],... (GBA key bitmask)')
    a = p.parse_args()
    root = Path(__file__).resolve().parent.parent / 'reviews/1B'
    if a.actions.startswith('['):
        actions = json.loads(a.actions)
    else:
        actions = []
        for step in a.actions.split(','):
            fields = step.split(':')
            item = {'keys': int(fields[0]), 'frames': int(fields[1])}
            if len(fields) == 3:
                item['capture'] = fields[2]
            actions.append(item)
    assert actions and all(0 <= x.get('keys', 0) <= 1023 and 1 <= x.get('frames', 1) <= 36000 for x in actions)
    for x in actions:
        if 'capture' in x:
            assert x['capture'].replace('-', '').replace('_', '').isalnum()
            assert not (root / (x['capture'] + '.png')).exists(), 'Capture already exists'
    assert not (root / 'command.lua').exists(), 'A command is already pending'
    code = 'return {' + ','.join('{' + ','.join(k + '=' + json.dumps(v) for k, v in x.items()) + '}' for x in actions) + '}'
    temporary = root / 'command-pending.lua'
    temporary.write_text(code, encoding='utf-8')
    idle = root / 'controller-idle.txt'
    for attempt in range(50):
        try:
            idle.unlink(missing_ok=True)
            break
        except PermissionError:
            time.sleep(.01)
    temporary.rename(root / 'command.lua')
    with (root / 'controller-commands.jsonl').open('a', encoding='utf-8') as log:
        log.write(json.dumps({'utc': datetime.now(timezone.utc).isoformat(), 'actions': actions}) + '\n')
    deadline = time.monotonic() + sum(x.get('frames', 1) for x in actions) / 40 + 10
    while time.monotonic() < deadline:
        error = root / 'controller-error.txt'
        if error.exists():
            raise RuntimeError(error.read_text())
        if not (root / 'command.lua').exists() and idle.exists():
            print(json.dumps({'completed': actions, 'frame': idle.read_text()}))
            return
        time.sleep(.1)
    raise TimeoutError('mGBA did not finish the queued actions')


if __name__ == '__main__':
    main()
