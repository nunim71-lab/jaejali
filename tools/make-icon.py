import sys, math
# 재잘이 아이콘 다시 그리기 (개발용, Pillow 필요): python3 tools/make-icon.py tools/icon.ico public/icon.png tools/naver-logo.png
# 안경 쓰고 윙크하며 깃펜으로 종이에 끼적이는 까마귀. 흰 스티커 테두리로 어떤 바탕화면에서도 잘 보이게 함.
from PIL import Image, ImageDraw, ImageFilter, ImageChops

S = 2048
k = S / 1024
def P(*v): return [x * k for x in v]
def layer(): return Image.new('RGBA', (S, S), (0, 0, 0, 0))

BODY = (44, 40, 74, 255)
WING = (33, 30, 58, 255)
SHEEN = (125, 115, 210, 85)
BEAK = (92, 88, 128, 255)
BEAK_HI = (150, 146, 190, 255)
LINE = (79, 61, 140, 255)
GOLD = (255, 205, 80, 255)
PAPER = (255, 251, 240, 255)
PUPIL = (24, 22, 44, 255)

img = layer()
def comp(l):
    global img
    img = Image.alpha_composite(img, l)

def rot(l, ang, cx, cy):
    return l.rotate(ang, center=(cx * k, cy * k), resample=Image.BICUBIC)

def ellipse(cx, cy, rx, ry, ang, fill):
    l = layer(); ImageDraw.Draw(l).ellipse(P(cx - rx, cy - ry, cx + rx, cy + ry), fill=fill)
    return rot(l, ang, cx, cy)

def poly(pts, fill):
    l = layer(); ImageDraw.Draw(l).polygon([(x * k, y * k) for x, y in pts], fill=fill)
    return l

# ---- 꼬리 (왼쪽 아래로 뻗은 깃털 3장) ----
for ang, length in ((-10, 220), (4, 250), (18, 205)):
    t = layer(); d = ImageDraw.Draw(t)
    d.polygon([(x * k, y * k) for x, y in [(380, 735 - 40), (330 - length, 735 - 14), (300 - length, 735), (330 - length, 735 + 14), (380, 735 + 40)]], fill=WING)
    comp(rot(t, ang - 28, 380, 735))

# ---- 다리 ----
legs = layer(); d = ImageDraw.Draw(legs)
for lx in (480, 560):
    d.rounded_rectangle(P(lx - 11, 790, lx + 11, 880), radius=10 * k, fill=BEAK)
    for dx in (-26, 0, 26):
        d.rounded_rectangle(P(lx + dx - 9 - 6, 862, lx + dx + 9 + 6, 884), radius=10 * k, fill=BEAK)
comp(legs)

# ---- 몸 (옆모습: 가슴이 오른쪽, 살짝 기울어진 날렵한 타원) ----
comp(ellipse(530, 640, 215, 185, -18, BODY))

# ---- 머리 (정면을 향해 휙 돌린 얼굴) ----
for cx, cy, ang in ((520, 160, 24), (570, 145, 0), (618, 165, -24)):   # 머리 깃털
    comp(ellipse(cx, cy, 24, 62, ang, BODY))
comp(ellipse(570, 345, 190, 178, 0, BODY))
sheen = layer(); ImageDraw.Draw(sheen).ellipse(P(430, 210, 620, 330), fill=SHEEN)
comp(sheen.filter(ImageFilter.GaussianBlur(24 * k)))

# 눈
eyes = layer(); d = ImageDraw.Draw(eyes)
# 왼쪽 눈은 반짝반짝 뜬 눈
ex = 492
d.ellipse(P(ex - 52, 330 - 56, ex + 52, 330 + 56), fill=(255, 255, 255, 255))
px = ex + 6
d.ellipse(P(px - 34, 342 - 38, px + 34, 342 + 38), fill=PUPIL)
d.ellipse(P(px - 24, 312 - 16, px, 312 + 8), fill=(255, 255, 255, 255))
d.ellipse(P(px + 8, 352, px + 20, 364), fill=(255, 255, 255, 220))
# 오른쪽 눈은 찡긋 윙크 (^ 모양으로 감은 눈)
ex = 648
d.arc(P(ex - 40, 312, ex + 40, 392), 195, 345, fill=(255, 255, 255, 255), width=int(26 * k))
d.arc(P(ex - 40, 312, ex + 40, 392), 195, 345, fill=PUPIL, width=int(14 * k))
comp(eyes)
# 윙크 옆 작은 반짝이
wink = layer(); pts = []
for i in range(8):
    a = math.pi / 4 * i - math.pi / 2
    rr = 34 if i % 2 == 0 else 10
    pts.append(((770 + rr * math.cos(a)) * k, (215 + rr * math.sin(a)) * k))
ImageDraw.Draw(wink).polygon(pts, fill=GOLD)
comp(wink)
# 볼터치
blush = layer(); d = ImageDraw.Draw(blush)
for bx in (432, 708):
    d.ellipse(P(bx - 40, 432 - 22, bx + 40, 432 + 22), fill=(255, 120, 165, 190))
