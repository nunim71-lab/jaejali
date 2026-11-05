import sys, math
# 아이콘 다시 그리기 (개발용, Pillow 필요): python3 tools/make-icon.py tools/icon.ico public/icon.png /tmp/icon48.png
# 편지를 물고 있는 동글동글 아기 까마귀. 흰 스티커 테두리를 둘러 어떤 바탕화면에서도 잘 보이게 함.
from PIL import Image, ImageDraw, ImageFilter, ImageChops

S = 2048            # 크게 그린 뒤 줄여서 부드럽게
k = S / 1024        # 1024 기준 좌표를 쓰기 위한 배율
def P(*v): return [x * k for x in v]
def layer(): return Image.new('RGBA', (S, S), (0, 0, 0, 0))

BODY = (47, 43, 78, 255)        # 까마귀 몸 (보랏빛 도는 검정)
WING = (36, 32, 62, 255)
SHEEN = (120, 110, 200, 90)     # 깃털 윤기
BEAK = (255, 184, 72, 255)
BEAK_DARK = (232, 140, 40, 255)
FEET = (255, 170, 70, 255)
PUPIL = (27, 24, 48, 255)
LINE = (79, 61, 140, 255)       # 편지 테두리 등 (진한 보라)

img = layer()
def comp(l):
    global img
    img = Image.alpha_composite(img, l)

def rotated_ellipse(cx, cy, rx, ry, angle, fill):
    l = layer()
    ImageDraw.Draw(l).ellipse(P(cx - rx, cy - ry, cx + rx, cy + ry), fill=fill)
    return l.rotate(angle, center=(cx * k, cy * k), resample=Image.BICUBIC)

# ---- 발 ----
feet = layer(); d = ImageDraw.Draw(feet)
for fx in (440, 584):
    for dx in (-26, 0, 26):
        d.ellipse(P(fx + dx - 16, 815, fx + dx + 16, 872), fill=FEET)
comp(feet)

# ---- 날개 (왼쪽은 몸에 붙이고, 오른쪽은 손 흔들 듯 들어 올림) ----
comp(rotated_ellipse(226, 620, 80, 138, -32, WING))
comp(rotated_ellipse(812, 560, 74, 132, 62, WING))

# ---- 머리 깃털 세 가닥 ----
for cx, cy, ang in ((462, 268, 22), (518, 248, 0), (572, 270, -24)):
    comp(rotated_ellipse(cx, cy, 26, 70, ang, BODY))

# ---- 몸 (머리와 몸이 한 덩어리인 동글이) ----
body = layer()
ImageDraw.Draw(body).ellipse(P(212, 270, 812, 850), fill=BODY)
comp(body)
# 윤기
sheen = layer()
ImageDraw.Draw(sheen).ellipse(P(282, 320, 560, 520), fill=SHEEN)
comp(sheen.filter(ImageFilter.GaussianBlur(28 * k)))
# ---- 눈 ----
eyes = layer(); d = ImageDraw.Draw(eyes)
for ex in (408, 616):
    d.ellipse(P(ex - 72, 470 - 80, ex + 72, 470 + 80), fill=(255, 255, 255, 255))
    px = ex + (10 if ex < 512 else -10)          # 가운데를 살짝 바라보게
    d.ellipse(P(px - 50, 486 - 56, px + 50, 486 + 56), fill=PUPIL)
    d.ellipse(P(px - 34, 446 - 24, px + 2, 446 + 12), fill=(255, 255, 255, 255))   # 큰 반짝이
    d.ellipse(P(px + 12, 506, px + 30, 524), fill=(255, 255, 255, 230))            # 작은 반짝이
comp(eyes)

# ---- 볼터치 ----
blush = layer(); d = ImageDraw.Draw(blush)
for bx in (318, 706):
    d.ellipse(P(bx - 52, 592 - 28, bx + 52, 592 + 28), fill=(255, 120, 165, 190))
comp(blush.filter(ImageFilter.GaussianBlur(5 * k)))

