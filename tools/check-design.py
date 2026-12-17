#!/usr/bin/env python3
"""Design-system lint for WISP (see DESIGN.md). Exits 1 on any violation.

Rules checked in public/style.css and public/tv.css (and inline styles in app.js / tv.js):
  1. No raw colours: hex, rgb() and rgba() only in tokens.css.
  2. Every px value is even.
  3. No single-digit px: only --px (2px) and --px2 (4px), and only in tokens.css.
  4. Font sizes are multiples of 8 (checked in tokens.css and anywhere a font size is set).
Allowed by nature: unitless numbers (opacity, z-order, ratios), percentages, and durations.
"""
import re, sys, pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent / 'public'
bad = []

def lines(path):
    # drop comments (they may span lines) but keep the line numbers
    text = re.sub(r'/\*.*?\*/', lambda m: '\n' * m.group(0).count('\n'), path.read_text(), flags=re.S)
    yield from enumerate(text.splitlines(), 1)

def check_px(path, n, line, tokens=False):
    for m in re.finditer(r'(?<![\w.#-])(-?\d+(?:\.\d+)?)px', line):
        v = float(m.group(1)); a = abs(v)
        if a != int(a) or int(a) % 2: bad.append(f'{path.name}:{n}: odd or fractional value {m.group(0)}')
        elif 0 < a < 10 and not (tokens and re.search(r'--px2?:\s*' + re.escape(m.group(0)), line)):
            bad.append(f'{path.name}:{n}: single-digit value {m.group(0)} (use var(--px) or var(--px2))')
    for m in re.finditer(r'(?:font-size:|font:[^;]*?)(\d+)px', line):
        if int(m.group(1)) % 8: bad.append(f'{path.name}:{n}: font size {m.group(1)}px is not a multiple of 8')

def check_background(path, n, line):
    # a colour first and a layered image after is invalid CSS: the browser drops the whole background
    if re.search(r'background:\s*var\(--c-[a-z0-9-]+\)\s+var\(--bg-', line):
        bad.append(f'{path.name}:{n}: put the colour last: background:var(--bg-...),var(--c-...)')

def check_colour(path, n, line):
    if re.search(r'#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(', line):
        bad.append(f'{path.name}:{n}: raw colour (use a --c-* role from tokens.css)')

for n, line in lines(ROOT / 'tokens.css'):
    check_px(ROOT / 'tokens.css', n, line, tokens=True); check_background(ROOT / 'tokens.css', n, line)
    for m in re.finditer(r'--type-[a-z]+:\s*\d+\s+(\d+)px/(\d+)px', line):
        if int(m.group(1)) % 8: bad.append(f'tokens.css:{n}: font size {m.group(1)}px is not a multiple of 8')

for name in ('style.css', 'tv.css'):
    for n, line in lines(ROOT / name):
        check_px(ROOT / name, n, line); check_colour(ROOT / name, n, line); check_background(ROOT / name, n, line)

# inline styles in the scripts: only data-driven values (positions, widths, opacity) are allowed
for name in ('app.js', 'tv.js', 'wisp-map.js'):
    for n, line in enumerate((ROOT / name).read_text().splitlines(), 1):
        for m in re.finditer(r'style="([^"]*)"', line):
            s = re.sub(r'\$\{[^}]*\}', 'X', m.group(1))
            for decl in filter(None, (d.strip() for d in s.split(';'))):
                prop, _, val = decl.partition(':')
                if prop.strip() not in ('left', 'width', 'opacity', '--wm-h', '--p'):
                    bad.append(f'{name}:{n}: inline style "{decl}" (use a class)')

if bad:
    print('\n'.join(bad)); print(f'\n{len(bad)} design-system violation(s)'); sys.exit(1)
print('design system: all rules pass')
