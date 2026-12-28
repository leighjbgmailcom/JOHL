#!/usr/bin/env python3
"""Draws Arnie's loud JOHL tie (bright stripes with "JOHL" all over it),
gives his vest the same pattern, and swaps the two coffees on the bench
for his new thermos and a puck, onto the scene, for recaps whose recaps.json entry has "tie": true
(first worn Dec 27, 2026, for the Don Cherry Hall of Fame plug).

    python3 tools/recap/make_tie.py

Writes recaps/arnie/scene/scene-tie.webp and front-tie.webp (the on-camera
picture and its foreground layer) and
share-tie.jpg (the email picture; use it as the entry's "email_image").
Run it once; the pictures are committed. Coordinates are scene pixels.
"""
import os
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from scipy import ndimage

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


def vest_pattern(size, scale):
    """The tie's loud pattern as a big sheet: gold, diagonal pink and teal
    stripes, JOHL in rows."""
    W, H = size
    pat = Image.new("RGB", (W, H), GOLD[:3])
    d = ImageDraw.Draw(pat)
    step = 26 * scale
    i, y = 0, -W
    while y < H + W:
        col = (PINK if i % 2 == 0 else TEAL)[:3]
        d.polygon([(0, y), (W, y - W * 0.6), (W, y - W * 0.6 + step * 0.45), (0, y + step * 0.45)], fill=col)
        y += step
        i += 1
    font = ImageFont.truetype(FONT, max(8, int(15 * scale)))
    for n, ty in enumerate(range(0, H, int(26 * scale))):
        for tx in range(-int(40 * scale) + (n % 2) * int(30 * scale), W, int(60 * scale)):
            d.text((tx, ty), "JOHL", font=font, fill=WHITE[:3], stroke_width=max(1, int(1.6 * scale)), stroke_fill=INK[:3])
    return pat


def vest_mask(img, seeds):
    """The olive vest: olive-brown pixels connected to the seed points (y, x)."""
    a = np.asarray(img.convert("RGB")).astype(int)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    m = (r >= g) & (g >= b) & (r - b >= 18) & (r - b <= 80) & (r >= 55) & (r <= 200) & (g >= 0.76 * r) & (g <= 0.93 * r)
    lab, _ = ndimage.label(m)
    keep = {lab[y, x] for y, x in seeds} - {0}
    mm = np.isin(lab, list(keep))
    return ndimage.binary_closing(mm, iterations=2) & (np.asarray(img.convert("L")) > 40)


def paint_vest(img, mask, scale):
    """Recolours the vest with the pattern, keeping its shading and folds."""
    rgba = img.convert("RGBA")
    a = np.asarray(rgba).astype(float)
    lum = a[..., :3].mean(axis=2)
    shade = np.clip(lum / 95.0, 0.35, 1.25)[..., None]  # 95 = the vest's usual brightness
    pat = np.asarray(vest_pattern(rgba.size, scale)).astype(float)
    out = a.copy()
    out[..., :3] = np.where(mask[..., None], np.clip(pat * shade, 0, 255), a[..., :3])
    return Image.fromarray(out.astype("uint8"), "RGBA")


