import html
import secrets
import time
from collections import defaultdict, deque
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, HTMLResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

import llm
from cards import DECK
from cards import card_image as find_card_image
from quiz import GRACE_MS, LIMIT_MS, QUESTIONS, TIERS, tier_index
from reading import CHARACTERS, QUESTS, TOPICS, build_reading, character_public, master_line
from store import create_session, get_session, load_share, save_share

BASE = Path(__file__).parent
app = FastAPI(title="TAROT.GG")

SPREADS = {
    "one": ["오늘의 카드"],
    "three": ["과거", "현재", "미래"],
}


class DrawResult(BaseModel):
    position: str
    id: int
    name: str
    symbol: str
    reversed: bool
    keywords: str


@app.get("/api/config")
def config():
    return {"spreads": {k: v for k, v in SPREADS.items()}, "llm": llm.ENABLED}


@app.get("/api/draw")
def draw(spread: str = "three"):
    if spread not in SPREADS:
        raise HTTPException(400, "알 수 없는 스프레드입니다.")
    rng = secrets.SystemRandom()
    picks = rng.sample(DECK, len(SPREADS[spread]))
    out = []
    for pos, card in zip(SPREADS[spread], picks):
        rev = rng.random() < 0.5
        out.append(DrawResult(
            position=pos, id=card["id"], name=card["name"], symbol=card["symbol"], reversed=rev,
            keywords=card["reversed" if rev else "upright"],
        ))
    return out


class InterpretRequest(BaseModel):
    question: str = Field(default="", max_length=300)
    cards: list[DrawResult] = Field(max_length=10)


@app.post("/api/interpret")
async def interpret(req: InterpretRequest, request: Request):
    if not llm.ENABLED:
        raise HTTPException(503, "GEMINI_API_KEY가 설정되지 않았습니다.")
    ip = request.client.host if request.client else "?"
    if not _llm_allowed(ip):
        raise HTTPException(429, "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.")
    lines = [f"- {c.position}: {c.name} ({'역방향' if c.reversed else '정방향'}) / {c.keywords}"
             for c in req.cards]
    prompt = (
        "당신은 '건방지지만 따뜻한' 타로 마스터입니다. 아래 카드를 바탕으로 한국어로 "
        "따뜻하고 구체적으로 해석하세요. 단정적 예언, 의료·법률·투자 조언은 피하고 "
        "오락과 성찰 목적임을 존중하세요. 5~8문장으로 답하세요.\n"
        f"질문: {req.question or '(없음)'}\n카드:\n" + "\n".join(lines)
    )
    text = await llm.generate(prompt, max_tokens=700, timeout=30)
    if not text:
        raise HTTPException(502, "AI 해석을 가져오지 못했습니다.")
    return {"text": text}


# ---------------------------------------------------------------- 본 서비스 API
RNG = secrets.SystemRandom()
LLM_PER_HOUR = 30  # IP당 시간당 LLM 해석 횟수
DRAW_COUNT = 9     # 리딩에서 펼쳐 보여 줄 카드 수(이 중 한 장을 고른다)
_llm_hits: dict[str, deque] = defaultdict(deque)


def _llm_allowed(ip: str) -> bool:
    now = time.time()
    q = _llm_hits[ip]
    while q and now - q[0] > 3600:
        q.popleft()
    if len(q) >= LLM_PER_HOUR:
        return False
    q.append(now)
    return True


def _session(sid: str) -> dict:
    s = get_session(sid)
    if not s:
        # 410: 세션이 없거나 만료됨(서버 재시작 포함). 프런트가 일반 404와 구분한다.
        raise HTTPException(410, "세션이 만료되었습니다. 처음부터 다시 시작해 주세요.")
    return s


def _question_payload(s: dict) -> dict:
    q = s["questions"][s["i"]]
    return {"i": s["i"], "total": len(s["questions"]), "q": q["q"], "choices": q["choices"], "limit_ms": LIMIT_MS}


class SidBody(BaseModel):
    sid: str = Field(max_length=64)


