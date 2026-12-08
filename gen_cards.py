"""78장 카드 SVG 생성기. 실행: python gen_cards.py -> static/cards/{id}.svg"""
import math
from pathlib import Path

from cards import DECK, SUITS, RANKS

OUT = Path(__file__).parent / "static" / "cards"
GOLD, INK, CREAM = "#c9a54b", "#14101f", "#f3e9d2"
FONT = "Malgun Gothic, Apple SD Gothic Neo, sans-serif"
SUIT_COLOR = {"완드": "#e8a06a", "컵": "#8fb8e0", "소드": "#b9c3d1", "펜타클": "#9ccaa5"}
ROMAN = ["0", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII",
         "XIII", "XIV", "XV", "XVI", "XVII", "XVIII", "XIX", "XX", "XXI"]


# ---------- 기본 도형 ----------
def star(cx, cy, r, n=5, inner=0.45, fill=GOLD, rot=-90):
    pts = []
    for i in range(n * 2):
        rad = r if i % 2 == 0 else r * inner
        a = math.radians(rot + i * 180 / n)
        pts.append(f"{cx + rad * math.cos(a):.1f},{cy + rad * math.sin(a):.1f}")
    return f'<polygon points="{" ".join(pts)}" fill="{fill}"/>'


def face(cx, cy, s=1.0):
    """사람 얼굴 (반지름 약 26*s)."""
    return f'''<g transform="translate({cx},{cy}) scale({s})">
<circle r="26" fill="#f0cfa8" stroke="#14101f" stroke-width="1.2"/>
<path d="M-27 -2 Q-28 -30 0 -30 Q28 -30 27 -2 Q22 -18 0 -20 Q-22 -18 -27 -2Z" fill="#3a2a1a"/>
<circle cx="-9" cy="2" r="2.6" fill="#14101f"/><circle cx="9" cy="2" r="2.6" fill="#14101f"/>
<path d="M-8 15 Q0 21 8 15" stroke="#8a3a3a" stroke-width="2" fill="none"/></g>'''


def figure(cx, cy, s=1.0, robe="#6b3b8a", crown=False, halo=False):
    """앉아 있는/서 있는 인물 (높이 약 66*s, 바닥 기준 cy)."""
    extra = ""
    if crown:
        extra += '<path d="M-10 -62 L-12 -76 L-5 -69 L0 -80 L5 -69 L12 -76 L10 -62Z" fill="#c9a54b" stroke="#14101f" stroke-width="0.8"/>'
    if halo:
        extra += '<ellipse cx="0" cy="-60" rx="17" ry="17" fill="none" stroke="#f2c94c" stroke-width="2.5"/>'
    return f'''<g transform="translate({cx},{cy}) scale({s})">
<path d="M-24 0 C-26 -28 -12 -44 0 -44 C12 -44 26 -28 24 0Z" fill="{robe}" stroke="#14101f" stroke-width="1"/>
<circle cy="-54" r="11" fill="#f0cfa8" stroke="#14101f" stroke-width="0.8"/>
<path d="M-11 -56 Q0 -74 11 -56 Q8 -63 0 -63 Q-8 -63 -11 -56Z" fill="#3a2a1a"/>{extra}</g>'''


def hound(cx, cy, s=1.0):
    """달 카드의 개: 늘어진 귀와 긴 주둥이."""
    return f'''<g transform="translate({cx},{cy}) scale({s})">
<ellipse cx="-19" cy="2" rx="7" ry="14" fill="#6a6f78" stroke="#14101f" stroke-width="1"/>
<ellipse cx="19" cy="2" rx="7" ry="14" fill="#6a6f78" stroke="#14101f" stroke-width="1"/>
<ellipse cx="0" cy="0" rx="16" ry="17" fill="#8a8f99" stroke="#14101f" stroke-width="1"/>
<ellipse cx="0" cy="9" rx="9" ry="10" fill="#b4b8c0" stroke="#14101f" stroke-width="1"/>
<circle cx="-6" cy="-4" r="2.4" fill="#14101f"/><circle cx="6" cy="-4" r="2.4" fill="#14101f"/>
<ellipse cx="0" cy="5" rx="4" ry="3" fill="#14101f"/></g>'''

def text(x, y, s, size=14, fill=INK, weight="bold", anchor="middle"):
    return (f'<text x="{x}" y="{y}" font-family="{FONT}" font-size="{size}" '
            f'font-weight="{weight}" fill="{fill}" text-anchor="{anchor}">{s}</text>')


