# 리치(lychee) 아이콘: reference.png(직접 그린 그림)을 따라 그린 traced.json으로 아이콘 SVG를 만듭니다.
# 순서: python3 trace-ref.py (그림 → traced.json) → python3 make-icon.py (SVG) → node make-png.js (PNG)
import json, os
OUT = os.path.dirname(os.path.abspath(__file__))
T = json.load(open(os.path.join(OUT, 'traced.json')))
W, H = T['size']
BG = '#fbf1ee'   # 아이콘 바탕
PATH = {l['name']: l['d'] for l in T['layers']}

def fruit():
    return ''.join(f'<path fill-rule="evenodd" fill="{T["colors"][l["name"]]}" d="{l["d"]}"/>' for l in T['layers'])

def placed(size, scale):
    """그림을 size×size 가운데에 scale 배로(잎이 가벼워 보여서 살짝 아래로)"""
    w, h = W * scale, H * scale
    return f'<g transform="translate({(size - w) / 2:.1f} {(size - h) / 2 + 3 * scale:.1f}) scale({scale})">{fruit()}</g>'

def write(name, body, vb='0 0 512 512'):
    with open(os.path.join(OUT, name), 'w') as f:
        f.write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb}">{body}</svg>\n')

write('icon.svg', f'<rect width="512" height="512" fill="{BG}"/>' + placed(512, 1.62))
# 안드로이드: 원·둥근 사각형 등으로 잘려도 안전하도록 가운데 80%에 맞춤
write('maskable.svg', f'<rect width="512" height="512" fill="{BG}"/>' + placed(512, 1.3))
# 화면 로고(작게 쓰임): 바탕 없이
write('mark.svg', fruit(), f'-2 -2 {W + 4} {H + 4}')
# 알림 배지: 흰 단색 실루엣(안드로이드는 모양만 씀). 과육 테두리(갈라진 금 포함)는 빈 틈으로
badge = (f'<defs><mask id="bm"><rect x="-10" y="-10" width="{W + 20}" height="{H + 20}" fill="#fff"/>'
         f'<path d="{PATH["flesh"]}" fill="none" stroke="#000" stroke-width="9" stroke-linejoin="round"/></mask></defs>'
         f'<g mask="url(#bm)" fill="#fff"><path d="{PATH["leafL"]}"/><path d="{PATH["skin"]}"/></g>')
write('badge.svg', badge, f'-6 -6 {W + 12} {H + 12}')
print('ok')
