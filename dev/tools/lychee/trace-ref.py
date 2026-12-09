# reference.png(직접 그린 리치 그림)을 색 층별로 따라 그려 SVG 경로로 바꿉니다 → traced.json
# 층(아래→위): 연한 잎, 진한 잎, 껍질, 과육(갈라진 금은 구멍), 빛 반사
import json, os, sys
import numpy as np, cv2
HERE = os.path.dirname(os.path.abspath(__file__))
UP = 8            # 8배로 키워서 윤곽을 땀(계단 없이 매끈하게)
STEP = int(os.environ.get('STEP', 12))   # 윤곽 위 점 간격(키운 그림 기준 픽셀)

PAL = {  # 그림에서 뽑은 색
    'skin': (222, 134, 139), 'flesh': (245, 228, 229), 'shine': (255, 252, 244),
    'leafL': (144, 162, 132), 'leafD': (97, 126, 64),
}
img = cv2.imread(os.path.join(HERE, 'reference.png'), cv2.IMREAD_UNCHANGED)
rgb = img[:, :, 2::-1].astype(np.float32)
alpha = img[:, :, 3].astype(np.float32) / 255
names = list(PAL)
# 경계 픽셀은 두 색이 섞여 있음: 픽셀마다 '어느 두 색이 몇 대 몇으로 섞였나'를 구해
# 층마다 덮인 비율(0~1)을 냄 → 1픽셀보다 촘촘한 윤곽(투명 바탕도 한 색으로 침)
pm = np.concatenate([rgb * alpha[:, :, None], alpha[:, :, None] * 255], -1)          # 미리 곱한 RGBA
cols = np.array([list(PAL[n]) + [255] for n in names] + [[0, 0, 0, 0]], np.float32)   # 마지막 = 바탕
K = len(cols)
best = np.full(pm.shape[:2], np.inf, np.float32)
W = np.zeros(pm.shape[:2] + (K,), np.float32)
for i in range(K):
    for j in range(K):
        if j < i:
            continue
        A, B = cols[i], cols[j]
        if i == j:
            t = np.ones(pm.shape[:2], np.float32)
        else:
            AB = A - B
            t = np.clip(((pm - B) * AB).sum(-1) / (AB * AB).sum(), 0, 1)
        err = ((pm - (t[:, :, None] * A + (1 - t[:, :, None]) * B)) ** 2).sum(-1)
        better = err < best - 1e-3
        best = np.where(better, err, best)
        for k in range(K):
            wk = (t if k == i else 0) + ((1 - t) if (k == j and i != j) else 0)
            W[:, :, k] = np.where(better, wk, W[:, :, k])
cov = {n: W[:, :, i] for i, n in enumerate(names)}
m = {n: cov[n] > .5 for n in names}

def soft(c):
    """덮인 비율(1배) → 8배로 부드럽게 키운 0/1 마스크"""
    f = cv2.resize(c.astype(np.float32), None, fx=UP, fy=UP, interpolation=cv2.INTER_CUBIC)
    f = cv2.GaussianBlur(f, (0, 0), UP * .3)
    return (f > .5).astype(np.uint8)

fruitC = cov['skin'] + cov['flesh'] + cov['shine']
fruit = fruitC > .5
leafC = cov['leafL'] + cov['leafD']
leaf = leafC > .5
# 잎은 열매 뒤에 있음: 열매에 가려진 쪽으로 조금 늘려 둬야 경계에 틈이 안 생김
k = np.ones((5, 5), np.uint8)
grow = lambda c: np.maximum(c, cv2.dilate(c, k) * (fruitC > .02))
layers = [
    ('leafL', grow(leafC)), ('leafD', grow(cov['leafD'])), ('skin', fruitC),
    ('flesh', cov['flesh'] + cov['shine']), ('shine', cov['shine']),
]

def path_of(mask, min_area):
    cs, _ = cv2.findContours(mask, cv2.RETR_LIST, cv2.CHAIN_APPROX_NONE)
    out = []
    for c in cs:
        if abs(cv2.contourArea(c)) < min_area:
            continue
        p = c[:, 0, :].astype(np.float64)
        n = max(8, int(len(p) / STEP))
        idx = np.linspace(0, len(p), n, endpoint=False).astype(int)
        q = p[idx] / UP
        # Catmull-Rom → 베지어
        F = '%.0f' if os.environ.get('INT') else '%.1f'
        d = ('M' + F + ' ' + F) % tuple(q[0])
        L = len(q)
        for i in range(L):
            p0, p1, p2, p3 = q[i - 1], q[i], q[(i + 1) % L], q[(i + 2) % L]
            c1 = p1 + (p2 - p0) / 6
            c2 = p2 - (p3 - p1) / 6
            d += ('C' + ' '.join([F] * 6)) % (c1[0], c1[1], c2[0], c2[1], p2[0], p2[1])
        out.append(d + 'Z')
    return ''.join(out)

res = {'size': [img.shape[1], img.shape[0]], 'colors': {n: '#%02x%02x%02x' % PAL[n] for n in names}, 'layers': []}
for name, mk in layers:
    res['layers'].append({'name': name, 'd': path_of(soft(mk), (UP * 2.5) ** 2)})
json.dump(res, open(os.environ.get('OUTJSON') or os.path.join(HERE, 'traced.json'), 'w'), ensure_ascii=False)
print('traced', [(l['name'], l['d'].count('M')) for l in res['layers']])
