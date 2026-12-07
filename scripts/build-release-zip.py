#!/usr/bin/env python3
"""Build a Chrome MV3 extension release zip from an unpacked directory.

Usage:
  python3 build-release-zip.py EXT_DIR OUT_ZIP [--top NAME] [--include LIST] [--no-sha]

Default runtime set: manifest.json, README.md, LICENSE, src, popup, options,
vendor, docs, icons. Missing optional entries are skipped; manifest.json and
src/ are required. tests/, dist/, node_modules/ and .git/ are always excluded.
Entries are written as NAME/<relative path> in sorted order, and
<OUT_ZIP>.sha256 is written unless --no-sha is passed.
"""
import argparse
import hashlib
import os
import sys
import zipfile

DEFAULT_INCLUDE = 'manifest.json,README.md,LICENSE,src,popup,options,vendor,docs,icons'
EXCLUDE_DIRS = {'tests', 'dist', 'node_modules', '.git', '__pycache__'}


def collect(ext, include):
    entries = []
    for item in include.split(','):
        item = item.strip()
        if not item:
            continue
        path = os.path.join(ext, item)
        if not os.path.exists(path):
            if item in ('manifest.json', 'src'):
                sys.exit(f'missing required {item!r} in {ext}')
            continue
        if os.path.isdir(path):
            for dirpath, dirnames, filenames in os.walk(path):
                dirnames[:] = sorted(d for d in dirnames if d not in EXCLUDE_DIRS)
                for name in sorted(filenames):
                    entries.append(os.path.join(dirpath, name))
        else:
            entries.append(path)
    return sorted(entries)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('ext_dir')
    parser.add_argument('out_zip')
    parser.add_argument('--top', help='top-level folder inside the zip (default: ext dir name)')
    parser.add_argument('--include', default=DEFAULT_INCLUDE, help='comma-separated runtime paths')
    parser.add_argument('--no-sha', action='store_true')
    args = parser.parse_args()

    ext = os.path.abspath(args.ext_dir)
    top = args.top or os.path.basename(ext.rstrip(os.sep))
    entries = collect(ext, args.include)

    os.makedirs(os.path.dirname(os.path.abspath(args.out_zip)), exist_ok=True)
    with zipfile.ZipFile(args.out_zip, 'w', zipfile.ZIP_DEFLATED) as archive:
        for path in entries:
            arcname = os.path.join(top, os.path.relpath(path, ext)).replace(os.sep, '/')
            archive.write(path, arcname)

    size = os.path.getsize(args.out_zip)
    print(f'{len(entries)} files, {size} bytes -> {args.out_zip}')
    if not args.no_sha:
        with open(args.out_zip, 'rb') as handle:
            digest = hashlib.sha256(handle.read()).hexdigest()
        sha_path = args.out_zip + '.sha256'
        with open(sha_path, 'w', encoding='utf-8') as handle:
            handle.write(f'{digest}  {os.path.basename(args.out_zip)}\n')
        print(f'{digest}  {os.path.basename(args.out_zip)}')


if __name__ == '__main__':
    main()
