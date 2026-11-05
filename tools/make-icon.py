import sys, math
# 아이콘 다시 그리기 (개발용, Pillow 필요): python3 tools/make-icon.py tools/icon.ico public/icon.png /tmp/icon48.png
from PIL import Image, ImageDraw, ImageFilter
S = 2048            # 크게 그린 뒤 줄여서 부드럽게
k = S / 1024        # 1024 기준 좌표를 쓰기 위한 배율
def P(*v): return [x * k for x in v]
OUT = (79, 61, 140, 255)       # 스티커 테두리 (진한 보라)
W = 16                         # 테두리 두께 (1024 기준)

# ---- 배경: 파스텔 그라데이션 둥근 사각형 ----
grad = Image.new('RGBA', (S, S))
stops = [(0.0, (255, 158, 205)), (0.5, (190, 160, 255)), (1.0, (140, 200, 255))]
gp = grad.load()
for y in range(S):
    for x in range(0, S):
        t = (x * 0.45 + y * 0.55) / S
        for (a, ca), (b, cb) in zip(stops, stops[1:]):
            if a <= t <= b:
                u = (t - a) / (b - a)
                gp[x, y] = tuple(int(ca[i] + (cb[i] - ca[i]) * u) for i in range(3)) + (255,)
                break
mask = Image.new('L', (S, S), 0)
ImageDraw.Draw(mask).rounded_rectangle(P(36, 36, 988, 988), radius=240 * k, fill=255)
img = Image.new('RGBA', (S, S), (0, 0, 0, 0))
img.paste(grad, (0, 0), mask)
# 위쪽 반짝임
gloss = Image.new('RGBA', (S, S), (0, 0, 0, 0))
ImageDraw.Draw(gloss).ellipse(P(-120, -520, 1144, 430), fill=(255, 255, 255, 60))
gloss_m = Image.composite(gloss, Image.new('RGBA', (S, S), (0, 0, 0, 0)), mask)
img = Image.alpha_composite(img, gloss_m)

def layer(): return Image.new('RGBA', (S, S), (0, 0, 0, 0))
def comp(l):
    global img; img = Image.alpha_composite(img, l)

# ---- 바닥 그림자 ----
sh = layer()
ImageDraw.Draw(sh).ellipse(P(320, 812, 704, 868), fill=(79, 61, 140, 70))
comp(sh.filter(ImageFilter.GaussianBlur(14 * k)))

# ---- 날개 (가리비 모양 깃털 3개, 테두리 포함) ----
def wing(cx, cy, flip):
    l = layer(); d = ImageDraw.Draw(l)
    feathers = [(0, 0, 82), (-58, 38, 66), (-104, 80, 50)]
    for grow, color in ((W, OUT), (0, (255, 255, 255, 255))):
        for dx, dy, r in feathers:
            dx = -dx if flip else dx
            d.ellipse(P(cx + dx - r - grow, cy + dy - r * 0.78 - grow, cx + dx + r + grow, cy + dy + r * 0.78 + grow), fill=color)
    # 깃털 결
    for dx, dy, r in feathers[1:]:
        dx = -dx if flip else dx
        d.arc(P(cx + dx - r * 0.7, cy + dy - r * 0.5, cx + dx + r * 0.7, cy + dy + r * 0.5), 200 if not flip else -20, 300 if not flip else 80, fill=(205, 190, 245, 255), width=int(8 * k))
    return l.rotate(-28 if not flip else 28, center=(cx * k, cy * k), resample=Image.BICUBIC)
comp(wing(300, 455, False))
comp(wing(724, 455, True))

