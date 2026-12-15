// 해석 작업 공통 흐름. request_id와 상태 조건을 UPDATE의 WHERE에 넣어
// 오래된 요청이나 중복 실행이 최신 결과를 덮어쓰지 못하게 한다.
import { safeErrorMessage } from './analysis.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class BadRequest extends Error {}

export const isUrlEvent = (event) => !!(event && typeof event === 'object' && 'requestContext' in event && 'body' in event);

/** 직접 호출(비동기 Invoke)과 Function URL 호출 이벤트를 모두 받는다. */
export function parseEvent(event) {
  let payload = event;
  if (isUrlEvent(event)) {
    const body = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : event.body || '';
    try {
      payload = JSON.parse(body);
    } catch {
      throw new BadRequest('요청 본문이 JSON이 아닙니다.');
    }
  }
  const readingId = Number(payload?.readingId);
  const requestId = String(payload?.requestId ?? '');
  if (!['number', 'string'].includes(typeof payload?.readingId) || String(payload.readingId).trim() !== String(readingId) || !Number.isSafeInteger(readingId) || readingId <= 0) throw new BadRequest('readingId가 올바르지 않습니다.');
  if (typeof payload?.requestId !== 'string' || !UUID_RE.test(requestId)) throw new BadRequest('requestId가 올바르지 않습니다.');
  return { readingId, requestId };
}

/**
 * @param {{db: import('mysql2/promise').Pool, readingId:number, requestId:string, aiType:'gemini'|'nova',
 *          analyze:(reading:object)=>Promise<object>, log?:(obj:object)=>void}} p
 */
export async function processReading({ db, readingId, requestId, aiType, analyze, log = () => {} }) {
  const [rows] = await db.execute(
    'SELECT id, topic, tier, card_name, card_keywords, `reversed`, ai_status, request_id, ai_type, base_reading, (SELECT state FROM quiz_sessions WHERE sid=readings.session_id AND expires_at > NOW(3) AND readings.topic=\'classic\') AS session_data FROM readings WHERE id = ?',
    [readingId],
  );
  const reading = rows[0];
  if (!reading) {
    log({ msg: 'reading_not_found', readingId, requestId });
    return { status: 'skipped', reason: 'not_found' };
  }
  if (reading.request_id !== requestId || (reading.ai_type && reading.ai_type !== aiType)) {
    log({ msg: 'stale_request', readingId, requestId, current: reading.request_id });
    return { status: 'skipped', reason: 'stale_request' };
  }
  // pending → processing 전환에 성공한 실행만 계속한다(같은 요청이 두 번 실행돼도 한 번만 처리).
  const [claim] = await db.execute(
    "UPDATE readings SET ai_status = 'processing', ai_type = ?, error_message = NULL WHERE id = ? AND request_id = ? AND ai_status = 'pending'",
    [aiType, readingId, requestId],
  );
  if (claim.affectedRows === 0) {
    log({ msg: 'not_pending', readingId, requestId, status: reading.ai_status });
    return { status: 'skipped', reason: 'not_pending' };
  }
  const started = Date.now();
  try {
    if (reading.topic === 'classic') {
      const ctx = typeof reading.session_data === 'string' ? JSON.parse(reading.session_data) : reading.session_data;
      if (!ctx?.classic) throw new Error('세션이 만료되었습니다.');
      reading.question = ctx.classic.question;
    }
    const result = await analyze(reading);
    const [done] = await db.execute(
      "UPDATE readings SET ai_note = ?, ai_type = ?, ai_status = 'completed', error_message = NULL WHERE id = ? AND request_id = ? AND ai_status = 'processing'",
      [JSON.stringify(result), aiType, readingId, requestId],
    );
    if (done.affectedRows === 0) {
      log({ msg: 'superseded', readingId, requestId });
      return { status: 'skipped', reason: 'superseded' };
    }
    log({ msg: 'completed', readingId, requestId, model: result.model, ms: Date.now() - started });
    return { status: 'completed' };
  } catch (err) {
    const message = safeErrorMessage(err);
    await db.execute(
      "UPDATE readings SET ai_status = 'failed', error_message = ? WHERE id = ? AND request_id = ? AND ai_status = 'processing'",
      [message, readingId, requestId],
    );
    log({ level: 'error', msg: 'failed', alarm: 'AI_READING_FAILED', readingId, requestId, error: message, ms: Date.now() - started });
    return { status: 'failed', error: message };
  }
}
