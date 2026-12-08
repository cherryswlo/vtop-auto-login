"""Synthetic look-alikes of the VTOP (VIT-AP) built-in captcha, for pre-training.

Real captchas: 200x40 JPEG, 6 characters from A-Z/0-9 in a bold sans (Arial Bold-like), dark red,
random size and vertical offset, tight spacing that sometimes overlaps. Background is either a
light gray rounded panel with long gray scratch lines drawn over the text, or a gray 10px grid
drawn over the text.
"""
import io, math, random
from PIL import Image, ImageDraw, ImageFont, ImageFilter

ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # no 0, 1, I, O (same as VTOP)
FONT_FILES = [
    ("/System/Library/Fonts/Supplemental/Arial Bold.ttf", 0.8),
    ("/System/Library/Fonts/Supplemental/Arial Rounded Bold.ttf", 0.05),
    ("/System/Library/Fonts/Supplemental/Verdana Bold.ttf", 0.05),
    ("/System/Library/Fonts/Supplemental/Tahoma Bold.ttf", 0.05),
    ("/System/Library/Fonts/Supplemental/Arial Narrow Bold.ttf", 0.05),
]
_fonts = {}

def font(path, size):
    key = (path, size)
    if key not in _fonts:
        _fonts[key] = ImageFont.truetype(path, size)
    return _fonts[key]

def pick_font():
    r, acc = random.random(), 0
    for path, p in FONT_FILES:
        acc += p
        if r < acc:
            return path
    return FONT_FILES[0][0]

def jitter(c, n=12):
    return tuple(max(0, min(255, v + random.randint(-n, n))) for v in c)

def gray(c, n=12):
    k = random.randint(-n, n)
    return tuple(max(0, min(255, v + k)) for v in c)

def render(text=None, rng=random):
    text = text or "".join(rng.choice(ALPHABET) for _ in range(6))
    W, H = 200, 40
    grid = rng.random() < 0.35
    img = Image.new("RGB", (W, H), (252, 253, 253))
    d = ImageDraw.Draw(img)
    panel = jitter((242, 244, 243), 3)
    if grid:
        d.rectangle([0, 0, W - 1, H - 1], fill=panel)
    else:
        d.rounded_rectangle([1, 1, W - 2, H - 2], radius=8, fill=panel)

    # text: one char at a time, random size / vertical offset, tight spacing
    path = pick_font()
    color = jitter((150, 18, 22), 15)
    x = rng.randint(20, 34)
    layer = Image.new("L", (W, H), 0)
    ld = ImageDraw.Draw(layer)
    for ch in text:
        size = rng.randint(24, 35)
        f = font(path, size)
        glyph = ch.lower() if ch.isalpha() and rng.random() < 0.05 else ch
        l, t, r, b = f.getbbox(glyph)
        top = rng.randint(5, max(5, H - 2 - (b - t)))  # where the glyph's ink starts
        ld.text((x - l, top - t), glyph, font=f, fill=255)
        x += (r - l) + rng.randint(-4, 8)
        if x > W - 22:
            x = W - 22
    if rng.random() < 0.2:
        layer = layer.rotate(rng.uniform(-2, 2), resample=Image.BILINEAR)
    img.paste(Image.new("RGB", (W, H), color), (0, 0), layer)

    if grid:
        gc = gray((184, 186, 186), 6)
        off = rng.randint(3, 6)
        for gx in range(off, W, 10):
            d.rectangle([gx, 0, gx + 1, H], fill=gc)
        for gy in range(off, H, 10):
            d.rectangle([0, gy, W, gy + 1], fill=gc)
        d.rectangle([0, 0, W - 1, H - 1], outline=gc, width=2)
    else:
        for _ in range(rng.randint(3, 9)):
            ang = math.radians(rng.uniform(-20, 20))
            cx, cy = rng.uniform(20, W - 20), rng.uniform(5, H - 5)
            L = rng.uniform(80, 240)
            dx, dy = math.cos(ang) * L / 2, math.sin(ang) * L / 2
            c = gray((200, 203, 206), 18)
            d.line([cx - dx, cy - dy, cx + dx, cy + dy], fill=c, width=rng.choice([1, 2, 2, 3]))
        if rng.random() < 0.5:  # whitish streaks that erase parts of letters
            for _ in range(rng.randint(1, 3)):
                y0 = rng.uniform(5, 35)
                d.line([rng.uniform(0, 80), y0, rng.uniform(120, 200), y0 + rng.uniform(-6, 6)],
                       fill=gray((235, 237, 238), 8), width=rng.choice([1, 2]))

    if rng.random() < 0.3:
        img = img.filter(ImageFilter.GaussianBlur(rng.uniform(0.2, 0.6)))
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=rng.randint(55, 90))
    buf.seek(0)
    return Image.open(buf).convert("RGB"), text

if __name__ == "__main__":
    import sys
    out = sys.argv[1]
    sheet = Image.new("RGB", (400, 10 * 42), "white")
    for k in range(20):
        im, t = render()
        sheet.paste(im, ((k % 2) * 200, (k // 2) * 42))
    sheet.resize((800, 10 * 42 * 2)).save(out)
