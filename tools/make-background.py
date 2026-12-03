"""Draws the page's background tile: see-through line-art flowers (rose, tulip, lavender, orchid, small blossoms).

Usage: python3 tools/make-background.py out.svg
The tile is 760x760 and repeats seamlessly; index.html embeds it as a data URI.
Same look as before: ivory outlines (14% opacity) with a faint fill (3.5%).
"""
import math
import sys

T = 760  # tile size

STYLE = (
    ".p{fill:#E8E2D6;fill-opacity:.035;stroke:#E8E2D6;stroke-opacity:.15;stroke-width:1.4;stroke-linejoin:round}"
    ".v{fill:none;stroke:#E8E2D6;stroke-opacity:.11;stroke-width:1;stroke-linecap:round}"
    ".s{fill:none;stroke:#E8E2D6;stroke-opacity:.14;stroke-width:1.4;stroke-linecap:round}"
    ".d{fill:#E8E2D6;fill-opacity:.2}"
)

# ---- flower drawings, each centred near (0,0), roughly 200-260 px tall ----

def rose():
    out = []
    # outer petals: 5 wide rounded petals
    for i in range(5):
        a = i * 72 + 10
        out.append(f'<path class="p" transform="rotate({a})" d="M0 -8 C-46 -18 -70 -58 -52 -88 C-36 -112 -12 -104 0 -94 '
                   f'C12 -104 36 -112 52 -88 C70 -58 46 -18 0 -8Z"/>')
    # rose heart: crescent petals wrapping around each other in a spiral
    for k, (r, a0) in enumerate([(58, 200), (46, 330), (36, 90), (27, 230), (19, 10), (12, 150)]):
        span, w = 210, max(5, r * 0.28)
        pts_out, pts_in = [], []
        for t in range(0, span + 1, 15):
            a = math.radians(a0 + t)
            bulge = math.sin(math.pi * t / span)
            pts_out.append((r * math.cos(a), r * math.sin(a)))
            pts_in.append(((r - w * bulge) * math.cos(a), (r - w * bulge) * math.sin(a)))
        d = 'M' + ' L'.join(f'{x:.1f} {y:.1f}' for x, y in pts_out + pts_in[::-1]) + 'Z'
        out.append(f'<path class="p" d="{d}"/>')
    out.append('<path class="v" d="M3 -2 C8 -7 13 1 8 7 C2 12 -9 8 -8 -1 C-7 -11 7 -14 12 -6"/>')
    # a few vein lines on the outer petals
    for i in range(5):
        a = i * 72 + 10
        out.append(f'<path class="v" transform="rotate({a})" d="M0 -70 Q-6 -82 -18 -92M0 -70 Q6 -82 18 -92"/>')
    # two leaves
    out.append('<path class="p" d="M60 70 C96 60 132 84 150 120 C110 128 76 108 60 70Z"/>')
    out.append('<path class="v" d="M64 74 Q104 92 146 118"/>')
    out.append('<path class="p" d="M-58 78 C-88 96 -100 134 -96 168 C-66 152 -52 116 -58 78Z"/>')
    out.append('<path class="v" d="M-60 84 Q-80 124 -94 162"/>')
    return out


def tulip():
    out = []
    out.append('<path class="s" d="M0 -10 C6 50 -6 120 4 200"/>')
    out.append('<path class="p" d="M3 190 C-36 150 -58 90 -48 44 C-26 84 -6 130 3 190Z"/>')
    out.append('<path class="v" d="M0 182 Q-28 120 -46 52"/>')
    out.append('<path class="p" d="M5 160 C34 124 56 96 64 56 C34 74 14 110 5 160Z"/>')
    out.append('<path class="v" d="M7 154 Q36 108 62 62"/>')
    # cup: back petal, two side petals, front petal
    out.append('<path class="p" d="M-30 -30 C-40 -70 -26 -104 0 -122 C26 -104 40 -70 30 -30 C20 -4 -20 -4 -30 -30Z"/>')
    out.append('<path class="p" d="M0 -6 C-30 -6 -48 -34 -44 -70 C-42 -92 -34 -108 -24 -116 C-18 -88 -8 -60 0 -6Z"/>')
    out.append('<path class="p" d="M0 -6 C30 -6 48 -34 44 -70 C42 -92 34 -108 24 -116 C18 -88 8 -60 0 -6Z"/>')
    out.append('<path class="p" d="M0 -4 C-22 -10 -26 -50 -14 -86 C-8 -100 8 -100 14 -86 C26 -50 22 -10 0 -4Z"/>')
    out.append('<path class="v" d="M0 -10 L0 -84M0 -14 Q-8 -50 -10 -80M0 -14 Q8 -50 10 -80"/>')
    return out


def lavender():
    out = []
    out.append('<path class="s" d="M0 210 C-4 140 4 60 0 -120"/>')
    # buds: pairs along the top, getting smaller towards the tip
    y = 40
    size = 1.0
    side = 1
    while y > -130:
        s = size
        for sgn in (-1, 1):
            a = sgn * (28 + 8 * (1 - s))
            x = sgn * 4
            out.append(f'<ellipse class="p" cx="0" cy="-7" rx="{4.2 * s:.1f}" ry="{8.5 * s:.1f}" '
                       f'transform="translate({x} {y}) rotate({a:.0f})"/>')
        out.append(f'<circle class="d" cx="0" cy="{y - 4}" r="{1.4 * s:.1f}"/>')
        y -= 13 * s + 3
        size *= 0.93
        side *= -1
    out.append('<ellipse class="p" cx="0" cy="-136" rx="3" ry="7"/>')
    # two thin leaves low on the stem
    out.append('<path class="p" d="M-1 150 C-26 120 -40 90 -42 62 C-24 88 -10 118 -1 150Z"/>')
    out.append('<path class="p" d="M1 120 C22 96 34 72 36 48 C20 70 8 94 1 120Z"/>')
    return out


