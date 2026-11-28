"""Generates Karrot's 200 logos into src/assets/logos.json.

20 designs x 10 frames. Colours: navy gradient background, brownish-orange, orange, green.
Run from the project folder:  python tools/make_logos.py
"""
import json
import os

NAVY_TOP, NAVY, RUST, ORANGE, GREEN = '#1c2d5a', '#080e22', '#b5541c', '#ff8a1f', '#35b862'

CARROT = 'M0 -112 C58 -112 86 -84 76 -42 L16 158 C10 176 -10 176 -16 158 L-76 -42 C-86 -84 -58 -112 0 -112 Z'
RIGHT_HALF = 'M0 -112 C58 -112 86 -84 76 -42 L16 158 C13 168 7 171 0 171 Z'
LEAVES = ('<path d="M-6 -108 C-70 -128 -80 -180 -66 -196 C-26 -190 -2 -150 -6 -108Z"/>'
          '<path d="M4 -108 C-14 -160 4 -202 24 -210 C50 -178 40 -130 4 -108Z"/>'
          '<path d="M14 -104 C30 -150 70 -172 90 -166 C86 -126 56 -102 14 -104Z"/>')

def leaves(x=0, y=0, s=1.0):
    return f'<g fill="{GREEN}" transform="translate({x} {y}) scale({s})">{LEAVES}</g>'

def notches(colour):
    return f'<path d="M-68 -34 l36 8 M62 14 l-32 7 M-38 60 l28 6" stroke="{colour}" stroke-width="12" stroke-linecap="round" fill="none"/>'

def place(body, x=256, y=274, s=1.0, a=0):
    return f'<g transform="translate({x} {y}) rotate({a}) scale({s})">{body}</g>'

def line(d, colour, width, extra=''):
    return f'<path d="{d}" fill="none" stroke="{colour}" stroke-width="{width}" stroke-linecap="round" stroke-linejoin="round" {extra}/>'

L = {}

L['Two Tone'] = place(leaves() + f'<path d="{CARROT}" fill="{ORANGE}"/><path d="{RIGHT_HALF}" fill="{RUST}"/>', a=38)

L['Root K'] = (line('M290 276 L378 188', ORANGE, 62) + line('M300 268 L380 390', RUST, 62)
    + place(leaves() + f'<path d="{CARROT}" fill="{ORANGE}"/>' + notches(RUST), x=184, s=.98))

stripes = ''.join(f'<path d="M-120 {y} L120 {y - 46} L120 {y - 8} L-120 {y + 38} Z" fill="{c}"/>'
                  for y, c in ((-70, ORANGE), (-20, RUST), (30, ORANGE), (80, RUST), (130, ORANGE), (180, RUST)))
L['Slices'] = (f'<defs><clipPath id="clip"><path d="{CARROT}"/></clipPath></defs>'
    + place(leaves() + f'<path d="{CARROT}" fill="{ORANGE}"/><g clip-path="url(#clip)">{stripes}</g>', a=32))

L['Compass'] = (f'<circle cx="256" cy="256" r="178" fill="none" stroke="{RUST}" stroke-width="22"/>'
    + line('M256 104 V128 M256 384 V408 M104 256 H128 M384 256 H408', ORANGE, 16)
    + place(f'<path d="M0 -138 L50 0 L-50 0 Z" fill="{GREEN}"/><path d="M0 138 L50 0 L-50 0 Z" fill="{ORANGE}"/>'
            f'<circle r="21" fill="{NAVY}"/>', y=256, a=40))

L['Web Globe'] = (leaves(256, 258, .95)
    + f'<circle cx="256" cy="284" r="150" fill="{ORANGE}"/>'
    + line('M106 284 H406 M130 206 Q256 250 382 206 M130 362 Q256 318 382 362', RUST, 15)
    + f'<ellipse cx="256" cy="284" rx="68" ry="150" fill="none" stroke="{RUST}" stroke-width="15"/>'
    + line('M256 134 V434', RUST, 15))

