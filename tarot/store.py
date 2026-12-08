"""세션(메모리)과 공유 결과(SQLite) 저장소."""
import secrets
import sqlite3
import threading
import time
from collections import OrderedDict
from pathlib import Path

SESSION_TTL = 3600
SESSION_MAX = 5000
DB_PATH = Path(__file__).parent / "data" / "shares.db"

_sessions: "OrderedDict[str, dict]" = OrderedDict()
_lock = threading.Lock()


def create_session(data: dict) -> str:
    sid = secrets.token_urlsafe(16)
    now = time.time()
    with _lock:
        while len(_sessions) >= SESSION_MAX:
            _sessions.popitem(last=False)
        _sessions[sid] = {"created": now, **data}
    return sid


def get_session(sid: str) -> dict | None:
    with _lock:
        s = _sessions.get(sid)
        if s and time.time() - s["created"] > SESSION_TTL:
            del _sessions[sid]
            return None
        return s


# ---- 공유 결과 ----
def _conn() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    c = sqlite3.connect(DB_PATH)
    c.execute(
        "CREATE TABLE IF NOT EXISTS shares (id TEXT PRIMARY KEY, created INTEGER, tier INTEGER, "
        "score INTEGER, topic TEXT, card_id INTEGER, reversed INTEGER, reading TEXT)"
    )
    return c


def save_share(tier: int, score: int, topic: str, card_id: int, reversed_: bool, reading: str) -> str:
    sid = secrets.token_urlsafe(6)
    with _conn() as c:
        c.execute(
            "INSERT INTO shares VALUES (?,?,?,?,?,?,?,?)",
            (sid, int(time.time()), tier, score, topic, card_id, int(reversed_), reading),
        )
    return sid


def load_share(share_id: str) -> dict | None:
    with _conn() as c:
        row = c.execute(
            "SELECT tier, score, topic, card_id, reversed, reading FROM shares WHERE id=?", (share_id,)
        ).fetchone()
    if not row:
        return None
    return dict(zip(("tier", "score", "topic", "card_id", "reversed", "reading"), row))