def moon(cx, cy, r, fill=GOLD):
    return (f'<circle cx="{cx}" cy="{cy}" r="{r}" fill="{fill}"/>'
            f'<circle cx="{cx + r * 0.4}" cy="{cy - r * 0.1}" r="{r * 0.85}" fill="#2a2145"/>')


def sun(cx, cy, r):
    rays = "".join(
        f'<line x1="{cx + (r + 3) * math.cos(a):.1f}" y1="{cy + (r + 3) * math.sin(a):.1f}" '
        f'x2="{cx + (r + 14) * math.cos(a):.1f}" y2="{cy + (r + 14) * math.sin(a):.1f}" '
        f'stroke="#f2a900" stroke-width="3"/>'
        for a in [i * math.pi / 6 for i in range(12)])
    return f'{rays}<circle cx="{cx}" cy="{cy}" r="{r}" fill="#f2c94c"/>'


def cup(x, y, s=1, fill="#d9b44a"):
    return (f'<g transform="translate({x},{y}) scale({s})"><path d="M-16 -18 H16 Q16 8 0 8 Q-16 8 -16 -18Z" fill="{fill}" stroke="{INK}" stroke-width="1.5"/>'
            f'<rect x="-2" y="8" width="4" height="12" fill="{fill}" stroke="{INK}" stroke-width="1"/>'
            f'<rect x="-10" y="20" width="20" height="4" rx="2" fill="{fill}" stroke="{INK}" stroke-width="1"/></g>')


def sword(x, y, s=1, rot=0, fill="#cfd6df"):
    return (f'<g transform="translate({x},{y}) rotate({rot}) scale({s})"><path d="M0 -40 L6 -30 V12 H-6 V-30Z" fill="{fill}" stroke="{INK}" stroke-width="1.5"/>'
            f'<rect x="-14" y="12" width="28" height="5" rx="2" fill="#a07a2c" stroke="{INK}" stroke-width="1"/>'
            f'<rect x="-3" y="17" width="6" height="14" fill="#6b4a1a"/></g>')


def wand(x, y, s=1, rot=0):
    return (f'<g transform="translate({x},{y}) rotate({rot}) scale({s})"><rect x="-4" y="-38" width="8" height="76" rx="3" fill="#7a4a1d" stroke="{INK}" stroke-width="1.2"/>'
            f'<path d="M0 -20 Q-16 -26 -14 -34 Q-4 -32 0 -20Z M0 -4 Q16 -10 14 -18 Q4 -16 0 -4Z" fill="#4f9a4a"/></g>')


def pentacle(x, y, s=1):
    return (f'<g transform="translate({x},{y}) scale({s})"><circle r="19" fill="#d9b44a" stroke="{INK}" stroke-width="1.5"/>'
            f'{star(0, 0, 14, 5, 0.4, INK)}</g>')


def suit_symbol(suit, x, y, s=1):
    if suit == "완드":
        return wand(x, y, s)
    if suit == "컵":
        return cup(x, y, s)
    if suit == "소드":
        return sword(x, y, s)
    return pentacle(x, y, s)


