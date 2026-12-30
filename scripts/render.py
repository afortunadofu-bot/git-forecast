"""Turn recorded terminal frames (JSON lines on stdin) into a GIF or PNG.

    node scripts/record.js | python scripts/render.py docs/demo.gif

Dev-only. Needs Pillow; the published package does not include this folder.
"""
import json, os, sys
from PIL import Image, ImageDraw, ImageFont

CW, CH = 8, 16
FONTS = {
    "mono": ["CascadiaMono.ttf", "consola.ttf", "DejaVuSansMono.ttf", "Menlo.ttc"],
    "cjk": ["msjh.ttc", "NotoSansCJK-Regular.ttc", "PingFang.ttc"],
    "symbol": ["seguisym.ttf", "DejaVuSans.ttf", "Apple Symbols.ttf"],
}


def load(names, size):
    for n in names:
        try:
            return ImageFont.truetype(n, size)
        except OSError:
            pass
    return ImageFont.load_default()


FONT = {k: load(v, 13) for k, v in FONTS.items()}
BLOCKS = {c: i + 1 for i, c in enumerate("▁▂▃▄▅▆▇█")}


def rgb(n):
    return (n >> 16, (n >> 8) & 255, n & 255)


def face(ch):
    o = ord(ch)
    if 0x2E80 <= o <= 0xFFEF:
        return FONT["cjk"]
    if 0x2190 <= o <= 0x2BFF and not 0x2500 <= o <= 0x259F:
        return FONT["symbol"]
    return FONT["mono"]


def draw(frame):
    cols, rows, cells = frame["cols"], frame["rows"], frame["cells"]
    small = Image.new("RGB", (cols, rows * 2))
    px = small.load()
    texts = []
    for i, (ch, fg, bg) in enumerate(cells):
        x, y = i % cols, i // cols
        px[x, y * 2] = rgb(fg if ch == "▀" else bg)
        px[x, y * 2 + 1] = rgb(bg)
        if ch and ch not in " ▀":
            texts.append((x * CW, y * CH, ch, rgb(fg)))
    img = small.resize((cols * CW, rows * CH), Image.NEAREST)
    d = ImageDraw.Draw(img)
    for x, y, ch, c in texts:
        if ch == "━":
            d.rectangle([x, y + CH // 2 - 1, x + CW - 1, y + CH // 2], fill=c)
        elif ch in BLOCKS:
            d.rectangle([x, y + CH - BLOCKS[ch] * 2, x + CW - 2, y + CH - 1], fill=c)
        else:
            d.text((x, y + CH // 2), ch, font=face(ch), fill=c, anchor="lm")
    return img


def main():
    out = sys.argv[1]
    frames = [json.loads(line) for line in sys.stdin.buffer if line.strip()]
    if out.endswith(".png"):
        # contact sheet: every frame, two per row
        imgs = [draw(f) for f in frames]
        w, h = imgs[0].size
        per = 2 if len(imgs) > 1 else 1
        sheet = Image.new("RGB", (w * per, h * -(-len(imgs) // per)))
        for i, im in enumerate(imgs):
            sheet.paste(im, ((i % per) * w, (i // per) * h))
        sheet.save(out)
    else:
        imgs = [draw(f) for f in frames]
        # One shared palette, so colours do not flicker. Each distinct colour
        # counts once: by area, the water would crowd out the small fish.
        seen = set()
        for im in imgs[:: max(1, len(imgs) // 16)]:
            seen.update(c for n, c in im.getcolors(1 << 24) if n >= CW * CH // 2)
        swatch = Image.new("RGB", (len(seen), 1))
        swatch.putdata(sorted(seen))
        pal = swatch.quantize(255, method=Image.Quantize.MEDIANCUT)
        q = [im.quantize(palette=pal, dither=Image.Dither.NONE) for im in imgs]
        q[0].save(out, save_all=True, append_images=q[1:], loop=0,
                  duration=[f.get("ms", 100) for f in frames], optimize=False)
    print(f"{out}: {len(frames)} frames, {os.path.getsize(out) // 1024} KB", file=sys.stderr)


main()
