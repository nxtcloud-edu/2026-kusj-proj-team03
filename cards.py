"""라이더-웨이트 78장 데이터."""
from pathlib import Path

MAJOR = [
    ("바보", "새로운 시작, 자유, 모험", "무모함, 망설임"),
    ("마법사", "의지, 창조, 능력 발휘", "속임수, 재능 낭비"),
    ("여사제", "직관, 비밀, 내면의 지혜", "숨은 의도, 직관 무시"),
    ("여황제", "풍요, 양육, 감성", "의존, 창의력 정체"),
    ("황제", "권위, 안정, 질서", "독선, 경직"),
    ("교황", "전통, 가르침, 신념", "관습 거부, 독단"),
    ("연인", "사랑, 선택, 조화", "불화, 잘못된 선택"),
    ("전차", "승리, 추진력, 의지", "방향 상실, 통제력 부족"),
    ("힘", "용기, 인내, 부드러운 강함", "자신감 부족, 감정 폭발"),
    ("은둔자", "성찰, 고독, 탐구", "고립, 외면"),
    ("운명의 수레바퀴", "전환점, 행운, 순환", "불운, 변화에 대한 저항"),
    ("정의", "공정, 진실, 인과", "불공정, 책임 회피"),
    ("매달린 사람", "내려놓음, 새로운 관점, 희생", "정체, 헛된 희생"),
    ("죽음", "끝과 새 출발, 변환", "변화 거부, 미련"),
    ("절제", "균형, 조화, 인내", "불균형, 과잉"),
    ("악마", "집착, 유혹, 속박", "해방, 집착에서 벗어남"),
    ("탑", "급변, 붕괴, 깨달음", "위기 모면, 변화 회피"),
    ("별", "희망, 치유, 영감", "실망, 희망 상실"),
    ("달", "불안, 환상, 무의식", "혼란 해소, 진실이 드러남"),
    ("태양", "성공, 활력, 기쁨", "일시적 좌절, 과한 낙관"),
    ("심판", "부활, 결단, 각성", "자기 의심, 과거 집착"),
    ("세계", "완성, 성취, 통합", "미완성, 마무리 지연"),
]

SUITS = [
    ("완드", "🔥", "열정과 일"),
    ("컵", "💧", "감정과 관계"),
    ("소드", "🗡️", "생각과 갈등"),
    ("펜타클", "🪙", "재물과 현실"),
]

RANKS = [
    ("에이스", "시작, 잠재력", "지연, 놓친 기회"),
    ("2", "균형, 선택", "우유부단, 불균형"),
    ("3", "협력, 성장", "엇박자, 성장 지연"),
    ("4", "안정, 휴식", "정체, 답답함"),
    ("5", "갈등, 변화", "갈등 해소, 상처 회복"),
    ("6", "조화, 회복", "미련, 회복 지연"),
    ("7", "도전, 평가", "회의, 포기 충동"),
    ("8", "움직임, 숙련", "조급함, 흐트러짐"),
    ("9", "거의 완성, 인내", "불안, 지침"),
    ("10", "완결, 책임", "과부하, 마무리 실패"),
    ("시종", "소식, 호기심", "미숙함, 소식 지연"),
    ("기사", "행동, 추진", "성급함, 무모함"),
    ("여왕", "성숙, 돌봄", "변덕, 감정 기복"),
    ("왕", "통달, 리더십", "권위 남용, 고집"),
]


def build_deck():
    deck = []
    for i, (name, up, rev) in enumerate(MAJOR):
        deck.append({"id": i, "name": name, "arcana": "major", "symbol": str(i),
                     "upright": up, "reversed": rev})
    n = len(deck)
    for suit, emoji, domain in SUITS:
        for rank, up, rev in RANKS:
            deck.append({
                "id": n, "name": f"{suit} {rank}", "arcana": "minor",
                "symbol": emoji,
                "upright": f"{up} ({domain})",
                "reversed": f"{rev} ({domain})",
            })
            n += 1
    return deck


DECK = build_deck()
assert len(DECK) == 78

# 카드 이미지: static/cards/{폴더}/{번호}_{이름}.{jpg|jpeg|png|webp}
# 메이저는 00_Major의 00~21, 마이너는 슈트 폴더의 01(에이스)~14(왕).
CARD_DIR = Path(__file__).parent / "static" / "cards"
FOLDERS = ["00_Major", "01_Wands", "02_Cups", "03_Swords", "04_Pentacles"]
IMAGE_EXTS = (".jpg", ".jpeg", ".png", ".webp")


def _find_image(folder: str, num: int) -> Path | None:
    matches = sorted(p for p in (CARD_DIR / folder).glob(f"{num:02d}_*") if p.suffix.lower() in IMAGE_EXTS)
    return matches[0] if matches else None


def card_image(card_id: int) -> Path | None:
    if card_id < 22:
        return _find_image(FOLDERS[0], card_id)
    suit, rank = divmod(card_id - 22, 14)
    return _find_image(FOLDERS[suit + 1], rank + 1)


CARD_IMAGES = {c["id"]: card_image(c["id"]) for c in DECK}
MISSING_IMAGES = [i for i, p in CARD_IMAGES.items() if p is None]
