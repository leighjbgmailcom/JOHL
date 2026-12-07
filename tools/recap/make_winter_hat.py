#!/usr/bin/env python3
"""Draws Arnie's winter hat (earflaps, a pom-pom and the JOHL patch) onto
the bareheaded scene, for recaps whose recaps.json entry has
"winter_hat": true (first worn Dec 6, 2026, after he threw his cap on
Nov 29).

    python3 tools/recap/make_winter_hat.py

Writes recaps/arnie/scene/scene-winterhat.webp and face-winterhat.jpg.
Run it once; the pictures are committed. Coordinates are scene pixels.
"""
import math
import os
from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
SCENE = os.path.join(HERE, "..", "..", "recaps", "arnie", "scene")
S = 4  # supersampling

INK = (27, 27, 27, 255)
BODY = (120, 38, 44, 255)       # knit, a JOHL-ish dark red
BODY_SHADE = (92, 28, 34, 255)
CUFF = (232, 224, 206, 255)     # cream cuff
CUFF_SHADE = (205, 196, 176, 255)
POM = (240, 234, 220, 255)
PATCH = (201, 180, 138, 255)
PATCH_INK = (70, 52, 34, 255)


def P(pts):
    return [(x * S, y * S) for x, y in pts]


def bez(p0, p1, p2, n=40):
    out = []
    for i in range(n + 1):
        t = i / n
        out.append(((1 - t) ** 2 * p0[0] + 2 * (1 - t) * t * p1[0] + t * t * p2[0],
                    (1 - t) ** 2 * p0[1] + 2 * (1 - t) * t * p1[1] + t * t * p2[1]))
    return out


def shape(d, pts, fill, w=3):
    d.polygon(P(pts), fill=fill, outline=INK, width=int(w * S))


def hat_layer(size):
    W, H = size
    L = Image.new("RGBA", (W * S, H * S), (0, 0, 0, 0))
    d = ImageDraw.Draw(L)

    # earflaps (behind the cuff), with their strings
    left = [(568, 452), (600, 458), (598, 505), (590, 532), (580, 546), (570, 536), (564, 506)]
    right = [(748, 462), (786, 456), (792, 500), (786, 530), (772, 548), (758, 536), (750, 504)]
    for flap, tip in ((left, (580, 546)), (right, (772, 548))):
        shape(d, flap, BODY)
        # braided string and a little tassel
        string = bez(tip, (tip[0] - 6, tip[1] + 25), (tip[0] - 2, tip[1] + 46), 20)
        d.line(P(string), fill=INK, width=int(6 * S), joint="curve")
        d.line(P(string), fill=CUFF, width=int(3 * S), joint="curve")
        tx, ty = string[-1]
        shape(d, [(tx - 5, ty - 2), (tx + 5, ty - 2), (tx + 7, ty + 14), (tx - 7, ty + 14)], CUFF, 2)
    # flap stitching
    for flap in (left, right):
        cx = sum(p[0] for p in flap) / len(flap)
        d.line(P([(cx, 470), (cx, 528)]), fill=BODY_SHADE, width=int(2 * S))

    # knit body: a dome over the head
    top = (677, 378)
    body = bez((572, 448), (566, 380), top) + bez(top, (790, 380), (782, 452))[1:]
    body += [(782, 452), (572, 448)]
    shape(d, body, BODY)
    # shade on the far side and knit ribs fanning to the top
    shade = bez((735, 392), (790, 400), (782, 450)) + [(748, 450)]
    d.polygon(P(shade), fill=BODY_SHADE)
    for k in range(-4, 5):
        bx = 677 + k * 24
        mid = (677 + k * 17, 410)
        d.line(P(bez((677 + k * 4, 386), mid, (bx, 440), 20)), fill=BODY_SHADE, width=int(2 * S))
    d.line(P(bez((572, 448), (566, 380), top) + bez(top, (790, 380), (782, 452))[1:]), fill=INK, width=int(3 * S), joint="curve")

    # folded cuff around the forehead
    cuff_top = bez((570, 440), (677, 412), (784, 446))
    cuff_bot = bez((786, 484), (677, 450), (570, 474))
    shape(d, cuff_top + cuff_bot, CUFF)
    d.polygon(P(bez((744, 434), (770, 440), (784, 446)) + [(786, 484), (748, 470)]), fill=CUFF_SHADE)
    for i in range(1, 22):
        t = i / 22
        a = cuff_top[int(t * 40)]
        b = cuff_bot[40 - int(t * 40)]
        d.line(P([a, b]), fill=CUFF_SHADE, width=int(1.6 * S))
    d.line(P(cuff_top + cuff_bot + [cuff_top[0]]), fill=INK, width=int(3 * S), joint="curve")

    # the JOHL patch on the front of the cuff
    pc = (664, 448)
    pw, ph = 70, 30
    patch = [(pc[0] - pw / 2, pc[1] - ph / 2 + 3), (pc[0] + pw / 2, pc[1] - ph / 2),
             (pc[0] + pw / 2 + 1, pc[1] + ph / 2 - 2), (pc[0] - pw / 2 + 1, pc[1] + ph / 2 + 1)]
    shape(d, patch, PATCH, 2.5)
    font = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 23 * S)
    d.text((pc[0] * S, (pc[1] + 1) * S), "JOHL", font=font, fill=PATCH_INK, anchor="mm",
           stroke_width=int(0.6 * S), stroke_fill=PATCH_INK)

    # pom-pom
    pom = (673, 369)
    blobs = [(math.cos(a) * 20, math.sin(a) * 19) for a in [i * math.pi / 6 for i in range(12)]]
    for bx, by in blobs:
        d.ellipse([((pom[0] + bx - 9) * S, (pom[1] + by - 9) * S), ((pom[0] + bx + 9) * S, (pom[1] + by + 9) * S)],
                  fill=INK)
    for bx, by in blobs:
        d.ellipse([((pom[0] + bx - 6.5) * S, (pom[1] + by - 6.5) * S), ((pom[0] + bx + 6.5) * S, (pom[1] + by + 6.5) * S)],
                  fill=POM)
    d.ellipse([((pom[0] - 21) * S, (pom[1] - 20) * S), ((pom[0] + 21) * S, (pom[1] + 20) * S)], fill=POM)
    for a in range(0, 360, 40):
        r = math.radians(a)
        x, y = pom[0] + math.cos(r) * 10, pom[1] + math.sin(r) * 10
        d.line(P([(x, y), (x + math.cos(r) * 7, y + math.sin(r) * 7)]), fill=CUFF_SHADE, width=int(1.5 * S))

    return L.resize((W, H), Image.LANCZOS)


def main():
    base = Image.open(os.path.join(SCENE, "scene-nohat.webp")).convert("RGBA")
    out = base.copy()
    out.alpha_composite(hat_layer(base.size))
    out.convert("RGB").save(os.path.join(SCENE, "scene-winterhat.webp"), quality=90, method=6)
    # small face for the home page, the same framing as face.jpg
    box = tuple(int(v) for v in os.environ.get("FACE_BOX", "545,340,805,600").split(","))
    out.convert("RGB").crop(box).resize((160, 160), Image.LANCZOS).save(
        os.path.join(SCENE, "face-winterhat.jpg"), quality=88)
    print("wrote scene-winterhat.webp and face-winterhat.jpg")


if __name__ == "__main__":
    main()
