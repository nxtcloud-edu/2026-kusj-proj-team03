"""기존 tarot(FastAPI) 프로젝트의 데이터와 이미지를 AWS 구조용 파일로 내보낸다. 원본은 수정하지 않는다.

  python scripts/export-tarot-data.py [원본 tarot 폴더]   (기본: ../tarot)

만드는 파일
  backend/src/data/tarot-data.json          카드·티어·퀴즈(정답 포함, 서버 전용)·캐릭터·말투
  lambda/shared/tarot-prompt-data.json      Lambda 프롬프트용(주제, 캐릭터 persona, 말투)
  frontend/public/cards/{0..77}.jpg         카드 앞면(600x1000 이내로 축소)
  frontend/public/characters/{topic}.jpg    주제별 점술가 장면(가로 1280px 이내)
  frontend/public/intro-bg.jpg, card-back.svg
"""
import json
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
SRC = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else ROOT.parent / "tarot"
sys.path.insert(0, str(SRC))

import cards  # noqa: E402
import quiz  # noqa: E402
import reading  # noqa: E402

# play 화면(common.js)의 티어 색상
TIER_COLORS = ["#bd9069", "#b8c2d2", "#d7b85d", "#8fb9ee", "#c1a0ed", "#efd48b"]
TIER_RANGES = ["0–1개", "2–3개", "4–5개", "6–7개", "8–9개", "10개"]


def write_json(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print("write", path.relative_to(ROOT))


def save_image(src: Path, dst: Path, max_size: tuple[int, int], quality: int = 82) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    with Image.open(src) as im:
        im = im.convert("RGB")
        im.thumbnail(max_size, Image.LANCZOS)
        im.save(dst, "JPEG", quality=quality, optimize=True, progressive=True)


def main() -> None:
    assert len(cards.DECK) == 78
    tiers = [
        {**t, "color": TIER_COLORS[i], "range": TIER_RANGES[i]} for i, t in enumerate(quiz.TIERS)
    ]
    data = {
        "cards": [
            {"id": c["id"], "name": c["name"], "symbol": c["symbol"], "upright": c["upright"], "reversed": c["reversed"]}
            for c in cards.DECK
        ],
        "tiers": tiers,
        "topics": {k: {"name": v[0], "domain": v[1]} for k, v in reading.TOPICS.items()},
        "characters": reading.CHARACTERS,
        "tones": reading.TONES,
        "advice": {k: list(v) for k, v in reading.ADVICE.items()},
        "quests": reading.QUESTS,
        "quiz": {
            "limitMs": quiz.LIMIT_MS,
            "graceMs": quiz.GRACE_MS,
            "questions": [
                {"q": q, "choices": ch, "answer": ans, "explain": ex} for q, ch, ans, ex in quiz.QUESTIONS
            ],
        },
    }
    write_json(ROOT / "backend" / "src" / "data" / "tarot-data.json", data)
    write_json(
        ROOT / "lambda" / "shared" / "tarot-prompt-data.json",
        {
            "topics": data["topics"],
            "tones": data["tones"],
            "characters": {k: {"name": v["name"], "title": v["title"], "persona": v["persona"]} for k, v in reading.CHARACTERS.items()},
        },
    )

    public = ROOT / "frontend" / "public"
    missing = []
    for c in cards.DECK:
        p = cards.card_image(c["id"])
        if p is None:
            missing.append(c["id"])
            continue
        save_image(p, public / "cards" / f"{c['id']}.jpg", (600, 1000))
    for topic in reading.CHARACTERS:
        found = sorted(p for p in (SRC / "static" / "characters").glob(f"{topic}.*") if p.suffix.lower() in cards.IMAGE_EXTS)
        if found:
            save_image(found[0], public / "characters" / f"{topic}.jpg", (1280, 720), 80)
    bg = sorted(p for p in (SRC / "static" / "intro").glob("bg.*") if p.suffix.lower() in cards.IMAGE_EXTS)
    if bg:
        save_image(bg[0], public / "intro-bg.jpg", (1600, 900), 78)
    back = SRC / "static" / "card-back.svg"
    if back.is_file():
        (public / "card-back.svg").write_bytes(back.read_bytes())
    print("missing card images:", missing or "none")


if __name__ == "__main__":
    main()
