import os
import secrets
from pathlib import Path

import httpx
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from cards import DECK

BASE = Path(__file__).parent
app = FastAPI(title="검은 고양이 타로")

SPREADS = {
    "one": ["오늘의 카드"],
    "three": ["과거", "현재", "미래"],
}

# LLM 해석(선택). OpenAI 호환 API를 사용합니다.
LLM_API_KEY = os.getenv("LLM_API_KEY")
LLM_BASE_URL = os.getenv("LLM_BASE_URL", "https://api.openai.com/v1")
LLM_MODEL = os.getenv("LLM_MODEL", "gpt-4o-mini")


class DrawResult(BaseModel):
    position: str
    id: int
    name: str
    symbol: str
    reversed: bool
    keywords: str


@app.get("/api/config")
def config():
    return {"spreads": {k: v for k, v in SPREADS.items()}, "llm": bool(LLM_API_KEY)}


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
async def interpret(req: InterpretRequest):
    if not LLM_API_KEY:
        raise HTTPException(503, "LLM_API_KEY가 설정되지 않았습니다.")
    lines = [f"- {c.position}: {c.name} ({'역방향' if c.reversed else '정방향'}) / {c.keywords}"
             for c in req.cards]
    prompt = (
        "당신은 신비로운 검은 고양이 타로 리더입니다. 아래 카드를 바탕으로 한국어로 "
        "따뜻하고 구체적으로 해석하세요. 단정적 예언, 의료·법률·투자 조언은 피하고 "
        "오락과 성찰 목적임을 존중하세요. 5~8문장으로 답하세요.\n"
        f"질문: {req.question or '(없음)'}\n카드:\n" + "\n".join(lines)
    )
    async with httpx.AsyncClient(timeout=30) as client:
        r = await client.post(
            f"{LLM_BASE_URL}/chat/completions",
            headers={"Authorization": f"Bearer {LLM_API_KEY}"},
            json={"model": LLM_MODEL, "messages": [{"role": "user", "content": prompt}]},
        )
    if r.status_code != 200:
        raise HTTPException(502, "LLM 호출에 실패했습니다.")
    return {"text": r.json()["choices"][0]["message"]["content"]}


@app.get("/")
def index():
    return FileResponse(BASE / "static" / "tarot-gg.html")


@app.get("/classic")
def classic():
    return FileResponse(BASE / "static" / "index.html")


app.mount("/static", StaticFiles(directory=BASE / "static"), name="static")
