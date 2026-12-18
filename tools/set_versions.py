#!/usr/bin/env python3
"""Single source of truth for the release version and build number.

The canonical values live in release/version.json ({"version": "X.Y.Z",
"build": N}). Build scripts read them with `get`; a human bumps them with
`set` before tagging (which also updates MonetizationManager.APP_VERSION);
`check` verifies parity between release/version.json and MonetizationManager.APP_VERSION.

    eval "$(python3 tools/set_versions.py get)"          # version= build=
    python3 tools/set_versions.py set --version 1.1.0 --build 2
    python3 tools/set_versions.py check
"""
import argparse
import json
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
VERSION_FILE = ROOT / 'release/version.json'
MONETIZATION_MANAGER_FILE = ROOT / 'assets/scripts/core/MonetizationManager.ts'
APP_VERSION_RE = re.compile(r"(APP_VERSION\s*=\s*['\"])([^'\"]+)(['\"])")


def load() -> dict:
    if not VERSION_FILE.is_file():
        raise SystemExit(f'Missing {VERSION_FILE}')
    data = json.loads(VERSION_FILE.read_text(encoding='utf-8'))
    if not re.fullmatch(r'\d+\.\d+\.\d+', str(data.get('version', ''))):
        raise SystemExit(f'Invalid version in {VERSION_FILE}: {data.get("version")!r}')
    if not isinstance(data.get('build'), int) or data['build'] < 1:
        raise SystemExit(f'Invalid build in {VERSION_FILE}: {data.get("build")!r}')
    return data


def read_app_version() -> str:
    if not MONETIZATION_MANAGER_FILE.is_file():
        raise SystemExit(f'Missing {MONETIZATION_MANAGER_FILE}')
    src = MONETIZATION_MANAGER_FILE.read_text(encoding='utf-8')
    m = APP_VERSION_RE.search(src)
    if not m:
        raise SystemExit(f'APP_VERSION declaration not found in {MONETIZATION_MANAGER_FILE}')
    return m.group(2)


def write_app_version(version: str) -> None:
    if not MONETIZATION_MANAGER_FILE.is_file():
        raise SystemExit(f'Missing {MONETIZATION_MANAGER_FILE}')
    src = MONETIZATION_MANAGER_FILE.read_text(encoding='utf-8')
    new_src, count = APP_VERSION_RE.subn(rf'\g<1>{version}\g<3>', src, count=1)
    if count != 1:
        raise SystemExit(f'Failed to update APP_VERSION in {MONETIZATION_MANAGER_FILE}')
    MONETIZATION_MANAGER_FILE.write_text(new_src, encoding='utf-8')


def main() -> int:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest='cmd', required=True)
    sub.add_parser('get')
    sub.add_parser('check')
    sp = sub.add_parser('set')
    sp.add_argument('--version', required=True)
    sp.add_argument('--build', required=True, type=int)
    args = ap.parse_args()

    if args.cmd == 'get':
        data = load()
        print(f"version={data['version']}")
        print(f"build={data['build']}")
        return 0

    if args.cmd == 'check':
        data = load()
        expected = data['version']
        actual = read_app_version()
        if actual != expected:
            print(
                f'Version mismatch: release/version.json={expected!r} vs '
                f'MonetizationManager.APP_VERSION={actual!r}',
                file=sys.stderr,
            )
            return 1
        print(f'Version parity OK: {expected} (build {data["build"]})')
        return 0

    if not re.fullmatch(r'\d+\.\d+\.\d+', args.version):
        print(f'--version must be X.Y.Z, got {args.version!r}', file=sys.stderr)
        return 1
    if args.build < 1:
        print(f'--build must be >= 1, got {args.build!r}', file=sys.stderr)
        return 1
    data = {'version': args.version, 'build': args.build}
    VERSION_FILE.write_text(json.dumps(data, indent=2) + '\n', encoding='utf-8')
    write_app_version(args.version)
    print(f'{VERSION_FILE.relative_to(ROOT)} & MonetizationManager.APP_VERSION -> {args.version} build {args.build}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
