"""Contact sheet for match-dev review: one PNG per case, a row per variant,
iOS left and Android right, labelled. Reads a JSON spec on stdin:
{"out": path, "title": str, "rows": [{"label": str, "ios": path|null, "android": path|null}]}
"""
import json
import sys

from PIL import Image, ImageDraw, ImageFont

spec = json.load(sys.stdin)
COL_W = 520
LABEL_H = 40
FONT = ImageFont.load_default(size=24)
PAD = 12

cells = []
for row in spec["rows"]:
    pair = []
    for lane in ("ios", "android"):
        p = row.get(lane)
        if p:
            im = Image.open(p).convert("RGB")
            scale = COL_W / im.width
            im = im.resize((COL_W, max(1, int(im.height * scale))))
        else:
            im = None
        pair.append(im)
    cells.append((row["label"], pair))

height = LABEL_H + PAD
for _, pair in cells:
    height += LABEL_H + max((im.height for im in pair if im), default=40) + PAD
sheet = Image.new("RGB", (COL_W * 2 + PAD * 3, height), (40, 40, 40))
draw = ImageDraw.Draw(sheet)
draw.text((PAD, 8), spec["title"] + "   (iOS | Android)", fill=(255, 255, 255), font=FONT)
y = LABEL_H + PAD
for label, pair in cells:
    draw.text((PAD, y + 8), label, fill=(255, 220, 120), font=FONT)
    y += LABEL_H
    h = 40
    for i, im in enumerate(pair):
        x = PAD + i * (COL_W + PAD)
        if im:
            sheet.paste(im, (x, y))
            h = max(h, im.height)
        else:
            draw.text((x, y + 10), "no render", fill=(255, 90, 90), font=FONT)
    y += h + PAD
sheet.save(spec["out"])
print(spec["out"])