# The default: only a carrot, in orange and green. Three sharp triangles are cut out of it,
# so the navy behind shows through as its lines.
KARROT_BODY = 'M0 -112 C54 -112 88 -88 78 -46 L10 166 C6 178 -6 178 -10 166 L-78 -46 C-88 -88 -54 -112 0 -112 Z'
KARROT_CUTS = ('M-110 -52 L10 -26 L-110 -14 Z'
               'M110 8 L-12 34 L110 46 Z'
               'M-110 66 L4 88 L-110 100 Z')
KARROT_LEAVES = ('M-8 -124 C-62 -134 -86 -176 -76 -204 C-34 -196 -8 -164 -8 -124 Z'
                 'M0 -124 C-30 -166 -18 -210 0 -232 C18 -210 30 -166 0 -124 Z'
                 'M8 -124 C8 -164 34 -196 76 -204 C86 -176 62 -134 8 -124 Z')
L['Karrot'] = (
    '<defs><mask id="cuts" maskUnits="userSpaceOnUse" x="-140" y="-250" width="280" height="450">'
    f'<rect x="-140" y="-250" width="280" height="450" fill="#fff"/><path d="{KARROT_CUTS}" fill="#000"/></mask></defs>'
    + place(f'<path d="{KARROT_BODY}" fill="{ORANGE}" mask="url(#cuts)"/><path d="{KARROT_LEAVES}" fill="{GREEN}"/>',
            x=256, y=279, s=.95, a=38))

L['Swoosh'] = (line('M118 354 C60 232 132 96 270 92 C350 90 410 134 430 190', RUST, 28)
    + line('M396 322 C358 396 270 436 190 408', GREEN, 28)
    + place(leaves() + f'<path d="{CARROT}" fill="{ORANGE}"/>' + notches(RUST), x=252, y=272, s=.83, a=40))

facets = [((-62, -108), (0, -112), (-20, -42), ORANGE), ((-62, -108), (-20, -42), (-78, -46), RUST),
          ((0, -112), (62, -108), (30, -40), RUST), ((0, -112), (30, -40), (-20, -42), ORANGE),
          ((62, -108), (78, -46), (30, -40), ORANGE), ((-78, -46), (-20, -42), (-38, 54), ORANGE),
          ((-20, -42), (30, -40), (-38, 54), RUST), ((30, -40), (40, 56), (-38, 54), ORANGE),
          ((30, -40), (78, -46), (40, 56), RUST), ((-38, 54), (40, 56), (0, 170), RUST)]
gems = ''.join(f'<path d="M{a[0]} {a[1]} L{b[0]} {b[1]} L{c[0]} {c[1]} Z" fill="{col}" stroke="{col}" stroke-width="2" stroke-linejoin="round"/>'
               for a, b, c, col in facets)
crystal_leaves = (f'<path d="M-6 -112 L-72 -146 L-58 -196 L-20 -158 Z M14 -112 L52 -160 L96 -164 L66 -120 Z M-2 -112 L-10 -172 L24 -212 L34 -150 Z" fill="{GREEN}" stroke="{NAVY}" stroke-width="5" stroke-linejoin="round"/>')
L['Low Poly'] = place(crystal_leaves + gems, y=276, a=36)

L['Navy Bunny'] = (
    f'<g fill="{ORANGE}"><ellipse cx="196" cy="160" rx="42" ry="104" transform="rotate(-12 196 160)"/>'
    f'<ellipse cx="316" cy="160" rx="42" ry="104" transform="rotate(12 316 160)"/><ellipse cx="256" cy="322" rx="142" ry="124"/></g>'
    f'<g fill="{RUST}"><ellipse cx="196" cy="156" rx="18" ry="72" transform="rotate(-12 196 156)"/>'
    f'<ellipse cx="316" cy="156" rx="18" ry="72" transform="rotate(12 316 156)"/>'
    f'<circle cx="168" cy="346" r="24"/><circle cx="344" cy="346" r="24"/></g>'
    f'<g fill="{NAVY}"><circle cx="206" cy="298" r="19"/><circle cx="306" cy="298" r="19"/></g>'
    f'<path d="M236 338 Q256 326 276 338 Q266 362 256 362 Q246 362 236 338Z" fill="{GREEN}"/>'
    + line('M256 362 Q256 388 230 388 M256 362 Q256 388 282 388', NAVY, 10))

