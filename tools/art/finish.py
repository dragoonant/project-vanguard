"""Turns the picked Flux candidates into game textures under public/textures.

python tools/art/finish.py
  tiling maps: <id>.jpg (colour, made seamless by a feathered half-offset blend) and <id>_n.jpg (normal map from
  luminance); chitin_e.jpg (the cyan seams, for emissive); facade_e.jpg (a share of the dark window cells lit warm);
  skies: <sky>.jpg, a 360-degree strip = the pick beside a mirrored copy of its planet-free edit, seams cross-faded,
  the horizon on the bottom row.
"""
import os, json
import numpy as np
from PIL import Image, ImageFilter
from scipy import ndimage

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
RAW = os.path.join(ROOT, 'tools/out/art/raw')
OUT = os.path.join(ROOT, 'public/textures')
PICKS = {'ground-concrete': 2, 'ground-plate': 2, 'ground-creep': 2, 'wall-container': 0, 'wall-concrete': 3,
         'metal-panel': 3, 'chitin': 2, 'facade': 2}
SKIES = {'sky-yard': 1, 'sky-foundry': 2, 'sky-hive': 3}
NORMAL = {'ground-concrete': 2.0, 'ground-plate': 3.0, 'ground-creep': 3.5, 'wall-container': 4.0, 'wall-concrete': 2.0,
          'metal-panel': 3.0, 'chitin': 4.0, 'facade': 2.0}
SIZE = 1024
os.makedirs(OUT, exist_ok=True)


def seamless(a):
    h, w = a.shape[:2]
    off = np.roll(np.roll(a, h // 2, 0), w // 2, 1)
    y = np.minimum(np.arange(h), h - 1 - np.arange(h)) / (h / 2)
    x = np.minimum(np.arange(w), w - 1 - np.arange(w)) / (w / 2)
    m = np.minimum.outer(y, x)  # 0 at the borders, 1 at the centre
    m = np.clip((m - 0.08) / 0.32, 0, 1)
    m = m * m * (3 - 2 * m)
    return a * m[..., None] + off * (1 - m[..., None])


def normal_map(a, strength):
    lum = (a[..., 0] * 0.3 + a[..., 1] * 0.59 + a[..., 2] * 0.11) / 255.0
    lum = ndimage.gaussian_filter(lum, 1.2, mode='wrap')
    dx = (np.roll(lum, -1, 1) - np.roll(lum, 1, 1)) * strength
    dy = (np.roll(lum, -1, 0) - np.roll(lum, 1, 0)) * strength
    n = np.dstack([-dx, dy, np.ones_like(lum)])
    n /= np.linalg.norm(n, axis=2, keepdims=True)
    return ((n * 0.5 + 0.5) * 255).astype(np.uint8)


def save(a, name, q=86):
    Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).save(os.path.join(OUT, name), quality=q)


report = {}
for tid, k in PICKS.items():
    im = Image.open(os.path.join(RAW, f'{tid}-{k}.png')).convert('RGB').resize((SIZE, SIZE), Image.LANCZOS)
    a = np.asarray(im).astype(np.float32)
    if tid == 'facade':
        col = a  # a building face: tiles at its own grid, no blend
    else:
        col = seamless(a)
    if tid == 'wall-container':  # grey it so each container's vertex colour paints it; keep the streaks and ribs
        lum = col @ np.array([0.3, 0.59, 0.11], np.float32)
        col = np.repeat((lum / max(lum.mean(), 1) * 185)[..., None], 3, 2)
    if tid == 'chitin':
        r, g, b = col[..., 0], col[..., 1], col[..., 2]
        cyan = np.clip(((g + b) / 2 - r - 18) / 40, 0, 1)
        save(np.repeat((ndimage.gaussian_filter(cyan, 0.8) * 255)[..., None], 3, 2), 'chitin_e.jpg')
    if tid == 'ground-creep':
        r, g, b = col[..., 0], col[..., 1], col[..., 2]
        cyan = np.clip(((g + b) / 2 - r - 18) / 40, 0, 1)
        save(np.repeat((ndimage.gaussian_filter(cyan, 0.8) * 255)[..., None], 3, 2), 'ground-creep_e.jpg')
    if tid == 'facade':
        lum = col @ np.array([0.3, 0.59, 0.11], np.float32)
        dark = ndimage.binary_opening(lum < 38, iterations=2)
        lab, n = ndimage.label(dark)
        rng = np.random.default_rng(7)
        lit = np.zeros(n + 1, np.float32)
        lit[1:] = (rng.random(n) < 0.16) * (0.55 + 0.45 * rng.random(n))
        glow = lit[lab]
        warm = np.dstack([glow * 255, glow * (175 + 40 * rng.random()), glow * 105])
        save(ndimage.gaussian_filter(warm, (1, 1, 0)), 'facade_e.jpg')
        report['facade windows'] = int(n)
    save(col, f'{tid}.jpg')
    save(normal_map(col, NORMAL[tid]), f'{tid}_n.jpg', 90)
    report[tid] = f'{tid}-{k}'

for sid, k in SKIES.items():
    a = np.asarray(Image.open(os.path.join(RAW, f'{sid}-{k}.png')).convert('RGB')).astype(np.float32)
    c = np.asarray(Image.open(os.path.join(RAW, f'{sid}-{k}-clear.png')).convert('RGB').resize((a.shape[1], a.shape[0]), Image.LANCZOS)).astype(np.float32)
    # the horizon: the lowest row still brighter than the dark ground strip
    rows = a.mean(axis=(1, 2))
    cut = len(rows)
    while cut > len(rows) * 0.8 and rows[cut - 1] < rows[: int(len(rows) * 0.9)].mean() * 0.35:
        cut -= 1
    a, c = a[:cut], c[:cut]
    m = c[:, ::-1]
    strip = np.concatenate([a, m], 1)
    w = a.shape[1]
    F = 48
    for j in range(F):  # cross-fade the two joins (the middle and the wrap)
        t = (j + 1) / (F + 1)
        strip[:, w - F + j] = a[:, w - F + j] * (1 - t) + m[:, j] * t
        strip[:, -F + j] = m[:, -F + j] * (1 - t) + a[:, j] * t
    im = Image.fromarray(strip.astype(np.uint8)).resize((4096, int(4096 * strip.shape[0] / strip.shape[1])), Image.LANCZOS)
    im.save(os.path.join(OUT, f'{sid}.jpg'), quality=84)
    report[sid] = f'{sid}-{k} + mirrored clear, cut at row {cut}'

print(json.dumps(report, indent=1))