# ---- 물고 있는 편지 ----
letter = layer(); d = ImageDraw.Draw(letter)
lx0, ly0, lx1, ly1 = 444, 610, 616, 728
d.rounded_rectangle(P(lx0 - 9, ly0 - 9, lx1 + 9, ly1 + 9), radius=26 * k, fill=LINE)
d.rounded_rectangle(P(lx0, ly0, lx1, ly1), radius=18 * k, fill=(255, 253, 250, 255))
d.line(P(lx0 + 8, ly0 + 10, (lx0 + lx1) / 2, ly0 + 62, lx1 - 8, ly0 + 10), fill=LINE, width=int(9 * k), joint='curve')
# 하트 봉인
hx, hy, hs = (lx0 + lx1) / 2, ly0 + 66, 20
d.ellipse(P(hx - hs - 9, hy - 16 - 9, hx - hs + 18, hy - 16 + 18), fill=(255, 99, 146, 255))
d.ellipse(P(hx - 18 + hs - 9, hy - 16 - 9, hx + hs + 9, hy - 16 + 18), fill=(255, 99, 146, 255))
d.polygon([(x * k, y * k) for x, y in [(hx - hs - 9, hy - 6), (hx + hs + 9, hy - 6), (hx, hy + 26)]], fill=(255, 99, 146, 255))
comp(letter.rotate(8, center=(530 * k, 670 * k), resample=Image.BICUBIC))

# ---- 부리 (편지 위를 꼭 물고 있음) ----
beak = layer(); d = ImageDraw.Draw(beak)
d.polygon([(x * k, y * k) for x, y in [(456, 566), (568, 566), (512, 650)]], fill=BEAK_DARK)
d.ellipse(P(452, 540, 572, 610), fill=BEAK)
d.ellipse(P(478, 552, 512, 572), fill=(255, 230, 170, 220))   # 부리 반짝
comp(beak)

# ---- 흰 스티커 테두리 + 은은한 보라 그림자 ----
alpha = img.split()[3]
def grow(mask, r):
    return mask.filter(ImageFilter.GaussianBlur(r * k)).point(lambda v: 255 if v > 10 else 0).filter(ImageFilter.GaussianBlur(1.5 * k))
white = grow(alpha, 18)
shadow_mask = grow(alpha, 24)
base = layer()
shadow = Image.new('RGBA', (S, S), (79, 61, 140, 0)); shadow.putalpha(shadow_mask.point(lambda v: v * 60 // 255))
base = Image.alpha_composite(base, ImageChops.offset(shadow, 0, int(10 * k)).filter(ImageFilter.GaussianBlur(6 * k)))
sticker = Image.new('RGBA', (S, S), (255, 255, 255, 0)); sticker.putalpha(white)
base = Image.alpha_composite(base, sticker)
img = Image.alpha_composite(base, img)

# ---- 반짝이 별 (테두리 있는 노란 별) ----
def star(cx, cy, r, color):
    l = layer(); pts = []
    for i in range(8):
        a = math.pi / 4 * i - math.pi / 2
        rr = r if i % 2 == 0 else r * 0.3
        pts.append(((cx + rr * math.cos(a)) * k, (cy + rr * math.sin(a)) * k))
    ImageDraw.Draw(l).polygon(pts, fill=color)
    return l
comp(star(760, 300, 86, (255, 255, 255, 255)))
comp(star(760, 300, 76, LINE))
comp(star(760, 300, 62, (255, 222, 89, 255)))

# 캐릭터에 딱 맞게 자르고 정사각형 가운데에 놓기
char = img.crop(img.getbbox())
side = int(max(char.size) * 1.03)
img = Image.new('RGBA', (side, side), (0, 0, 0, 0))
img.paste(char, ((side - char.size[0]) // 2, (side - char.size[1]) // 2), char)

final = img.resize((512, 512), Image.LANCZOS)
final.resize((256, 256), Image.LANCZOS).save(sys.argv[2])
final.save(sys.argv[1], sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
final.resize((48, 48), Image.LANCZOS).save(sys.argv[3])
