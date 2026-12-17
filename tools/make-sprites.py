"""Draws WISP's pixel-art flame sprite sheets.

  python3 tools/make-sprites.py           -> public/sprites/*.png
  python3 tools/make-sprites.py PREVIEW   -> also big previews (sheet + GIF) in the folder PREVIEW

Each sheet is one row of 16x24 frames. CSS steps through them with background-position.
  wisp-flame.png  8 frames, loops   (burning)
  wisp-snuff.png  8 frames, once    (flares, shrinks, goes out, a curl of smoke rises)
Also the map icons (one image each, or a short strip for sos), the app icon (public/icon.svg) and the
wordmark (wordmark.png): "wisp" in the display font with the dot of the i left out, because the live
flame sprite is laid over it as the dot. The script prints where that flame goes; tv.css and style.css use it.
Needs Pillow. Only the PNGs are served; this script is not part of the site.
"""
import io, math, os, sys
from PIL import Image, ImageDraw, ImageFont

W, H, BASE = 16, 24, 22          # frame size; BASE is the row the flame sits on
N = 8                            # frames per sheet

CLEAR = (0, 0, 0, 0)
EDGE  = (31, 111, 140, 255)      # deep marsh teal
BODY  = (95, 201, 232, 255)      # cyan
INNER = (157, 235, 250, 255)     # brand cyan  #9DEBFA
HOT   = (168, 245, 210, 255)     # brand mint  #A8F5D2
CORE  = (240, 255, 248, 255)     # near white
SMOKE = [(138, 155, 184, a) for a in (200, 150, 100, 60)]  # phantom grey, fading

def band(i, h, top):
    """Colour for flame intensity i (0..1) at height h; the hot core stays low in the flame."""
    low = h < top * 0.42
    if i > 0.74 and low: return CORE
    if i > 0.55: return HOT
    if i > 0.34: return INNER
    if i > 0.14: return BODY
    if i > 0: return EDGE
    return None

def flame_field(t, scale=1.0, lift=0.0, calm=False):
    """Intensity grid for one moment of the burn. t is the loop phase in radians."""
    top = (18.5 + 1.3 * math.sin(t) + 0.8 * math.sin(2 * t + 1.0)) * scale
    bulb_h, bulb_r = 5.0 * scale, 5.2 * scale
    grid = {}
    def put(x, y, v):
        if 0 <= x < W and 0 <= y < H and v > grid.get((x, y), 0): grid[(x, y)] = v
    for y in range(H):
        h = BASE - y + 0.5 - lift
        if h < 0 or h > top: continue
        s = h / top
        cx = 7.5 + 2.4 * s ** 1.6 * math.sin(t + s * 2.8)
        if h < bulb_h: w = math.sqrt(max(bulb_r ** 2 - (h - bulb_h) ** 2, 0))
        else: w = bulb_r * (1 - (h - bulb_h) / (top - bulb_h)) ** 1.15
        if w < 0.35: continue
        for x in range(W):
            d = abs(x + 0.5 - cx) / w
            if not calm: d += 0.22 * s * math.sin(1.9 * x + 2 * t + h * 0.9) + 0.08 * math.sin(3 * t + h * 1.7)   # ragged edges
            put(x, y, (1 - d) * (1.08 - 0.5 * s))
    # two tongues that tear off the top and rise, half a loop apart
    for k, side in (() if calm else ((0, -1), (1, 1))):
        p = ((t / (2 * math.pi)) + k * 0.5) % 1.0
        r = (2.1 - 1.7 * p) * scale
        by = BASE - (top * 0.62 + p * 7 * scale) - lift
        bx = 7.5 + side * (1.2 + 1.3 * math.sin(p * math.pi))
        for y in range(H):
            for x in range(W):
                d = math.hypot(x + 0.5 - bx, (y + 0.5 - by) * 0.75) / max(r, 0.01)
                if d < 1: put(x, y, (1 - d) * 0.55)
    return grid, top

def draw(img, ox, grid, top, lift=0.0):
    for (x, y), v in grid.items():
        c = band(v, BASE - y + 0.5 - lift, top)
        if c: img.putpixel((ox + x, y), c)