comp(blush.filter(ImageFilter.GaussianBlur(4 * k)))
# 동그란 안경
glasses = layer(); d = ImageDraw.Draw(glasses)
for ex in (492, 648):
    d.ellipse(P(ex - 74, 330 - 74, ex + 74, 330 + 74), outline=GOLD, width=int(13 * k))
d.arc(P(546, 300, 594, 344), 200, 340, fill=GOLD, width=int(12 * k))   # 코받침 다리
d.line(P(418, 318, 386, 300), fill=GOLD, width=int(12 * k))
d.line(P(722, 318, 754, 300), fill=GOLD, width=int(12 * k))
comp(glasses)
# 길고 뾰족한 부리 (정면에서 아래로 뻗음)
comp(poly([(540, 386), (600, 386), (574, 520)], BEAK))
comp(ellipse(570, 392, 34, 20, 0, BEAK))
comp(poly([(552, 392), (568, 392), (566, 470)], BEAK_HI))

# ---- 종이 (앞쪽 날개로 들고 있음, 지그재그 끼적임) ----
paper = layer(); d = ImageDraw.Draw(paper)
px0, py0, px1, py1 = 600, 560, 840, 830
d.rounded_rectangle(P(px0 - 10, py0 - 10, px1 + 10, py1 + 10), radius=24 * k, fill=LINE)
d.rounded_rectangle(P(px0, py0, px1, py1), radius=16 * k, fill=PAPER)
for row, y in enumerate((615, 670, 725, 780)):
    x_end = px1 - 34 - (60 if row == 3 else 0)
    pts, x, up = [], px0 + 30, True
    while x <= x_end:
        pts.append((x * k, (y + (-9 if up else 9)) * k)); x += 22; up = not up
    d.line(pts, fill=(140, 120, 210, 255), width=int(7 * k), joint='curve')
comp(rot(paper, -10, 720, 695))
comp(ellipse(612, 712, 66, 100, 25, WING))   # 종이 쥔 날개

# ---- 깃펜 (다른 날개로 쥐고 종이에 끼적이는 중) ----
quill = layer(); d = ImageDraw.Draw(quill)
qx, nib = 760, 720            # 펜촉이 종이 위에 닿는 곳
d.ellipse(P(qx - 52, nib - 400, qx + 52, nib - 130), fill=LINE)
d.ellipse(P(qx - 41, nib - 389, qx + 41, nib - 141), fill=(250, 248, 255, 255))
for y in range(nib - 360, nib - 160, 30):   # 깃털 결
    d.line(P(qx, y, qx - 28, y - 22), fill=(200, 188, 240, 255), width=int(6 * k))
    d.line(P(qx, y, qx + 28, y - 22), fill=(200, 188, 240, 255), width=int(6 * k))
d.line(P(qx, nib - 410, qx, nib - 30), fill=LINE, width=int(10 * k))           # 깃대
d.polygon([(x * k, y * k) for x, y in [(qx - 13, nib - 40), (qx + 13, nib - 40), (qx, nib)]], fill=LINE)  # 펜촉
comp(rot(quill, -28, qx, nib))
comp(ellipse(835, 600, 58, 92, -28, WING))   # 깃펜 쥔 날개

# ---- 흰 스티커 테두리 + 은은한 그림자 ----
alpha = img.split()[3]
def grow(mask, r):
    return mask.filter(ImageFilter.GaussianBlur(r * k)).point(lambda v: 255 if v > 10 else 0).filter(ImageFilter.GaussianBlur(1.5 * k))
white = grow(alpha, 18)
shadow = Image.new('RGBA', (S, S), (79, 61, 140, 0)); shadow.putalpha(grow(alpha, 24).point(lambda v: v * 60 // 255))
base = Image.alpha_composite(layer(), ImageChops.offset(shadow, 0, int(10 * k)).filter(ImageFilter.GaussianBlur(6 * k)))
sticker = Image.new('RGBA', (S, S), (255, 255, 255, 0)); sticker.putalpha(white)
img = Image.alpha_composite(Image.alpha_composite(base, sticker), img)

char = img.crop(img.getbbox())
side = int(max(char.size) * 1.03)
img = Image.new('RGBA', (side, side), (0, 0, 0, 0))
img.paste(char, ((side - char.size[0]) // 2, (side - char.size[1]) // 2), char)
final = img.resize((512, 512), Image.LANCZOS)
final.save(sys.argv[1], sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
final.resize((256, 256), Image.LANCZOS).save(sys.argv[2])
# 네이버 개발자센터용 로고 (140×140, 흰 바탕)
logo = Image.new('RGBA', (140, 140), (255, 255, 255, 255))
small = final.resize((124, 124), Image.LANCZOS)
logo.paste(small, (8, 8), small)
logo.convert('RGB').save(sys.argv[3], optimize=True)