class AnswerBody(SidBody):
    choice: int | None = Field(default=None, ge=0, le=3)


class DrawBody(SidBody):
    topic: str = Field(max_length=16)


class PickBody(SidBody):
    pick: int = Field(ge=0, le=DRAW_COUNT - 1)


@app.post("/api/quiz/start")
def quiz_start():
    qs = []
    for q, choices, ans, explain in QUESTIONS:
        order = list(range(len(choices)))
        RNG.shuffle(order)
        qs.append({"q": q, "choices": [choices[k] for k in order], "answer": order.index(ans), "explain": explain})
    s = {"questions": qs, "i": 0, "score": 0, "awaiting": False, "done": False,
         "served_at": time.monotonic(), "tier": None, "draw": None, "topic": None}
    sid = create_session(s)
    return {"sid": sid, **_question_payload(s)}


@app.post("/api/quiz/answer")
def quiz_answer(body: AnswerBody):
    s = _session(body.sid)
    if s["done"] or s["awaiting"]:
        raise HTTPException(409, "이미 답한 문제입니다.")
    q = s["questions"][s["i"]]
    elapsed_ms = (time.monotonic() - s["served_at"]) * 1000
    timed_out = body.choice is None or elapsed_ms > LIMIT_MS + GRACE_MS
    correct = (not timed_out) and body.choice == q["answer"]
    if correct:
        s["score"] += 1
    s["awaiting"] = True
    out = {"correct": correct, "timed_out": timed_out, "answer": q["answer"], "explain": q["explain"],
           "done": s["i"] == len(s["questions"]) - 1}
    if out["done"]:
        s["done"] = True
        s["tier"] = tier_index(s["score"])
        t = TIERS[s["tier"]]
        out["result"] = {"score": s["score"], "tier": s["tier"], "name": t["name"], "title": t["title"], "msg": t["msg"]}
    return out


@app.post("/api/quiz/next")
def quiz_next(body: SidBody):
    s = _session(body.sid)
    if s["done"] or not s["awaiting"]:
        raise HTTPException(409, "다음 문제를 받을 수 없는 상태입니다.")
    s["i"] += 1
    s["awaiting"] = False
    s["served_at"] = time.monotonic()
    return _question_payload(s)


@app.post("/api/reading/draw")
def reading_draw(body: DrawBody):
    s = _session(body.sid)
    if not s["done"]:
        raise HTTPException(409, "배치고사를 먼저 끝내 주세요.")
    if body.topic not in TOPICS:
        raise HTTPException(400, "알 수 없는 주제입니다.")
    picks = RNG.sample(DECK, DRAW_COUNT)
    s["topic"] = body.topic
    s["draw"] = [(c["id"], RNG.random() < 0.5) for c in picks]
    s["picked"] = False
    return {"count": DRAW_COUNT, "topic": body.topic, "topic_name": TOPICS[body.topic][0],
            "character": character_public(body.topic)}


@app.post("/api/reading/pick")
async def reading_pick(body: PickBody, request: Request):
    s = _session(body.sid)
    if not s.get("draw") or s.get("picked"):
        raise HTTPException(409, "카드를 먼저 뽑아 주세요.")
    s["picked"] = True
    card_id, rev = s["draw"][body.pick]
    card = DECK[card_id]
    tier, topic = s["tier"], s["topic"]
    ip = request.client.host if request.client else "?"
    text, used_llm = await build_reading(tier, card, rev, topic, use_llm=_llm_allowed(ip))
    share_id = save_share(tier, s["score"], topic, card_id, rev, text)
    return {
        "card": {"id": card_id, "name": card["name"], "reversed": rev,
                 "keywords": card["reversed" if rev else "upright"]},
        "tier": {"index": tier, "name": TIERS[tier]["name"]},
        "reading": text, "ai": used_llm,
        "master": master_line(tier),
        "quest": QUESTS[topic][card_id % 3],
        "share_id": share_id,
    }