def embers(img, ox, t, count=2, alpha=255):
    for k in range(count):
        p = ((t / (2 * math.pi)) + k / count + 0.25) % 1.0
        if p > 0.85: continue
        x = int(round(7.5 + 3.5 * math.sin(k * 2.3 + p * 5)))
        y = int(round(BASE - 13 - p * 10))
        if 0 <= x < W and 0 <= y < H:
            r, g, b, _ = HOT if p < 0.5 else INNER
            img.putpixel((ox + x, y), (r, g, b, alpha))

def burn_sheet():
    img = Image.new('RGBA', (W * N, H), CLEAR)
    for f in range(N):
        t = 2 * math.pi * f / N
        grid, top = flame_field(t)
        draw(img, f * W, grid, top)
        embers(img, f * W, t)
    return img

def snuff_sheet():
    """Caught: the flame flares, gutters down to an ember, then a curl of smoke rises and fades."""
    img = Image.new('RGBA', (W * N, H), CLEAR)
    sizes = [1.0, 1.14, 0.74, 0.42]                       # frames 0-3: flare, then gutter down
    for f, sc in enumerate(sizes):
        t = 2 * math.pi * f / N
        grid, top = flame_field(t, sc)
        draw(img, f * W, grid, top)
    for x, c in ((7, HOT), (8, INNER), (6, BODY)):         # frame 4: a last ember
        img.putpixel((4 * W + x, BASE), c)
    img.putpixel((4 * W + 7, BASE - 1), EDGE)
    curl = [(0, 0), (1, -1), (1, -2), (0, -3), (-1, -4), (-1, -5), (0, -6), (1, -7), (1, -8)]
    for f in range(4, N):                                  # frames 4-7: smoke curls up and thins
        age = f - 4
        for i, (dx, dy) in enumerate(curl[: 4 + age * 2]):
            if age == 3 and i % 2: continue
            y = BASE - 2 + dy - age * 2
            if 0 <= y < H: img.putpixel((f * W + 7 + dx, y), SMOKE[min(age + i // 5, 3)])
    return img

MOON, VOID, RED, GREEN, GREY = (227, 245, 255, 255), (9, 15, 28, 255), (255, 98, 107, 255), (95, 227, 138, 255), (138, 155, 184, 255)
STAR = ["...M...", "...M...", "MMMMMMM", ".MMMMM.", "..MMM..", ".MM.MM.", ".M...M."]

def disc(img, ox, n, rings, dash=0):
    """Concentric pixel rings, drawn outside in: rings = [(radius, colour), ...]; dash breaks the outer ring."""
    c = n / 2
    for y in range(n):
        for x in range(n):
            d = math.hypot(x + 0.5 - c, y + 0.5 - c)
            for i, (r, col) in enumerate(rings):
                if d <= r:
                    nxt = rings[i + 1][0] if i + 1 < len(rings) else -1
                    if d > nxt:
                        if i == 0 and dash and int((math.atan2(y + 0.5 - c, x + 0.5 - c) + math.pi) / (2 * math.pi) * dash) % 2: break
                        img.putpixel((ox + x, y), col)
                        break

def icons():
    out = {}
    # wanderer: a moonlight diamond outline, two pixels thick
    n = 11; im = Image.new('RGBA', (n, n), CLEAR)
    for y in range(n):
        for x in range(n):
            d = abs(x - 5) + abs(y - 5)
            if d <= 5: im.putpixel((x, y), MOON if d >= 4 or d == 0 else VOID)
    out['wander'] = im
    # you
    im = Image.new('RGBA', (12, 12), CLEAR); disc(im, 0, 12, [(6, MOON), (4.6, VOID), (3.2, MOON)]); out['you'] = im
    # glimpse: dashed ring, faint fill, bright centre (cyan, or red when outside the zone)
    for name, col in (('ping', INNER), ('ping-red', RED)):
        im = Image.new('RGBA', (14, 14), CLEAR)
        disc(im, 0, 14, [(7, col), (5.6, col[:3] + (60,)), (2.3, col)]); out[name] = im
    # SOS: two frames, the second with a ring around it
    im = Image.new('RGBA', (36, 18), CLEAR)
    disc(im, 0, 18, [(6.6, MOON), (5.2, RED)])
    disc(im, 18, 18, [(9, RED), (7.9, CLEAR), (6.6, MOON), (5.2, RED)])
    out['sos'] = im
    # someone going to help
    im = Image.new('RGBA', (8, 8), CLEAR); disc(im, 0, 8, [(4, VOID), (3, GREEN)]); out['resp'] = im
    # lobby / online dot
    im = Image.new('RGBA', (8, 8), CLEAR); disc(im, 0, 8, [(4, VOID), (3, INNER)]); out['dot'] = im
    # start: a star in a ring
    im = Image.new('RGBA', (15, 15), CLEAR); disc(im, 0, 15, [(7.5, MOON), (6.2, VOID)])
    for y, row in enumerate(STAR):
        for x, ch in enumerate(row):
            if ch == 'M': im.putpixel((4 + x, 4 + y), MOON)
    out['start'] = im
    # caught: the outline of a flame that has gone out
    grid, top = flame_field(0.0, calm=True)
    fill = {k for k, v in grid.items() if band(v, BASE - k[1] + 0.5, top)}
    im = Image.new('RGBA', (W, H), CLEAR)
    for (x, y) in fill:
        if any((x + dx, y + dy) not in fill for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1))): im.putpixel((x, y), GREY)
    out['caught'] = im.crop(im.getbbox())
    # lobby: the host's crown, and the Leave Room and Invite icons (drawn in cyan, shown at 2x)
    for name, rows in (
        ('crown', ["#....##....#", "#....##....#", "##..####..##", "###.####.###", "############", "############", "############", "............"]),
        ('leave', ["####....", "#.......", "#....#..", "#.######", "#....#..", "#.......", "####....", "........"]),
        ('invite', [".##.....", "####....", "####..#.", ".##..###", "......#.", ".##.....", "####....", "####...."]),
    ):
        im = Image.new('RGBA', (len(rows[0]), len(rows)), CLEAR)
        for y, row in enumerate(rows):
            for x, ch in enumerate(row):
                if ch == '#': im.putpixel((x, y), INNER)
        out[name] = im
    # game modes: a beacon (an unlit brazier, moonlight) and the exit (a gate with an arrow, mint)
    for name, col, rows in (
        ('beacon', MOON, ["............", "............", "............", "............", "#..........#", "############",
                          ".##########.", "..########..", "....####....", ".....##.....", "....####....", "..########.."]),
        ('exit', HOT, ["..########..", ".##......##.", "##........##", "#..........#", "#.....#....#", "#.....##...#",
                       "#.#######..#", "#.....##...#", "#.....#....#", "#..........#", "#..........#", "############"]),
    ):
        im = Image.new('RGBA', (len(rows[0]), len(rows)), CLEAR)
        for y, row in enumerate(rows):
            for x, ch in enumerate(row):
                if ch == '#': im.putpixel((x, y), col)
        out[name] = im
    # every sprite has even width and height (DESIGN.md): pad odd ones with a clear row/column
    for k, im in out.items():
        if im.width % 2 or im.height % 2:
            even = Image.new('RGBA', (im.width + im.width % 2, im.height + im.height % 2), CLEAR); even.alpha_composite(im); out[k] = even
    return out

def icon_svg(sheet):
    """App icon: the first burning frame, pixel for pixel, on the night sky."""
    f0 = sheet.crop((0, 0, W, H)); box = f0.getbbox()
    f0 = f0.crop(box); fw, fh = f0.size
    side = 32; ox = (side - fw) // 2; oy = (side - fh) // 2 + 1
    rects = []
    for y in range(fh):
        for x in range(fw):
            r, g, b, a = f0.getpixel((x, y))
            if a: rects.append(f'<rect x="{ox + x}" y="{oy + y}" width="1" height="1" fill="#{r:02X}{g:02X}{b:02X}"/>')
    glow = '<rect x="9" y="12" width="14" height="16" fill="#9DEBFA" opacity=".08"/><rect x="7" y="16" width="18" height="10" fill="#9DEBFA" opacity=".06"/>'
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {side} {side}" shape-rendering="crispEdges">'
            f'<rect width="{side}" height="{side}" fill="#090F1C"/><rect y="26" width="{side}" height="6" fill="#0E1A26"/>{glow}{"".join(rects)}</svg>\n')

