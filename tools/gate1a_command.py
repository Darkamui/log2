"""Run an argv command without a shell; retain exact command, output and status locally."""
import argparse
import datetime
import json
import os
from pathlib import Path
import subprocess
import time


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--log', required=True, type=Path)
    parser.add_argument('--cwd', type=Path, default=Path('.'))
    parser.add_argument('--timeout', type=int, default=300)
    parser.add_argument('command', nargs=argparse.REMAINDER)
    args = parser.parse_args()
    command = args.command[1:] if args.command[:1] == ['--'] else args.command
    if not command:
        parser.error('command required after --')
    args.log.parent.mkdir(parents=True, exist_ok=True)
    record = {
        'started_utc': datetime.datetime.now(datetime.timezone.utc).isoformat(),
        'cwd': str(args.cwd.resolve()), 'argv': command,
        'environment_overrides': {k: os.environ[k] for k in (
            'DOTNET_CLI_HOME', 'NUGET_PACKAGES', 'DOTNET_CLI_TELEMETRY_OPTOUT',
            'DOTNET_SKIP_FIRST_TIME_EXPERIENCE',
            'DOTNET_GENERATE_ASPNET_CERTIFICATE') if k in os.environ},
    }
    started = time.monotonic()
    with args.log.open('w', encoding='utf-8') as output:
        try:
            result = subprocess.run(command, cwd=args.cwd, stdout=output,
                                    stderr=subprocess.STDOUT, timeout=args.timeout)
            record['exit_code'] = result.returncode
        except (OSError, subprocess.TimeoutExpired) as exc:
            record['error'] = str(exc)
            record['exit_code'] = 124 if isinstance(exc, subprocess.TimeoutExpired) else 127
    record['elapsed_seconds'] = round(time.monotonic() - started, 3)
    args.log.with_suffix(args.log.suffix + '.json').write_text(
        json.dumps(record, indent=2) + '\n', encoding='utf-8')
    lines = args.log.read_text(encoding='utf-8', errors='replace').splitlines()
    if len(lines) > 60:
        print(f'[Showing last 60 of {len(lines)} lines; full output: {args.log}]')
    print('\n'.join(lines[-60:]))
    print(json.dumps(record))
    return record['exit_code']


if __name__ == '__main__':
    raise SystemExit(main())