def bench_props(img):
    """Swaps the two coffees on the bench for Arnie's new steel thermos
    (over the Timmies cup) and a puck (where the small cup was)."""
    rgba = img.convert("RGBA")
    a = np.asarray(rgba).copy()
    # 1. take the small cup out, keeping Arnie's leg, and fill the wall back in
    m = Image.new("L", rgba.size, 0)
    md = ImageDraw.Draw(m)
    md.ellipse([327, 855, 406, 884], fill=255)
    md.polygon([(330, 872), (404, 872), (394, 966), (340, 966)], fill=255)
    mask = np.asarray(m) > 0
    rgb = a[..., :3].astype(int)
    leg = (rgb[..., 2] > rgb[..., 0] + 15) & (rgb[..., 2] > 70)
    mask = ndimage.binary_dilation(mask, iterations=3) & ~leg
    # repaint what was behind it: the red rail, the grey wall, the phone
    # cable and the edge of the bench (all straight lines here)
    def line_y(x, p, q):
        return p[1] + (q[1] - p[1]) * (x - p[0]) / (q[0] - p[0])
    RAIL, WALL, WOOD = (150, 44, 42), (164, 155, 139), (150, 104, 58)
    CABLE_IN = (96, 92, 91)
    ys, xs = np.nonzero(mask)
    for y, x in zip(ys, xs):
        rail = line_y(x, (322, 859), (412, 842))
        cab = line_y(x, (326, 905), (408, 919))
        bench = line_y(x, (324, 936), (408, 930))
        if y < rail - 1.5:
            c = RAIL
        elif y <= rail + 1.5:
            c = INK[:3]
        elif abs(y - cab) <= 1.5:
            c = CABLE_IN
        elif abs(y - cab) <= 3.5:
            c = INK[:3]
        elif y < bench - 3:
            c = WALL
        elif y <= bench + 3:
            c = INK[:3]
        elif abs(y - 968) <= 1.2:
            c = INK[:3]
        else:
            c = WOOD
        a[y, x, :3] = c
    out = Image.fromarray(a, "RGBA")

    L = Image.new("RGBA", (out.width * S, out.height * S), (0, 0, 0, 0))
    d = ImageDraw.Draw(L)

    def Q(pts):
        return [(x * S, y * S) for x, y in pts]

    # 2. the puck, lying on the bench
    cx, cy, rx, ry, th = 366, 952, 25, 8, 9
    d.rectangle(Q([(cx - rx, cy), (cx + rx, cy + th)]), fill=(22, 22, 24, 255))
    d.ellipse(Q([(cx - rx, cy + th - ry), (cx + rx, cy + th + ry)]), fill=(22, 22, 24, 255), outline=INK, width=int(2.5 * S))
    d.rectangle(Q([(cx - rx + 1.2, cy), (cx + rx - 1.2, cy + th)]), fill=(22, 22, 24, 255))
    d.line(Q([(cx - rx, cy), (cx - rx, cy + th)]), fill=INK, width=int(2.5 * S))
    d.line(Q([(cx + rx, cy), (cx + rx, cy + th)]), fill=INK, width=int(2.5 * S))
    d.ellipse(Q([(cx - rx, cy - ry), (cx + rx, cy + ry)]), fill=(48, 48, 52, 255), outline=INK, width=int(2.5 * S))
    d.arc(Q([(cx - rx + 6, cy - ry + 2), (cx + rx - 6, cy + ry - 2)]), 200, 290, fill=(110, 110, 118, 255), width=int(1.6 * S))

    # 3. the thermos, over the Timmies cup
    x0, x1, top, cap, bot = 104, 214, 812, 850, 1018
    steel = Image.new("RGBA", (int((x1 - x0) * S), int((bot - cap) * S)))
    sd = ImageDraw.Draw(steel)
    for i in range(steel.width):
        t = i / steel.width
        v = 120 + 120 * max(0.0, 1 - abs(t - 0.3) / 0.22) + 40 * (1 - abs(t - 0.5) * 2)
        v = min(245, v) * (0.75 if t > 0.86 else 1)
        sd.line([(i, 0), (i, steel.height)], fill=(int(v * 0.96), int(v), int(v * 1.03), 255))
    body = Image.new("L", steel.size, 0)
    ImageDraw.Draw(body).rounded_rectangle([0, 0, steel.width - 1, steel.height - 1], radius=int(14 * S), fill=255)
    L.paste(steel, (int(x0 * S), int(cap * S)), body)
    d.rounded_rectangle(Q([(x0, cap), (x1, bot)]), radius=int(14 * S), outline=INK, width=int(3 * S))
    # gold JOHL band to match the tie
    d.rectangle(Q([(x0 + 1.5, 905), (x1 - 1.5, 937)]), fill=GOLD, outline=INK, width=int(2.5 * S))
    for k in range(0, 92, 18):
        d.polygon(Q([(x0 + k, 937), (x0 + k + 10, 905), (x0 + k + 16, 905), (x0 + k + 6, 937)]), fill=PINK)
    d.rectangle(Q([(x0 + 1.5, 905), (x1 - 1.5, 937)]), outline=INK, width=int(2.5 * S))
    big = ImageFont.truetype(FONT, int(22 * S))
    d.text(((x0 + x1) / 2 * S, 921 * S), "JOHL", font=big, fill=WHITE, anchor="mm", stroke_width=int(2 * S), stroke_fill=INK)
    # the cap (also the cup), with grip ridges
    d.rounded_rectangle(Q([(x0 + 6, top), (x1 - 6, cap + 4)]), radius=int(8 * S), fill=(58, 60, 66, 255), outline=INK, width=int(3 * S))
    for gx in range(x0 + 16, x1 - 10, 11):
        d.line(Q([(gx, top + 7), (gx, cap - 3)]), fill=(90, 93, 100, 255), width=int(2 * S))
    d.line(Q([(x0 + 2, cap + 6), (x1 - 2, cap + 6)]), fill=INK, width=int(3 * S))
    out.alpha_composite(L.resize(out.size, Image.LANCZOS))
    return out


# seed points (y, x) on the vest, in scene pixels
VEST_SEEDS = [(700, 600), (720, 720), (800, 740), (760, 610), (650, 760), (640, 840)]


def main():
    base = Image.open(os.path.join(SCENE, "scene.webp")).convert("RGBA")
    vmask = vest_mask(base, VEST_SEEDS)
    base = paint_vest(base, vmask, 1.0)
    base = bench_props(base)
    base.alpha_composite(tie_layer(base.size, 667, 690, 1.12))
    base.convert("RGB").save(os.path.join(SCENE, "scene-tie.webp"), quality=90, method=6)
    # Arnie's body is in the foreground layer too, drawn over the scene
    front = Image.open(os.path.join(SCENE, "front.webp")).convert("RGBA")
    fa = np.asarray(front)[..., 3]
    front = paint_vest(front, vmask & (fa > 0), 1.0)
    front = bench_props(front)
    layer = tie_layer(front.size, 667, 690, 1.12)
    alpha = Image.composite(layer.getchannel("A"), Image.new("L", front.size, 0), front.getchannel("A"))
    layer.putalpha(alpha)  # only where the foreground already has something
    front.alpha_composite(layer)
    front.save(os.path.join(SCENE, "front-tie.webp"), quality=90, method=6)

    share = Image.open(os.path.join(SCENE, "share.jpg")).convert("RGBA")
    seeds = [tuple(int(v) for v in p.split(":")) for p in
             os.environ.get("SHARE_VEST", "520:760 500:900 560:880 600:930 540:950 600:740").split()]
    share = paint_vest(share, vest_mask(share, seeds), 1.1)
    sx, sy, sk = (float(v) for v in os.environ.get("SHARE_TIE", "818,558,1.15").split(","))
    share.alpha_composite(tie_layer(share.size, sx, sy, sk))
    share.convert("RGB").save(os.path.join(SCENE, "share-tie.jpg"), quality=88)
    print("wrote scene-tie.webp, front-tie.webp and share-tie.jpg")


if __name__ == "__main__":
    main()
