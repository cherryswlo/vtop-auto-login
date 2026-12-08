"""Predict labels for real captchas and draw review sheets (image + guess + confidence).

Usage: python predict_sheet.py model.pt DATA_DIR START COUNT OUT_DIR
Writes OUT_DIR/guesses.txt ("NNNNN GUESS CONF") and sheet_NNNNN.png (20 per sheet).
"""
import os, sys
import torch
from PIL import Image, ImageDraw, ImageFont
from model import Net, decode, to_tensor

m = Net(); m.load_state_dict(torch.load(sys.argv[1], map_location="cpu")); m.eval()
data, start, count, out = sys.argv[2], int(sys.argv[3]), int(sys.argv[4]), sys.argv[5]
os.makedirs(out, exist_ok=True)
font = ImageFont.truetype("/System/Library/Fonts/Supplemental/Arial Bold.ttf", 24)
small = ImageFont.truetype("/System/Library/Fonts/Supplemental/Arial.ttf", 16)
ids = [f"{i:05d}" for i in range(start, start + count) if os.path.exists(os.path.join(data, "raw", f"{i:05d}.jpg"))]
imgs = [Image.open(os.path.join(data, "raw", f"{i}.jpg")).convert("RGB") for i in ids]
with torch.no_grad():
    logits = m(torch.stack([to_tensor(im) for im in imgs]))
res = [decode(l) for l in logits]
with open(os.path.join(out, "guesses.txt"), "a") as f:
    for i, (t, c) in zip(ids, res):
        f.write(f"{i} {t or '-'} {c:.3f}\n")
for s0 in range(0, len(ids), 20):
    chunk = list(range(s0, min(s0 + 20, len(ids))))
    sheet = Image.new("RGB", (2 * 560, 10 * 88), "white")
    d = ImageDraw.Draw(sheet)
    for k, j in enumerate(chunk):
        x, y = (k % 2) * 560, (k // 2) * 88
        sheet.paste(imgs[j].resize((360, 72), Image.LANCZOS), (x + 70, y + 8))
        d.text((x + 2, y + 30), ids[j][-3:], fill="blue", font=small)
        t, c = res[j]
        d.text((x + 438, y + 20), t or "-", fill="black" if c >= 0.7 else "red", font=font)
        d.text((x + 438, y + 52), f"{c:.2f}", fill="gray", font=small)
    sheet.save(os.path.join(out, f"sheet_{ids[chunk[0]]}.png"))
print("wrote", len(ids))