def favicons(sheet):
    """Browser-tab icon: the first burning frame filling the whole icon, on a clear background, so it reads at 16 px.
    favicon.svg is pixel for pixel; favicon.png is the same at 2x for browsers without SVG icons; apple-touch-icon.png
    (home screen on iPhone) sits on the night sky, because iOS fills transparent corners with black."""
    f0 = sheet.crop((0, 0, W, H)); f0 = f0.crop(f0.getbbox()); fw, fh = f0.size
    # a one-pixel ink outline keeps the pale flame readable on light tab bars as well as dark ones
    lined = Image.new('RGBA', (fw + 2, fh + 2), (0, 0, 0, 0)); ink = Image.new('RGBA', f0.size, (13, 21, 32, 255))
    for dx, dy in [(0, 1), (2, 1), (1, 0), (1, 2), (0, 0), (2, 0), (0, 2), (2, 2)]: lined.paste(ink, (dx, dy), f0)
    lined.alpha_composite(f0, (1, 1)); fw, fh = lined.size
    side = max(fw, fh); ox, oy = (side - fw) // 2, side - fh
    sq = Image.new('RGBA', (side, side), (0, 0, 0, 0)); sq.alpha_composite(lined, (ox, oy))
    rects = ''.join(f'<rect x="{x}" y="{y}" width="1" height="1" fill="#{r:02X}{g:02X}{b:02X}"/>'
                    for y in range(side) for x in range(side) for r, g, b, a in [sq.getpixel((x, y))] if a)
    svg = f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {side} {side}" shape-rendering="crispEdges">{rects}</svg>\n'
    png = sq.resize((side * 2, side * 2), Image.NEAREST)
    k = 140 // fh; touch = Image.new('RGBA', (180, 180), (9, 15, 28, 255))
    touch.alpha_composite(f0.resize((fw * k, fh * k), Image.NEAREST), ((180 - fw * k) // 2, (180 - fh * k) // 2))
    return svg, png, touch

def wordmark():
    """'wisp' with a dotless i, on a canvas with room above the i for the flame.
    The font is a 16-unit pixel grid, so size 80 puts each font pixel on 5x5 image pixels; the flame
    is shown at 2x, so letter pixels are 2.5 times the flame's, as in the design."""
    from fontTools.ttLib import TTFont
    here = os.path.dirname(os.path.abspath(__file__))
    t = TTFont(os.path.join(here, '..', 'public', 'fonts', 'display.woff2')); t.flavor = None
    buf = io.BytesIO(); t.save(buf); buf.seek(0)
    font = ImageFont.truetype(buf, 80)
    def ink(text):
        im = Image.new('L', (420, 140), 0); d = ImageDraw.Draw(im); d.fontmode = '1'
        d.text((10, 10), text, font=font, fill=255); return im
    word, i_only = ink('wisp'), ink('i')
    xi = int(round(font.getlength('w')))
    # the i's dot is the topmost blob of the i on its own: everything above the first empty row under the top
    ib = i_only.getbbox(); rows = [any(i_only.getpixel((x, y)) for x in range(ib[0], ib[2])) for y in range(ib[1], ib[3])]
    gap = ib[1] + rows.index(False)
    for y in range(ib[1], gap):
        for x in range(ib[0], ib[2]):
            if i_only.getpixel((x, y)): word.putpixel((x + xi, y), 0)
    stem_top = gap + rows[gap - ib[1]:].index(True)
    stem = [x for x in range(ib[0], ib[2]) if i_only.getpixel((x, stem_top))]
    cx = xi + (min(stem) + max(stem) + 1) / 2                    # centre of the i's stem, in word pixels
    wb = word.getbbox()
    fw, fh = W * 2, H * 2
    GAP = 5                                                       # clear space between the flame and the i
    top_pad = fh - 2 + GAP                                        # flame rows 0..22 (x2), then the gap, then the stem
    cw, chh = wb[2] - wb[0], (wb[3] - wb[1]) + top_pad - (stem_top - wb[1])
    cw += cw % 2; chh += chh % 2                                 # even sizes only (DESIGN.md)
    canvas = Image.new('RGBA', (cw, chh), CLEAR)
    oy = top_pad - (stem_top - wb[1])                             # where the letters' top lands on the canvas
    for y in range(wb[1], wb[3]):
        for x in range(wb[0], wb[2]):
            if word.getpixel((x, y)): canvas.putpixel((x - wb[0], y - wb[1] + oy), MOON)
    fx = int(round(cx - wb[0] - fw / 2)); fy = (stem_top - wb[1]) + oy - (BASE + 1) * 2 - GAP
    return canvas, (fx, fy)

def preview(sheet, path, scale=10, ms=110, loop=True):
    big = sheet.resize((sheet.width * scale, sheet.height * scale), Image.NEAREST)
    bg = Image.new('RGBA', big.size, (9, 15, 28, 255))
    bg.alpha_composite(big)
    bg.save(path + '-sheet.png')
    frames = []
    for f in range(N):
        fr = Image.new('RGBA', (W * scale, H * scale), (9, 15, 28, 255))
        fr.alpha_composite(big.crop((f * W * scale, 0, (f + 1) * W * scale, H * scale)))
        frames.append(fr.convert('P', palette=Image.ADAPTIVE))
    frames[0].save(path + '.gif', save_all=True, append_images=frames[1:], duration=ms, loop=0 if loop else 1, disposal=2)

if __name__ == '__main__':
    root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'public', 'sprites')
    os.makedirs(root, exist_ok=True)
    sheets = {'wisp-flame': burn_sheet(), 'wisp-snuff': snuff_sheet()}
    for name, sheet in sheets.items():
        sheet.save(os.path.join(root, name + '.png'), optimize=True)
    for name, im in icons().items():
        im.save(os.path.join(root, name + '.png'), optimize=True)
    with open(os.path.join(root, '..', 'icon.svg'), 'w') as f: f.write(icon_svg(sheets['wisp-flame']))
    fsvg, fpng, ftouch = favicons(sheets['wisp-flame'])
    with open(os.path.join(root, '..', 'favicon.svg'), 'w') as f: f.write(fsvg)
    fpng.save(os.path.join(root, '..', 'favicon.png'), optimize=True)
    ftouch.convert('RGB').save(os.path.join(root, '..', 'apple-touch-icon.png'), optimize=True)
    wm, (fx, fy) = wordmark(); wm.save(os.path.join(root, 'wordmark.png'), optimize=True)
    print('wordmark', wm.size, 'flame box: left %.4f%% top %.4f%% width %.4f%% height %.4f%%' % (100 * fx / wm.width, 100 * fy / wm.height, 200 * W / wm.width, 200 * H / wm.height))
    if len(sys.argv) > 1:
        demo = wm.copy(); demo.alpha_composite(sheets['wisp-flame'].crop((0, 0, W, H)).resize((W * 2, H * 2), Image.NEAREST), (fx, fy))
        bg = Image.new('RGBA', demo.size, (30, 30, 30, 255)); bg.alpha_composite(demo)
        bg.resize((demo.width * 3, demo.height * 3), Image.NEAREST).save(os.path.join(sys.argv[1], 'wordmark.png'))
    if len(sys.argv) > 1:
        os.makedirs(sys.argv[1], exist_ok=True)
        for name, sheet in sheets.items():
            preview(sheet, os.path.join(sys.argv[1], name), loop=name == 'wisp-flame')
        ic = icons(); row = Image.new('RGBA', (sum(i.width + 4 for i in ic.values()), H), (9, 15, 28, 255)); x = 0
        for im in ic.values(): row.alpha_composite(im, (x, 0)); x += im.width + 4
        row.resize((row.width * 10, row.height * 10), Image.NEAREST).save(os.path.join(sys.argv[1], 'icons.png'))
    print('ok', {k: v.size for k, v in sheets.items()})
