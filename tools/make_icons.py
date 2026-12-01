# 앱 아이콘 생성 스크립트 (Python + Pillow). 아이콘을 바꾸고 싶을 때만 사용.
from PIL import Image, ImageDraw, ImageFilter
import math, os
S = 1024
out = os.path.join(os.path.dirname(__file__), '..', 'public', 'icons')
os.makedirs(out, exist_ok=True)

def art(pad_ratio):
    img = Image.new('RGBA', (S, S), (10, 9, 7, 255))
    d = ImageDraw.Draw(img)
    # 은은한 금빛 후광
    glow = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    gd = ImageDraw.Draw(glow)
    for i in range(30, 0, -1):
        r = S * 0.012 * i
        a = int(7 * (31 - i) / 3)
        gd.ellipse([S/2 - r, S*0.55 - r, S/2 + r, S*0.55 + r], fill=(201, 164, 92, min(255, a)))
    img = Image.alpha_composite(img, glow.filter(ImageFilter.GaussianBlur(30)))
    d = ImageDraw.Draw(img)
    pad = S * pad_ratio
    inner = S - 2 * pad
    cx, cy = S / 2, pad + inner * 0.53
    # 바깥 고리
    R = inner * 0.40
    d.ellipse([cx - R, cy - R, cx + R, cy + R], outline=(201, 164, 92, 255), width=int(S * 0.014))
    R2 = inner * 0.355
    d.ellipse([cx - R2, cy - R2, cx + R2, cy + R2], outline=(201, 164, 92, 110), width=int(S * 0.005))
    # 불꽃
    h = inner * 0.50; w = inner * 0.20
    top = cy - h * 0.62
    pts = []
    for t in range(0, 101):
        a = t / 100 * math.pi * 2
        x = math.sin(a) * w * (0.35 + 0.65 * (1 - abs(math.cos(a / 2)) ** 0.5))
        y = -math.cos(a)
        yy = cy + (y * h * 0.5) + h * 0.12
        pts.append((cx + x * (1 if y > -0.2 else (1 + y) * 1.2), yy))
    flame = [(cx, top)]
    for t in range(1, 50):
        a = t / 50 * math.pi
        flame.append((cx + math.sin(a) ** 1.4 * w * (t / 50) ** 0.6, top + (1 - math.cos(a)) / 2 * h))
    for t in range(49, 0, -1):
        a = t / 50 * math.pi
        flame.append((cx - math.sin(a) ** 1.4 * w * (t / 50) ** 0.6, top + (1 - math.cos(a)) / 2 * h))
    d.polygon(flame, fill=(232, 205, 140, 255))
    # 안쪽 차가운 불꽃
    inner_f = [(cx + (x - cx) * 0.45, cy + h * 0.12 + (y - cy - h * 0.12) * 0.5) for x, y in flame]
    d.polygon(inner_f, fill=(150, 185, 215, 255))
    return img

def rounded(img, radius):
    mask = Image.new('L', img.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, img.size[0] - 1, img.size[1] - 1], radius=radius, fill=255)
    img.putalpha(mask)
    return img

icon = rounded(art(0.04), int(S * 0.22))
for n in (192, 512):
    icon.resize((n, n), Image.LANCZOS).save(os.path.join(out, f'icon-{n}.png'))
art(0.14).resize((512, 512), Image.LANCZOS).save(os.path.join(out, 'maskable-512.png'))
art(0.08).convert('RGB').resize((180, 180), Image.LANCZOS).save(os.path.join(out, 'apple-touch-icon.png'))
print('icons written')
