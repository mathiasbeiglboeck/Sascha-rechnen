# App-Symbol der Lernwörter: Heftlinien (wie die Schreibfläche der App), handgeschriebenes „Abc“, ein Stern
import math, sys
from PIL import Image, ImageDraw

S = 2048  # doppelt so groß zeichnen, am Ende verkleinern (glatte Kanten)
k = S / 1024
img = Image.new("RGB", (S, S), (252, 250, 240))
d = ImageDraw.Draw(img)

# Heftlinien: Oberlinie, gestrichelte Mittellinie, Grundlinie (kräftiger), Unterlinie
g = 150
top = 340
blue = (115, 153, 217)
ys = [top, top + g, top + 2 * g, top + 3 * g]
for i, y in enumerate(ys):
    y *= k
    w = (7 if i == 2 else 4) * k
    col = blue if i == 2 else (170, 192, 232)
    if i == 1:
        x = 0
        while x < S:
            d.line([(x, y), (x + 34 * k, y)], fill=col, width=int(w))
            x += 64 * k
    else:
        d.line([(0, y), (S, y)], fill=col, width=int(w))

ink = (29, 42, 78)
W = 46 * k

def stroke(pts):
    # Wie ein runder Pinsel: dicht hintereinander Kreise stempeln (keine Lücken an den Knicken)
    pts = [(x * k, y * k) for x, y in pts]
    r = W / 2
    for (x0, y0), (x1, y1) in zip(pts, pts[1:] or pts):
        n = max(1, int(math.hypot(x1 - x0, y1 - y0) / 2))
        for i in range(n + 1):
            x, y = x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n
            d.ellipse([x - r, y - r, x + r, y + r], fill=ink)

def arc(cx, cy, rx, ry, a0, a1, n=80):
    return [(cx + rx * math.cos(math.radians(a0 + (a1 - a0) * t / n)),
             cy + ry * math.sin(math.radians(a0 + (a1 - a0) * t / n))) for t in range(n + 1)]

base, mid, top_ = ys[2], ys[1], ys[0]
# A: von der Grundlinie zur Oberlinie und zurück, Querstrich etwas unter der Mitte
ax = 205
stroke([(ax, base), (ax + 105, top_ + 6), (ax + 210, base)])
stroke([(ax + 48, base - 125), (ax + 162, base - 125)])
# b: Oberlinie bis Grundlinie, Bauch zwischen Mittel- und Grundlinie
bx = 495
stroke([(bx, top_), (bx, base)])
stroke(arc(bx + 70, (mid + base) / 2, 70, (base - mid) / 2, 180, 540))
# c: Bogen zwischen Mittel- und Grundlinie
cx = 760
stroke(arc(cx, (mid + base) / 2, 72, (base - mid) / 2, -40, -320, 90))

# Stern rechts oben (die Belohnung in der App)
def star(cx, cy, r1, r2, rot=-90):
    pts = []
    for i in range(10):
        r = r1 if i % 2 == 0 else r2
        a = math.radians(rot + i * 36)
        pts.append((cx * k + r * k * math.cos(a), cy * k + r * k * math.sin(a)))
    return pts
d.polygon(star(846, 205, 122, 52), fill=(245, 184, 32))
d.line(star(846, 205, 122, 52) + [star(846, 205, 122, 52)[0]], fill=(222, 150, 10), width=int(8 * k), joint="curve")

img = img.resize((1024, 1024), Image.LANCZOS)
img.save(sys.argv[1])
print("ok", img.size)