def orchid():
    out = []
    sepal = 'M0 0 C-16 -22 -18 -64 0 -92 C18 -64 16 -22 0 0Z'
    # dorsal sepal (up) and two lateral sepals (down left / down right)
    for a in (0, 150, 210):
        out.append(f'<path class="p" transform="rotate({a})" d="{sepal}"/>')
        out.append(f'<path class="v" transform="rotate({a})" d="M0 -6 L0 -80"/>')
    # two broad rounded petals, left and right
    petal = 'M0 0 C-22 -16 -42 -52 -34 -80 C-26 -104 26 -104 34 -80 C42 -52 22 -16 0 0Z'
    for a in (-72, 72):
        out.append(f'<path class="p" transform="rotate({a})" d="{petal}"/>')
        out.append(f'<path class="v" transform="rotate({a})" d="M0 -8 Q-10 -50 -16 -86M0 -8 L0 -92M0 -8 Q10 -50 16 -86"/>')
    # lip with a ruffled edge, and the small column in the middle
    out.append('<path class="p" d="M0 6 C-20 12 -30 34 -22 52 C-16 64 -6 60 0 70 C6 60 16 64 22 52 C30 34 20 12 0 6Z"/>')
    out.append('<path class="v" d="M-12 30 Q0 22 12 30M-8 42 Q0 36 8 42"/>')
    out.append('<path class="p" d="M-7 4 C-8 -8 8 -8 7 4 C6 12 -6 12 -7 4Z"/>')
    out.append('<circle class="d" cx="0" cy="-1" r="2.2"/>')
    # a short curved stem with a bud
    out.append('<path class="s" d="M10 70 C40 100 70 120 110 126"/>')
    out.append('<path class="p" d="M110 126 C118 112 134 112 138 124 C140 136 122 142 110 126Z"/>')
    return out


def blossom():
    out = []
    for i in range(5):
        out.append(f'<path class="p" transform="rotate({i * 72})" d="M0 0 C-12 -8 -16 -26 -8 -34 C-4 -38 4 -38 8 -34 C16 -26 12 -8 0 0Z"/>')
    out.append('<circle class="d" cx="0" cy="0" r="3"/>')
    for i in range(5):
        a = math.radians(i * 72 + 36)
        out.append(f'<circle class="d" cx="{9 * math.sin(a):.1f}" cy="{-9 * math.cos(a):.1f}" r="1.3"/>')
    return out


def leaf():
    return ['<path class="p" d="M0 0 C-20 -20 -22 -56 0 -84 C22 -56 20 -20 0 0Z"/>',
            '<path class="v" d="M0 -4 L0 -78M0 -24 L-10 -36M0 -40 L10 -52M0 -54 L-8 -64"/>']


DEFS = {'rose': (rose, 120), 'tulip': (tulip, 210), 'lav': (lavender, 220), 'orchid': (orchid, 150),
        'blossom': (blossom, 40), 'leaf': (leaf, 90)}

# (kind, x, y, rotation, scale): hand-placed so the flowers spread evenly across the tile
PLACES = [
    ('rose', 140, 150, 12, 1.0),
    ('tulip', 420, 120, -18, 1.0),
    ('lav', 650, 170, 14, 1.05),
    ('orchid', 560, 430, -8, 1.05),
    ('lav', 300, 430, -22, 0.95),
    ('rose', 120, 560, -30, 0.85),
    ('tulip', 690, 650, 24, 0.9),
    ('orchid', 360, 690, 160, 0.85),
    ('blossom', 250, 270, 0, 1.0),
    ('blossom', 520, 260, 20, 0.9),
    ('blossom', 60, 360, 10, 0.8),
    ('blossom', 470, 590, 40, 1.0),
    ('blossom', 720, 420, 0, 0.75),
    ('blossom', 220, 720, 15, 0.8),
    ('leaf', 360, 270, 40, 0.8),
    ('leaf', 760 - 40, 300, -60, 0.7),
    ('leaf', 200, 400, 120, 0.7),
    ('leaf', 580, 700, -20, 0.75),
]


def main(path):
    defs = ''.join(f'<g id="{k}">{"".join(f())}</g>' for k, (f, _) in DEFS.items())
    uses = []
    for kind, x, y, rot, sc in PLACES:
        r = DEFS[kind][1] * sc
        # repeat a flower on the other side when it crosses an edge, so the tile has no seams
        xs = [x] + ([x + T] if x - r < 0 else []) + ([x - T] if x + r > T else [])
        ys = [y] + ([y + T] if y - r < 0 else []) + ([y - T] if y + r > T else [])
        for xx in xs:
            for yy in ys:
                uses.append(f'<use href="#{kind}" transform="translate({xx} {yy}) rotate({rot}) scale({sc})"/>')
    # scattered pollen dots, as in the old tile
    dots = []
    seed = 11
    for _ in range(26):
        seed = (seed * 9301 + 49297) % 233280
        x = seed / 233280 * T
        seed = (seed * 9301 + 49297) % 233280
        y = seed / 233280 * T
        dots.append(f'<circle class="d" cx="{x:.0f}" cy="{y:.0f}" r="1.6"/>')
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="{T}" height="{T}" '
           f'viewBox="0 0 {T} {T}"><style>{STYLE}</style><defs>{defs}</defs>{"".join(uses)}{"".join(dots)}</svg>')
    svg = svg.replace('<use href=', '<use xlink:href=')  # older Safari needs xlink:href
    with open(path, 'w') as fh:
        fh.write(svg)
    print(path, len(svg), 'bytes')


if __name__ == '__main__':
    main(sys.argv[1])
