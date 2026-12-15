// 요청 본문/경로 검증. 신뢰 경계(HTTP 입력)에서 형식을 확인한 값만 서비스로 넘긴다.
import { HttpError } from '../errors.js';
import { DRAW_COUNT } from '../tarot.js';

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const bad = (message: string, code: string) => new HttpError(400, message, code);
const obj = (body: unknown) => (body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {});

export function parseSid(body: unknown): string {
  const sid = obj(body).sid;
  if (typeof sid !== 'string' || !ID_RE.test(sid)) throw bad('sid가 올바르지 않습니다.', 'invalid_sid');
  return sid;
}

export function parseShareId(raw: unknown): string {
  const s = String(raw ?? '');
  if (!/^[A-Za-z0-9_-]{4,16}$/.test(s)) throw bad('결과 ID가 올바르지 않습니다.', 'invalid_share_id');
  return s;
}

/** choice: 0~3, 또는 null(시간 초과) */
export function parseChoice(body: unknown): number | null {
  const c = obj(body).choice;
  if (c === null || c === undefined) return null;
  if (typeof c !== 'number' || !Number.isInteger(c) || c < 0 || c > 3) throw bad('choice는 0~3 사이 정수 또는 null이어야 합니다.', 'invalid_choice');
  return c;
}

export function parseTopic(body: unknown): string {
  const t = obj(body).topic;
  if (typeof t !== 'string' || t.length > 16) throw bad('topic이 올바르지 않습니다.', 'invalid_topic');
  return t;
}

export function parsePick(body: unknown): number {
  const p = obj(body).pick;
  if (typeof p !== 'number' || !Number.isInteger(p) || p < 0 || p >= DRAW_COUNT) throw bad(`pick은 0~${DRAW_COUNT - 1} 사이 정수여야 합니다.`, 'invalid_pick');
  return p;
}

/** POST /gemini-readings, /nova-readings: {shareId, sid} */
export function parseAnalysisBody(body: unknown): { shareId: string; sid: string } {
  const b = obj(body);
  return { shareId: parseShareId(b.shareId ?? b.share_id), sid: parseSid(body) };
}
