"""SNS で共有されたときの画像 og.png（1200×630）を作る。フォントは Noto Serif JP（OFL）。

    python scripts/make_og.py
"""
import math
import random
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
W, H = 1200, 630
FONT = "C:/Windows/Fonts/NotoSerifJP-VF.ttf"
GOLD, TEAL, BLUE = (243, 201, 105), (127, 224, 196), (143, 180, 255)


def font(size, weight="Bold"):
    f = ImageFont.truetype(FONT, size)
    try:
        f.set_variation_by_name(weight)
    except Exception:
        pass
    return f


def main():
    rnd = random.Random(7)
    img = Image.new("RGB", (W, H), (5, 7, 15))
    # 上から差す青い光
    glow = Image.new("RGB", (W, H), (0, 0, 0))
    g = ImageDraw.Draw(glow)
    for i in range(60, 0, -1):
        c = int(30 * (1 - i / 60) ** 1.5)
        g.ellipse((W / 2 - i * 14, -i * 9, W / 2 + i * 14, i * 9), fill=(c // 2, c // 2 + 4, c + 18))
    img = Image.blend(img, glow.filter(ImageFilter.GaussianBlur(40)), 0.9)

    horizon = 430
    x0, x1 = 80, W - 80
    ax = lambda a: x0 + a / 101 * (x1 - x0)
    stars = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    s = ImageDraw.Draw(stars)
    # 上：転機（緑）と開花（金）、下：没（青）。分布は実際の星図の形に似せる
    for _ in range(900):
        a = min(100, max(0, rnd.gauss(34, 13)))
        y = horizon - 16 - rnd.random() * 118
        col = TEAL if rnd.random() < 0.22 else GOLD
        r = rnd.random() ** 3 * 2.6 + 0.6
        s.ellipse((ax(a) - r, y - r, ax(a) + r, y + r), fill=col + (int(60 + 150 * rnd.random()),))
    for _ in range(1100):
        a = min(100, max(18, rnd.gauss(70, 15)))
        y = horizon + 14 + rnd.random() * 150
        r = rnd.random() ** 3 * 2.4 + 0.6
        s.ellipse((ax(a) - r, y - r, ax(a) + r, y + r), fill=BLUE + (int(50 + 140 * rnd.random()),))
    bloom = stars.filter(ImageFilter.GaussianBlur(3))
    img.paste(bloom, (0, 0), bloom)
    img.paste(stars, (0, 0), stars)

    d = ImageDraw.Draw(img, "RGBA")
    # 30歳の光の帯と地平線
    bx = ax(30)
    for i in range(10, 0, -1):
        d.rectangle((bx - i * 2, 296, bx + 8 + i * 2, H - 24), fill=(255, 255, 255, 2))
    d.rectangle((bx, 296, bx + 8, H - 24), fill=(255, 255, 255, 14))
    d.line((x0, horizon, x1, horizon), fill=(255, 255, 255, 60), width=1)
    small = font(15, "Regular")
    for a in range(0, 101, 10):
        d.line((ax(a), horizon - 4, ax(a), horizon + 4), fill=(255, 255, 255, 110))
        d.text((ax(a), horizon + 18), str(a), font=small, fill=(255, 255, 255, 120), anchor="mm")

    # 文字：上部に余白を取り、星図の上に重ねる
    title = font(92, "Bold")
    d.text((W / 2, 142), "同い年の星図", font=title, fill=(250, 246, 236), anchor="mm")
    sub = font(30, "Medium")
    parts = [("あなたの年齢で、", (240, 236, 226)), ("散った星", BLUE), ("と、", (240, 236, 226)), ("芽吹いた星", GOLD), ("。", (240, 236, 226))]
    total = sum(d.textlength(t, font=sub) for t, _ in parts)
    x = W / 2 - total / 2
    for t, c in parts:
        d.text((x, 228), t, font=sub, fill=c, anchor="lm")
        x += d.textlength(t, font=sub)
    latin = font(17, "Regular")
    d.text((W / 2, 58), "S A M E - A G E   A T L A S", font=latin, fill=(160, 166, 190), anchor="mm")
    img.save(ROOT / "og.png", optimize=True)
    print("og.png", (ROOT / "og.png").stat().st_size // 1024, "KB")


if __name__ == "__main__":
    main()