@app.get("/api/share/{share_id}")
def share_json(share_id: str):
    r = load_share(share_id)
    if not r:
        raise HTTPException(404, "존재하지 않는 결과입니다.")
    return r


@app.get("/r/{share_id}", response_class=HTMLResponse)
def share_page(share_id: str):
    r = load_share(share_id)
    if not r:
        raise HTTPException(404, "존재하지 않는 결과입니다.")
    card = DECK[r["card_id"]]
    tier = TIERS[r["tier"]]
    e = html.escape
    d = "역방향" if r["reversed"] else "정방향"
    title = f"TAROT.GG | {tier['name']} · {card['name']}"
    flip = " style='transform:rotate(180deg)'" if r["reversed"] else ""
    return f"""<!doctype html><html lang="ko"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{e(title)}</title>
<meta property="og:title" content="{e(title)}"><meta property="og:description" content="{e(r['reading'][:120])}">
<style>body{{margin:0;background:#15112a;color:#eee5d3;font-family:'Malgun Gothic',sans-serif;text-align:center;padding:40px 16px}}
img{{width:200px;border-radius:12px;box-shadow:0 20px 40px #000a}}.t{{color:#d8b46a;font-size:2rem;margin:12px 0 0}}
.r{{max-width:520px;margin:18px auto;line-height:1.8;font-size:1.1rem}}a{{color:#15112a;background:#d8b46a;padding:12px 22px;border-radius:999px;text-decoration:none;font-weight:700}}
small{{display:block;margin-top:28px;color:#a49bb8}}</style></head><body>
<div class="t">{e(tier['name'])}</div><div>{e(tier['title'])} · {r['score']}/10 · {e(TOPICS[r['topic']][0])}</div><br>
<img src="/cards/{card['id']}" alt="{e(card['name'])}"{flip}>
<h2>{e(card['name'])} ({d})</h2><p class="r">{e(r['reading'])}</p>
<a href="/play">나도 티어 확인하기 →</a>
<small>오락과 자기 성찰을 위한 콘텐츠입니다. 실제 미래를 예측하지 않으며 지능과 무관합니다.</small></body></html>"""

def _etag_file(path: Path, request: Request) -> Response:
    """파일을 no-cache + ETag로 보낸다. 바뀌지 않았으면 304."""
    st = path.stat()
    etag = f'"{st.st_mtime_ns:x}-{st.st_size:x}"'
    headers = {"Cache-Control": "no-cache", "ETag": etag}
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers=headers)
    return FileResponse(path, headers=headers)


CHAR_DIR = BASE / "static" / "characters"
IMAGE_EXTS = (".jpg", ".jpeg", ".png", ".webp")


@app.get("/characters/{topic}")
def character_image(topic: str, request: Request):
    """주제별 점술가 장면 이미지. 파일이 없으면 기본 그림을 보낸다."""
    if topic not in CHARACTERS:
        raise HTTPException(404, "없는 캐릭터입니다.")
    found = [p for p in sorted(CHAR_DIR.glob(f"{topic}.*")) if p.suffix.lower() in IMAGE_EXTS]
    return _etag_file(found[0] if found else CHAR_DIR / "placeholder.svg", request)


@app.get("/cards/{card_id}")
def card_image(card_id: int, request: Request):
    """카드 번호(0~77)로 앞면 이미지를 돌려준다. 파일이 없으면 뒷면을 대신 보낸다."""
    if not 0 <= card_id < len(DECK):
        raise HTTPException(404, "없는 카드입니다.")
    # 요청마다 찾아서 서버 실행 중에 사진을 바꿔도 반영된다.
    return _etag_file(find_card_image(card_id) or BASE / "static" / "card-back.svg", request)


@app.get("/")
def index():
    return FileResponse(BASE / "static" / "tarot-gg.html")


@app.get("/play")
def play():
    return FileResponse(BASE / "static" / "play.html")


@app.get("/classic")
def classic():
    return FileResponse(BASE / "static" / "index.html")


app.mount("/static", StaticFiles(directory=BASE / "static"), name="static")
