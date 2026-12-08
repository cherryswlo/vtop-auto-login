"""Make numbered contact sheets of captchas for hand labeling.

Usage: python sheet.py RAW_DIR OUT_DIR START COUNT [PER_SHEET]
"""
import os, sys
from PIL import Image, ImageDraw, ImageFont

raw, out, start, count = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
per = int(sys.argv[5]) if len(sys.argv) > 5 else 20
font = ImageFont.truetype("/System/Library/Fonts/Supplemental/Arial Bold.ttf", 22)
os.makedirs(out, exist_ok=True)
for s0 in range(start, start + count, per):
    ids = list(range(s0, min(s0 + per, start + count)))
    rows = (len(ids) + 1) // 2
    sheet = Image.new("RGB", (2 * 480, rows * 88), "white")
    d = ImageDraw.Draw(sheet)
    for k, i in enumerate(ids):
        x, y = (k % 2) * 480, (k // 2) * 88
        im = Image.open(os.path.join(raw, f"{i:05d}.jpg")).convert("RGB").resize((400, 80), Image.LANCZOS)
        sheet.paste(im, (x + 70, y + 4))
        d.text((x + 4, y + 30), str(i), fill="blue", font=font)
    sheet.save(os.path.join(out, f"sheet_{s0:05d}.png"))