L['Sprout Badge'] = (f'<circle cx="256" cy="256" r="182" fill="{ORANGE}"/><circle cx="256" cy="256" r="152" fill="{NAVY}"/>'
    + line('M204 176 V366', ORANGE, 48) + line('M222 282 L312 190', ORANGE, 48) + line('M238 272 L318 364', RUST, 48)
    + f'<path d="M338 126 C338 62 392 38 448 48 C448 110 400 140 338 126 Z" fill="{GREEN}" stroke="{NAVY}" stroke-width="12"/>')


SEEN = L  # logos 11-20 (16 is Karrot, the default)
L = {}
body = f'<path d="{CARROT}" fill="{ORANGE}"/>'

L['Classic'] = place(leaves() + body + notches(RUST), a=38)

L['Outline'] = place(
    f'<path d="{CARROT}" fill="none" stroke="{ORANGE}" stroke-width="22" stroke-linejoin="round"/>'
    + line('M-6 -126 C-64 -140 -74 -178 -64 -192 M6 -128 C2 -168 12 -192 26 -200 M20 -122 C38 -152 64 -166 86 -160', GREEN, 20)
    + notches(RUST), a=38)

L['Ripple'] = ''.join(f'<circle cx="256" cy="256" r="{r}" fill="none" stroke="{RUST}" stroke-width="14" opacity="{o}"/>'
                      for r, o in ((192, .35), (154, .6), (116, 1))) + place(leaves() + body + notches(RUST), s=.74, a=35)

L['Planet'] = (leaves(256, 240) + f'<circle cx="256" cy="262" r="124" fill="{ORANGE}"/>'
               + line('M168 224 l52 12 M334 276 l-48 10 M200 320 l40 9', RUST, 14)
               + line('M68 340 C110 394 244 374 368 319 C446 282 482 232 456 180', GREEN, 18)
               + f'<circle cx="456" cy="180" r="23" fill="{RUST}"/>')

L['Minimal'] = (f'<path d="M150 214 L362 214 L256 422 Z" fill="{ORANGE}" stroke="{ORANGE}" stroke-width="44" stroke-linejoin="round"/>'
                f'<g fill="{GREEN}"><circle cx="196" cy="126" r="27"/><circle cx="256" cy="104" r="27"/><circle cx="316" cy="126" r="27"/></g>')

PIXELS = ['......g..g....', '.....gg.gg....', '......gggg.gg.', '.......ggggg..', '......oooggg..', '.....ooooo....',
          '....oodooo....', '...ooooodo....', '..oooooo......', '..odooo.......', '.oooo.........', '.ooo..........', 'oo............']
FILL = {'g': GREEN, 'o': ORANGE, 'd': RUST}
L['Pixel'] = ''.join(f'<rect x="{95 + c * 25}" y="{94 + r * 25}" width="25.6" height="25.6" fill="{FILL[p]}"/>'
                     for r, row in enumerate(PIXELS) for c, p in enumerate(row) if p != '.')

L['Bunch'] = (place(leaves() + f'<path d="{CARROT}" fill="{RUST}"/>', x=190, y=282, s=.64, a=-26)
              + place(leaves() + f'<path d="{CARROT}" fill="{RUST}"/>', x=322, y=282, s=.64, a=26)
              + place(leaves() + body + notches(RUST), y=290, s=.78)
              + line('M196 330 Q256 356 316 330', GREEN, 18))

L['Big K'] = (line('M178 128 V386', ORANGE, 76) + line('M204 268 L344 134', ORANGE, 70) + line('M232 252 L352 382', RUST, 70)
              + f'<path d="M322 90 C330 52 378 38 420 48 C414 96 368 112 322 90 Z" fill="{GREEN}"/>')

L['Bolt'] = (f'<path d="M286 70 L130 292 H242 L214 446 L388 206 H272 L330 70 Z" fill="{ORANGE}" stroke="{ORANGE}" stroke-width="20" stroke-linejoin="round"/>'
             f'<path d="M272 206 H388 L214 446 L250 250 Z" fill="{RUST}"/>'
             f'<path d="M338 88 C348 52 392 40 434 52 C424 96 380 112 338 88 Z" fill="{GREEN}"/>')