# ---------- 메이저 아르카나 장면 (패널 20..180 x 40..270) ----------
def major_scene(i):
    g = []
    A = g.append
    if i == 0:  # 바보: 절벽 끝의 방랑자
        A(sun(150, 85, 16)); A('<polygon points="20,270 20,200 110,200 125,225 125,270" fill="#5a4a6e"/>')
        A(figure(90, 200, 1.1)); A('<line x1="112" y1="190" x2="140" y2="160" stroke="#7a4a1d" stroke-width="3"/><circle cx="142" cy="158" r="8" fill="#a07a2c"/>')
    elif i == 1:  # 마법사
        A('<rect x="40" y="215" width="120" height="10" fill="#7a4a1d"/>')
        A('<text x="100" y="82" font-size="28" text-anchor="middle" fill="#c9a54b">∞</text>')
        A(figure(100, 215, 1.15)); A(wand(138, 150, 0.9, 20)); A(cup(55, 205, 0.5)); A(sword(75, 208, 0.5, 90)); A(pentacle(145, 207, 0.45))
    elif i == 2:  # 여사제
        A('<rect x="28" y="70" width="24" height="200" fill="#050408"/><rect x="148" y="70" width="24" height="200" fill="#f3e9d2" stroke="#050408"/>')
        A(moon(100, 88, 16)); A(figure(100, 250, 1.4))
    elif i == 3:  # 여황제
        A('<path d="M20 260 Q60 230 100 250 Q140 230 180 260 V270 H20Z" fill="#4f9a4a"/>')
        A(figure(100, 250, 1.5, "#b03a5a", crown=True))
        A('<text x="100" y="125" font-size="20" text-anchor="middle" fill="#c9a54b">♀</text>')
    elif i == 4:  # 황제
        A('<rect x="52" y="120" width="96" height="150" fill="#6b3b2a"/><rect x="42" y="110" width="116" height="14" fill="#8a4b32"/>')
        A(figure(100, 262, 1.5, "#9a2a2a", crown=True))
        A('<line x1="146" y1="150" x2="146" y2="250" stroke="#c9a54b" stroke-width="4"/><circle cx="146" cy="146" r="7" fill="#c9a54b"/>')
    elif i == 5:  # 교황
        A('<rect x="38" y="80" width="14" height="190" fill="#8a4b32"/><rect x="148" y="80" width="14" height="190" fill="#8a4b32"/>')
        A(figure(100, 255, 1.4))
        A('<g stroke="#c9a54b" stroke-width="3"><line x1="100" y1="70" x2="100" y2="110"/><line x1="90" y1="80" x2="110" y2="80"/><line x1="92" y1="90" x2="108" y2="90"/></g>')
    elif i == 6:  # 연인
        A(sun(100, 75, 14)); A(figure(60, 250, 1.2)); A(figure(140, 250, 1.2))
        A('<path d="M100 175 C80 150 100 140 100 155 C100 140 120 150 100 175Z" fill="#d94a64"/>')
    elif i == 7:  # 전차
        A('<rect x="55" y="170" width="90" height="50" rx="4" fill="#4a5a8a"/><circle cx="70" cy="228" r="16" fill="none" stroke="#c9a54b" stroke-width="4"/><circle cx="130" cy="228" r="16" fill="none" stroke="#c9a54b" stroke-width="4"/>')
        A(figure(100, 175, 1.1)); A('<path d="M60 110 H140 L130 90 H70Z" fill="#2a3a6a"/>'); A(star(75, 100, 5)); A(star(100, 100, 5)); A(star(125, 100, 5))
    elif i == 8:  # 힘
        A('<text x="100" y="78" font-size="26" text-anchor="middle" fill="#c9a54b">∞</text>')
        A('<ellipse cx="100" cy="225" rx="50" ry="30" fill="#e8c06a"/><circle cx="55" cy="205" r="22" fill="#e8c06a"/>')
        A(figure(110, 205, 1.1)); A('<circle cx="130" cy="130" r="6" fill="#fff"/>')
    elif i == 9:  # 은둔자
        A('<polygon points="20,270 70,170 110,230 150,150 180,270" fill="#5a6a8a"/>')
        A(figure(100, 238, 1.2)); A('<line x1="125" y1="195" x2="125" y2="240" stroke="#7a4a1d" stroke-width="3"/>')
        A('<rect x="116" y="170" width="18" height="24" fill="#f2c94c" opacity=".85"/>'); A(star(125, 182, 6, 6, 0.5, "#fff"))
    elif i == 10:  # 운명의 수레바퀴
        A(f'<circle cx="100" cy="155" r="60" fill="none" stroke="{GOLD}" stroke-width="6"/><circle cx="100" cy="155" r="22" fill="none" stroke="{GOLD}" stroke-width="4"/>')
        A("".join(f'<line x1="100" y1="155" x2="{100+60*math.cos(a):.1f}" y2="{155+60*math.sin(a):.1f}" stroke="{GOLD}" stroke-width="3"/>' for a in [k * math.pi / 4 for k in range(8)]))
        A(figure(100, 98, 0.8, "#c9a54b"))
    elif i == 11:  # 정의
        A('<line x1="100" y1="90" x2="100" y2="230" stroke="#6b4a1a" stroke-width="4"/><line x1="55" y1="110" x2="145" y2="110" stroke="#c9a54b" stroke-width="4"/>')
        A('<path d="M45 112 L65 112 L55 145Z M135 112 L155 112 L145 145Z" fill="#c9a54b"/>')
        A(figure(100, 258, 1.1)); A(sword(150, 215, 1.0, 0))
    elif i == 12:  # 매달린 사람
        A('<rect x="30" y="58" width="140" height="10" fill="#7a4a1d"/><line x1="100" y1="68" x2="100" y2="130" stroke="#7a4a1d" stroke-width="3"/>')
        A('<g transform="translate(100,130) rotate(180)">' + figure(0, 0, 1.2, "#3a6ab0", halo=True) + '</g>')
    elif i == 13:  # 죽음
        A('<rect x="20" y="215" width="160" height="55" fill="#2a2145"/>'); A(sun(40, 215, 14))
        A(figure(100, 262, 1.4)); A('<line x1="150" y1="90" x2="150" y2="260" stroke="#7a4a1d" stroke-width="3"/><path d="M150 92 Q175 90 178 112 Q160 100 150 108Z" fill="#cfd6df"/>')
        A('<circle cx="60" cy="130" r="14" fill="#fff" stroke="#050408"/>'); A('<circle cx="60" cy="130" r="5" fill="#d94a64"/>')
    elif i == 14:  # 절제
        A(cup(65, 150, 1.0)); A(cup(135, 190, 1.0)); A('<path d="M70 175 Q100 200 130 190" fill="none" stroke="#8fb8e0" stroke-width="4"/>')
        A(figure(100, 262, 1.1)); A(star(100, 85, 10, 8, 0.5))
    elif i == 15:  # 악마
        A('<rect x="55" y="205" width="90" height="40" fill="#3a3a3a"/>'); A(figure(100, 205, 1.3))
        A('<path d="M80 128 L72 100 L92 118Z M120 128 L128 100 L108 118Z" fill="#8a1c2c"/>')
        A('<g transform="translate(100,100) rotate(180)">' + star(0, 0, 14, 5, 0.4, "#c9a54b") + '</g>')
        A('<path d="M70 245 Q50 255 50 270 M130 245 Q150 255 150 270" stroke="#aaa" stroke-width="3" fill="none"/>')
    elif i == 16:  # 탑
        A('<rect x="75" y="110" width="50" height="150" fill="#6b5a7a"/><polygon points="68,110 132,110 100,70" fill="#8a1c2c"/>')
        A('<polygon points="150,45 120,110 140,110 118,165 165,95 142,95" fill="#f2c94c"/>')
        A('<rect x="90" y="150" width="10" height="14" fill="#f2c94c"/>'); A(face(48, 200, 0.6)); A(face(158, 225, 0.6))
    elif i == 17:  # 별
        A(star(100, 100, 40, 8, 0.45)); A(star(45, 70, 9, 8)); A(star(155, 70, 9, 8)); A(star(40, 130, 8, 8)); A(star(160, 130, 8, 8))
        A('<ellipse cx="100" cy="250" rx="70" ry="14" fill="#5a8ac0"/>'); A(figure(100, 245, 1.0))
    elif i == 18:  # 달
        A(moon(100, 90, 28)); A('<rect x="30" y="140" width="22" height="70" fill="#5a4a6e"/><rect x="148" y="140" width="22" height="70" fill="#5a4a6e"/>')
        A('<path d="M100 270 Q80 230 100 210 Q120 190 100 150" stroke="#c9a54b" stroke-width="5" fill="none"/>')
        A(hound(70, 245, 0.9)); A(hound(130, 245, 0.9))
    elif i == 19:  # 태양
        A(sun(100, 90, 30)); A('<rect x="20" y="215" width="160" height="55" fill="#7a5a2a"/>')
        A(figure(100, 225, 1.4)); A('<circle cx="40" cy="200" r="9" fill="#f2c94c"/><circle cx="160" cy="200" r="9" fill="#f2c94c"/>')
    elif i == 20:  # 심판
        A('<ellipse cx="100" cy="85" rx="75" ry="22" fill="#fff" opacity=".85"/>')
        A('<path d="M70 62 L130 50 L132 70 L72 76Z" fill="#d9b44a"/><circle cx="135" cy="60" r="10" fill="#d9b44a"/>')
        A('<rect x="35" y="225" width="130" height="35" rx="4" fill="#6b5a7a"/>'); A(figure(100, 228, 1.4))
    elif i == 21:  # 세계
        A(f'<ellipse cx="100" cy="155" rx="62" ry="95" fill="none" stroke="#4f9a4a" stroke-width="10"/><ellipse cx="100" cy="155" rx="62" ry="95" fill="none" stroke="{GOLD}" stroke-width="2"/>')
        A(figure(100, 205, 1.3)); A(star(40, 62, 7)); A(star(160, 62, 7)); A(star(40, 255, 7)); A(star(160, 255, 7))
    return "".join(g)


