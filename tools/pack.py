#!/usr/bin/env python3
"""Zip everything the GitHub repo needs into wisp-upload.zip, laid out exactly like the repo.

Unzip it at the top of the repo (next to README.md), not inside a folder, then upload. Leaves out local-only things:
node_modules, Wrangler's .wrangler state, screenshots and earlier zips.

    python3 tools/pack.py
"""
import os, zipfile

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
KEEP = ['public', 'src', 'functions', 'rooms', 'test', 'tools', 'README.md', 'DESIGN.md',
        'package.json', 'package-lock.json', 'wrangler.toml', '.gitignore']
SKIP_DIRS = {'node_modules', '.wrangler', 'screenshots', '__pycache__', '.git'}

out = os.path.join(ROOT, 'wisp-upload.zip')
n = 0
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    for top in KEEP:
        path = os.path.join(ROOT, top)
        if os.path.isfile(path):
            z.write(path, top); n += 1
            continue
        for d, dirs, files in os.walk(path):
            dirs[:] = sorted(x for x in dirs if x not in SKIP_DIRS)
            for f in sorted(files):
                if f.endswith('.zip') or f == '.DS_Store':
                    continue
                full = os.path.join(d, f)
                z.write(full, os.path.relpath(full, ROOT)); n += 1
print(f'{out}: {n} files. Unzip at the top of the repo, then upload.')