L['Vault'] = (line('M178 238 V180 C178 76 334 76 334 180 V238', GREEN, 38)
              + f'<rect x="116" y="220" width="280" height="222" rx="48" fill="{ORANGE}"/>'
              + f'<circle cx="256" cy="308" r="34" fill="{NAVY}"/><path d="M238 320 H274 L286 386 H226 Z" fill="{NAVY}"/>'
              + line('M148 404 H364', RUST, 14))

NEW = L

def ring():
    return f'<circle cx="256" cy="256" r="196" fill="none" stroke="{ORANGE}" stroke-width="18"/>'

def double_ring():
    return (f'<circle cx="256" cy="256" r="202" fill="none" stroke="{RUST}" stroke-width="16"/>'
            f'<circle cx="256" cy="256" r="174" fill="none" stroke="{GREEN}" stroke-width="8"/>')

def hexagon():
    return f'<path d="M256 50 L434 153 V359 L256 462 L78 359 V153 Z" fill="none" stroke="{RUST}" stroke-width="24" stroke-linejoin="round"/>'

def diamond():
    return f'<path d="M256 38 L474 256 L256 474 L38 256 Z" fill="none" stroke="{ORANGE}" stroke-width="18" stroke-linejoin="round"/>'

def sunburst():
    return ''.join(f'<path d="M256 52 V84" stroke="{ORANGE if i % 2 else RUST}" stroke-width="18" stroke-linecap="round" transform="rotate({i * 22.5} 256 256)"/>'
                   for i in range(16))

def dotted():
    return ''.join(f'<circle cx="256" cy="62" r="{11 if i % 3 == 0 else 7}" fill="{GREEN if i % 3 == 0 else ORANGE}" transform="rotate({i * 15} 256 256)"/>'
                   for i in range(24))

def brackets():
    return (line('M66 150 V108 Q66 66 108 66 H150 M362 446 H404 Q446 446 446 404 V362', ORANGE, 20)
            + line('M362 66 H404 Q446 66 446 108 V150 M150 446 H108 Q66 446 66 404 V362', GREEN, 20))

def stripes_frame():
    return (line('M52 164 L164 52 M52 226 L226 52', RUST, 20) + line('M460 348 L348 460 M460 286 L286 460', GREEN, 20))

def horizon():
    return (line('M82 424 Q256 372 430 424', GREEN, 20) + line('M122 456 Q256 420 390 456', RUST, 16)
            + f'<circle cx="104" cy="112" r="20" fill="{ORANGE}"/><circle cx="414" cy="96" r="10" fill="{ORANGE}"/><circle cx="432" cy="180" r="7" fill="{GREEN}"/>')

# name, decoration, size of the design inside it, vertical nudge
FRAMES = [('Ring', ring, .66, 0), ('Double Ring', double_ring, .60, 0), ('Hexagon', hexagon, .60, 0),
          ('Diamond', diamond, .55, 0), ('Sunburst', sunburst, .66, 0), ('Dotted', dotted, .68, 0),
          ('Brackets', brackets, .70, 0), ('Stripes', stripes_frame, .72, 0), ('Horizon', horizon, .70, -30)]

def svg(content):
    return ('<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">'
            f'<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="{NAVY_TOP}"/>'
            f'<stop offset="1" stop-color="{NAVY}"/></linearGradient></defs>'
            f'<rect x="16" y="16" width="480" height="480" rx="118" fill="url(#bg)"/>{content}</svg>')

designs = list(NEW.items()) + list(SEEN.items())  # 1-10 new, 11-20 as first shown
logos = [{'id': i, 'name': name, 'svg': svg(art)} for i, (name, art) in enumerate(designs, 1)]
for frame_name, decoration, size, dy in FRAMES:
    for name, art in designs:
        inner = f'<g transform="translate(256 {256 + dy}) scale({size}) translate(-256 -256)">{art}</g>'
        logos.append({'id': len(logos) + 1, 'name': f'{name} {frame_name}', 'svg': svg(decoration() + inner)})

target = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'src', 'assets', 'logos.json')
os.makedirs(os.path.dirname(target), exist_ok=True)
with open(target, 'w', encoding='utf-8', newline='\n') as f:
    json.dump(logos, f, separators=(',', ':'))
print(len(logos), 'logos written; 16 is', logos[15]['name'])
