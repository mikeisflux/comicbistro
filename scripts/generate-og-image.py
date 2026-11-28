#!/usr/bin/env python3
"""Generates web/public/og-image.png (1200x630), og-distribution.png (same card)
and favicon.png (64x64 honeycomb) in the Comic Bistro palette.
Run: python3 scripts/generate-og-image.py  (needs Pillow)."""
from PIL import Image, ImageDraw, ImageFont

W, H = 1200, 630
CREAM = (255, 251, 243)
COFFEE = (42, 23, 11)
HONEY = (242, 178, 58)
GOLD = (200, 135, 26)
AMBER = (154, 100, 16)
INK = (26, 18, 8)
SANS_B = "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"
SERIF_BI = "/usr/share/fonts/truetype/liberation/LiberationSerif-BoldItalic.ttf"
SANS_R = "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf"

def hexagon(d, cx, cy, r, fill=None, outline=None, width=3):
    import math
    pts = [(cx + r * math.cos(math.radians(60 * i - 30)), cy + r * math.sin(math.radians(60 * i - 30))) for i in range(6)]
    d.polygon(pts, fill=fill, outline=outline, width=width)

img = Image.new("RGB", (W, H), CREAM)
d = ImageDraw.Draw(img)
# coffee band at the bottom, honey rule
d.rectangle([0, H - 110, W, H], fill=COFFEE)
d.rectangle([0, H - 114, W, H - 110], fill=HONEY)
# honeycomb cluster, top right
for cx, cy in [(1010, 90), (1070, 125), (1010, 160), (950, 125), (1070, 195), (950, 195)]:
    hexagon(d, cx, cy, 34, outline=GOLD, width=4)
hexagon(d, 1010, 125, 34, fill=HONEY, outline=AMBER, width=4)
# wordmark
f1 = ImageFont.truetype(SERIF_BI, 150)
d.text((70, 110), "Comic", font=f1, fill=(110, 110, 110))
d.text((70 + d.textlength("Comic ", font=f1), 110), "Bistro", font=f1, fill=GOLD)
f2 = ImageFont.truetype(SANS_B, 46)
d.text((78, 300), "DISTRIBUTION FOR INDEPENDENT COMICS", font=f2, fill=INK)
f3 = ImageFont.truetype(SANS_R, 30)
d.text((80, 372), "Publishers list. Comic shops order at wholesale from a monthly catalog.", font=f3, fill=(107, 90, 69))
d.text((80, 414), "We print to the count and ship. Everyone gets paid.", font=f3, fill=(107, 90, 69))
f4 = ImageFont.truetype(SANS_B, 30)
d.text((80, H - 72), "comicbistro.com", font=f4, fill=HONEY)
img.save("web/public/og-image.png", optimize=True)
img.save("web/public/og-distribution.png", optimize=True)

fav = Image.new("RGBA", (64, 64), (0, 0, 0, 0))
fd = ImageDraw.Draw(fav)
hexagon(fd, 32, 32, 30, fill=COFFEE)
hexagon(fd, 32, 32, 18, fill=HONEY)
fav.save("web/public/favicon.png")
print("wrote web/public/og-image.png, og-distribution.png, favicon.png")