# ---------- 마이너 ----------
PIPS = {
    2: [(100, 105), (100, 215)],
    3: [(100, 90), (100, 155), (100, 220)],
    4: [(65, 105), (135, 105), (65, 210), (135, 210)],
    5: [(65, 105), (135, 105), (100, 157), (65, 210), (135, 210)],
    6: [(65, 95), (135, 95), (65, 157), (135, 157), (65, 220), (135, 220)],
    7: [(65, 95), (135, 95), (100, 126), (65, 157), (135, 157), (65, 220), (135, 220)],
    8: [(65, 95), (135, 95), (100, 126), (65, 157), (135, 157), (100, 188), (65, 220), (135, 220)],
    9: [(65, 85), (135, 85), (65, 133), (135, 133), (100, 157), (65, 181), (135, 181), (65, 229), (135, 229)],
    10: [(65, 85), (135, 85), (100, 109), (65, 133), (135, 133), (65, 181), (135, 181), (100, 205), (65, 229), (135, 229)],
}


def headwear(rank):
    if rank == "시종":
        return '<path d="M-22 -26 Q0 -52 22 -26Z" fill="#4a5a8a"/><path d="M10 -34 Q30 -60 38 -40" stroke="#d94a64" stroke-width="3" fill="none"/>'
    if rank == "기사":
        return '<path d="M-26 -14 Q0 -58 26 -14Z" fill="#9aa4b4" stroke="#14101f"/><path d="M0 -42 Q-14 -66 -30 -48" stroke="#d94a64" stroke-width="5" fill="none"/>'
    if rank == "여왕":
        return '<path d="M-22 -28 L-24 -50 L-11 -38 L0 -56 L11 -38 L24 -50 L22 -28Z" fill="#c9a54b" stroke="#14101f"/><circle cx="0" cy="-34" r="3" fill="#d94a64"/>'
    return '<path d="M-24 -28 L-28 -56 L-14 -42 L-7 -62 L0 -44 L7 -62 L14 -42 L28 -56 L24 -28Z" fill="#c9a54b" stroke="#14101f"/><circle cx="0" cy="-36" r="3.5" fill="#2f6fb3"/>'