# ---- 봉투 몸통 ----
env = layer(); d = ImageDraw.Draw(env)
box = (272, 392, 752, 782)
d.rounded_rectangle(P(box[0] - W, box[1] - W, box[2] + W, box[3] + W), radius=(78 + W) * k, fill=OUT)
d.rounded_rectangle(P(*box), radius=78 * k, fill=(255, 253, 250, 255))
# 아래 옆 접힌 선 (은은하게)
d.line(P(297, 762, 470, 618), fill=(232, 222, 250, 255), width=int(10 * k))
d.line(P(727, 762, 554, 618), fill=(232, 222, 250, 255), width=int(10 * k))
# 위 덮개
flap = [(284, 422), (740, 422), (512, 608)]
d.polygon([(x * k, y * k) for x, y in flap], fill=(244, 236, 255, 255), outline=OUT, width=int(W * k))
d.line(P(284, 416, 740, 416), fill=(255, 253, 250, 255), width=int(10 * k))
comp(env)
# 봉투 바깥 테두리를 덮개 위에 다시 (덮개 선이 삐져나오지 않게)
ol = layer()
ImageDraw.Draw(ol).rounded_rectangle(P(box[0] - W / 2, box[1] - W / 2, box[2] + W / 2, box[3] + W / 2), radius=(78 + W / 2) * k, outline=OUT, width=int(W * k))
comp(ol)

# ---- 하트 봉인 ----
def heart(cx, cy, s, fill, outline=None):
    l = layer(); d = ImageDraw.Draw(l)
    for grow, color in (((W * 0.8), outline), (0, fill)):
        if color is None: continue
        r = s * 0.52 + grow
        d.ellipse(P(cx - s * 0.5 - r, cy - s * 0.35 - r, cx - s * 0.5 + r, cy - s * 0.35 + r), fill=color)
        d.ellipse(P(cx + s * 0.5 - r, cy - s * 0.35 - r, cx + s * 0.5 + r, cy - s * 0.35 + r), fill=color)
        d.polygon([(x * k, y * k) for x, y in [(cx - s * 1.02 - grow * 0.9, cy - s * 0.1), (cx + s * 1.02 + grow * 0.9, cy - s * 0.1), (cx, cy + s * 1.05 + grow * 1.3)]], fill=color)
    return l
comp(heart(512, 600, 46, (255, 99, 146, 255), OUT))
hl = layer(); ImageDraw.Draw(hl).ellipse(P(470, 560, 492, 580), fill=(255, 255, 255, 200)); comp(hl)

# ---- 얼굴 ----
face = layer(); d = ImageDraw.Draw(face)
for ex in (418, 606):
    d.ellipse(P(ex - 30, 662 - 36, ex + 30, 662 + 36), fill=OUT)
    d.ellipse(P(ex - 14, 640 - 14, ex + 6, 640 + 6), fill=(255, 255, 255, 255))
    d.ellipse(P(ex + 6, 672, ex + 16, 682), fill=(255, 255, 255, 220))
d.arc(P(482, 668, 542, 718), 20, 160, fill=OUT, width=int(12 * k))   # 웃는 입
comp(face)
blush = layer(); d = ImageDraw.Draw(blush)
for bx in (352, 672):
    d.ellipse(P(bx - 46, 700 - 24, bx + 46, 700 + 24), fill=(255, 130, 170, 150))
comp(blush.filter(ImageFilter.GaussianBlur(3 * k)))

# ---- 반짝이 ----
def sparkle(cx, cy, r, color):
    l = layer(); d = ImageDraw.Draw(l)
    pts = []
    for i in range(8):
        a = math.pi / 4 * i - math.pi / 2
        rr = r if i % 2 == 0 else r * 0.28
        pts.append(((cx + rr * math.cos(a)) * k, (cy + rr * math.sin(a)) * k))
    d.polygon(pts, fill=color)
    return l
comp(sparkle(190, 230, 70, (255, 240, 150, 255)))
comp(sparkle(838, 255, 46, (255, 255, 255, 235)))
comp(sparkle(835, 820, 34, (255, 240, 150, 240)))
dots = layer(); d = ImageDraw.Draw(dots)
for x, y, r in ((285, 170, 12), (760, 150, 10), (165, 760, 11)):
    d.ellipse(P(x - r, y - r, x + r, y + r), fill=(255, 255, 255, 220))
comp(dots)

final = img.resize((512, 512), Image.LANCZOS)
final.resize((256, 256), Image.LANCZOS).save(sys.argv[2])
final.save(sys.argv[1], sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
final.resize((48, 48), Image.LANCZOS).save(sys.argv[3])
