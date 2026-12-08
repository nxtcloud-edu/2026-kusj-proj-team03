"""Gemini API 호출. GEMINI_API_KEY가 없으면 비활성화되고 호출하는 쪽이 대체 문구를 쓴다."""
import asyncio
import os
from pathlib import Path

import httpx


def _load_dotenv() -> None:
    """tarot/.env의 KEY=VALUE 줄을 읽는다. 이미 설정된 환경변수는 덮어쓰지 않는다."""
    path = Path(__file__).parent / ".env"
    if not path.is_file():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


_load_dotenv()

GEMINI_API_KEY = os.getenv("GEMINI_API_KEY")
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.1-flash-lite")
ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"

ENABLED = bool(GEMINI_API_KEY)


async def generate(prompt: str, max_tokens: int = 500, timeout: float = 20) -> str | None:
    """프롬프트로 텍스트를 생성한다. 실패하거나 차단되면 None."""
    if not ENABLED:
        return None
    config = {"maxOutputTokens": max_tokens, "temperature": 0.9}
    body = {"contents": [{"role": "user", "parts": [{"text": prompt}]}], "generationConfig": config}
    try:
        async with httpx.AsyncClient(timeout=timeout) as client:
            for attempt in range(2):  # 일시적 과부하(429/503)는 한 번만 재시도
                r = await client.post(
                    ENDPOINT.format(model=GEMINI_MODEL),
                    headers={"x-goog-api-key": GEMINI_API_KEY},  # 키를 URL에 넣지 않는다
                    json=body,
                )
                if r.status_code in (429, 503) and attempt == 0:
                    await asyncio.sleep(0.8)
                    continue
                break
        if r.status_code != 200:
            return None
        parts = r.json()["candidates"][0]["content"]["parts"]
        text = "".join(p.get("text", "") for p in parts).strip()
        return text or None
    except (httpx.HTTPError, KeyError, IndexError, TypeError, ValueError):
        return None
