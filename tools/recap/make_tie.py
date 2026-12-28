#!/usr/bin/env python3
"""Draws Arnie's loud JOHL tie (bright stripes with "JOHL" all over it)
onto the scene, for recaps whose recaps.json entry has "tie": true
(first worn Dec 27, 2026, for the Don Cherry Hall of Fame plug).

    python3 tools/recap/make_tie.py

Writes recaps/arnie/scene/scene-tie.webp and front-tie.webp (the on-camera
picture and its foreground layer) and
share-tie.jpg (the email picture; use it as the entry's "email_image").
Run it once; the pictures are committed. Coordinates are scene pixels.
"""
import os
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
SCENE = os.path.join(HERE, "..", "..", "recaps", "arnie", "scene")
S = 4  # supersampling
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"

INK = (27, 27, 27, 255)
GOLD = (255, 204, 0, 255)
PINK = (230, 0, 126, 255)
TEAL = (0, 168, 168, 255)
WHITE = (255, 255, 255, 255)

# the tie in its own units: knot centre at (0, 0), pointing down
KNOT = [(-15, -10), (15, -10), (10, 10), (-10, 10)]
BLADE = [(-10, 9), (10, 9), (26, 116), (0, 138), (-26, 116)]


def tie_layer(size, ox, oy, k):
    """A transparent layer the size of the picture with the tie drawn on it,
    knot centre at (ox, oy), scaled by k."""
    W, H = size
    L = Image.new("RGBA", (W * S, H * S), (0, 0, 0, 0))
    m = k * S

    def P(pts):
        return [((ox + x * k) * S, (oy + y * k) * S) for x, y in pts]

    # loud pattern: gold with diagonal pink and teal stripes, JOHL all over
    pw, ph = int(56 * m), int(160 * m)
    pat = Image.new("RGBA", (pw, ph), GOLD)
    pd = ImageDraw.Draw(pat)
    step = 14 * m
    i = 0
    y = -pw
    while y < ph + pw:
        col = PINK if i % 2 == 0 else TEAL
        pd.polygon([(0, y), (pw, y - pw * 0.6), (pw, y - pw * 0.6 + step * 0.45), (0, y + step * 0.45)], fill=col)
        y += step
        i += 1
    # one JOHL per row, centred down the blade, alternating white and black
    font = ImageFont.truetype(FONT, max(6, int(8.5 * m)))
    cx = 28 * m  # the blade's centre line in pattern pixels (left = ox - 28k)
    for n, y in enumerate(range(30, 120, 13)):
        fill, edge = (WHITE, INK) if n % 2 == 0 else (INK, WHITE)
        pd.text((cx, (y + 12) * m), "JOHL", font=font, fill=fill, anchor="mm",
                stroke_width=max(1, int(0.9 * m)), stroke_fill=edge)

    # cut the pattern to the blade and the knot
    for poly in (BLADE, KNOT):
        mask = Image.new("L", (W * S, H * S), 0)
        ImageDraw.Draw(mask).polygon(P(poly), fill=255)
        tile = Image.new("RGBA", (W * S, H * S), (0, 0, 0, 0))
        left, top = int((ox - 28 * k) * S), int((oy - 12 * k) * S)
        tile.paste(pat, (left, top))
        L.paste(tile, (0, 0), mask)
    d = ImageDraw.Draw(L)
    d.polygon(P(BLADE), outline=INK, width=int(2.6 * m))
    d.polygon(P(KNOT), outline=INK, width=int(2.6 * m))
    # a crease down the middle and a shine on the knot
    d.line(P([(0, 14), (0, 128)]), fill=(0, 0, 0, 60), width=int(1.2 * m))
    d.line(P([(-7, -5), (2, -5)]), fill=(255, 255, 255, 170), width=int(1.6 * m))
    return L.resize((W, H), Image.LANCZOS)


def main():
    base = Image.open(os.path.join(SCENE, "scene.webp")).convert("RGBA")
    base.alpha_composite(tie_layer(base.size, 667, 690, 1.12))
    base.convert("RGB").save(os.path.join(SCENE, "scene-tie.webp"), quality=90, method=6)
    # Arnie's body is in the foreground layer too, drawn over the scene
    front = Image.open(os.path.join(SCENE, "front.webp")).convert("RGBA")
    layer = tie_layer(front.size, 667, 690, 1.12)
    alpha = Image.composite(layer.getchannel("A"), Image.new("L", front.size, 0), front.getchannel("A"))
    layer.putalpha(alpha)  # only where the foreground already has something
    front.alpha_composite(layer)
    front.save(os.path.join(SCENE, "front-tie.webp"), quality=90, method=6)

    share = Image.open(os.path.join(SCENE, "share.jpg")).convert("RGBA")
    sx, sy, sk = (float(v) for v in os.environ.get("SHARE_TIE", "818,558,1.15").split(","))
    share.alpha_composite(tie_layer(share.size, sx, sy, sk))
    share.convert("RGB").save(os.path.join(SCENE, "share-tie.jpg"), quality=88)
    print("wrote scene-tie.webp, front-tie.webp and share-tie.jpg")


if __name__ == "__main__":
    main()