def minor_scene(suit, rank_idx):
    rank = RANKS[rank_idx][0]
    n = rank_idx + 1
    if n == 1:
        return '<path d="M30 110 Q40 80 70 90 Q90 60 120 85 Q155 75 160 110 Q165 130 140 130 H50 Q25 130 30 110Z" fill="#fff" opacity=".9"/>' + suit_symbol(suit, 100, 195, 2.0)
    if 2 <= n <= 10:
        return "".join(suit_symbol(suit, x, y, 0.9 if n >= 7 else 1.1) for x, y in PIPS[n])
    # 궁정 카드
    head = f'<g transform="translate(100,150) scale(1.6)">{face(0, 0, 1.0)}{headwear(rank)}</g>'
    robe = f'<path d="M45 270 Q50 190 100 185 Q150 190 155 270Z" fill="{INK}" opacity=".85"/>'
    return robe + head + suit_symbol(suit, 100, 236, 0.9)


def card_svg(card):
    cid = card["id"]
    if card["arcana"] == "major":
        bg, scene = "#2a2145", major_scene(cid)
        top, name = ROMAN[cid], card["name"]
    else:
        s_idx, r_idx = divmod(cid - 22, 14)
        suit = SUITS[s_idx][0]
        bg, scene = SUIT_COLOR[suit], minor_scene(suit, r_idx)
        top, name = RANKS[r_idx][0], card["name"]
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 320">
<rect width="200" height="320" rx="14" fill="{CREAM}"/>
<rect x="6" y="6" width="188" height="308" rx="10" fill="none" stroke="{GOLD}" stroke-width="2"/>
{text(100, 30, top, 18)}
<rect x="20" y="40" width="160" height="230" rx="6" fill="{bg}" stroke="{INK}" stroke-width="1.5"/>
<svg x="20" y="40" width="160" height="230" viewBox="20 40 160 230" overflow="hidden">{scene}</svg>
{text(100, 298, name, 16)}
</svg>'''


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    for c in DECK:
        (OUT / f"{c['id']}.svg").write_text(card_svg(c), encoding="utf-8")
    print(f"{len(DECK)}장 생성 -> {OUT}")


if __name__ == "__main__":
    main()
