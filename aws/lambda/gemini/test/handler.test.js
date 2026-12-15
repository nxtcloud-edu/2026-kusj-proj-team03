// 작업 흐름: DB는 가짜 객체, AI는 Mock. (실제 MySQL과의 통합은 backend/tests/analysis.api.test.ts 와 tests/e2e 에서 검증)
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BadRequest, parseEvent, processReading } from '../lib/worker.js';

const RID = '6f1c1a8e-2a4b-4c3d-9e8f-0a1b2c3d4e5f';

function fakeDb(row) {
  const calls = [];
  return {
    calls,
    async execute(sql, params) {
      calls.push({ sql: sql.replace(/\s+/g, ' ').trim(), params });
      if (sql.startsWith('SELECT')) return [row ? [row] : []];
      if (sql.includes("ai_status = 'processing', ai_type")) {
        const ok = row && row.ai_status === 'pending' && params[2] === row.request_id;
        if (ok) row.ai_status = 'processing';
        return [{ affectedRows: ok ? 1 : 0 }];
      }
      const ok = row && row.ai_status === 'processing';
      if (ok) row.ai_status = sql.includes("'completed'") ? 'completed' : 'failed';
      return [{ affectedRows: ok ? 1 : 0 }];
    },
  };
}

test('성공: processing → completed, 모든 SQL이 매개변수를 쓴다', async () => {
  const row = { id: 1, topic: 'love', ai_status: 'pending', request_id: RID };
  const db = fakeDb(row);
  const r = await processReading({ db, readingId: 1, requestId: RID, aiType: 'gemini', analyze: async () => ({ version: 1, model: 'm' }) });
  assert.deepEqual(r, { status: 'completed' });
  assert.equal(row.ai_status, 'completed');
  for (const c of db.calls) assert.ok(c.params.length > 0 && !c.sql.includes(RID), c.sql);
  const save = db.calls.at(-1);
  assert.equal(JSON.parse(save.params[0]).model, 'm');
  assert.equal(save.params[1], 'gemini');
});

test('AI 실패: failed + 오류 메시지 저장, 예외를 밖으로 던지지 않는다(비동기 재시도 방지)', async () => {
  const row = { id: 1, ai_status: 'pending', request_id: RID };
  const db = fakeDb(row);
  const r = await processReading({
    db,
    readingId: 1,
    requestId: RID,
    aiType: 'gemini',
    analyze: async () => {
      throw new Error('quota');
    },
  });
  assert.equal(r.status, 'failed');
  assert.equal(row.ai_status, 'failed');
  assert.match(db.calls.at(-1).params[0], /한도/);
});

test('request_id 불일치, 없는 리딩, 이미 처리 중이면 AI를 부르지 않고 건너뛴다', async () => {
  const analyze = async () => assert.fail('호출되면 안 됨');
  assert.equal((await processReading({ db: fakeDb({ id: 1, ai_status: 'pending', request_id: 'other' }), readingId: 1, requestId: RID, aiType: 'gemini', analyze })).reason, 'stale_request');
  assert.equal((await processReading({ db: fakeDb(null), readingId: 1, requestId: RID, aiType: 'gemini', analyze })).reason, 'not_found');
  assert.equal((await processReading({ db: fakeDb({ id: 1, ai_status: 'processing', request_id: RID }), readingId: 1, requestId: RID, aiType: 'gemini', analyze })).reason, 'not_pending');
});

test('parseEvent: 직접 호출과 Function URL 이벤트를 모두 받고, 잘못된 입력은 거부한다', () => {
  assert.deepEqual(parseEvent({ readingId: 3, requestId: RID }), { readingId: 3, requestId: RID });
  const body = Buffer.from(JSON.stringify({ readingId: '4', requestId: RID })).toString('base64');
  assert.deepEqual(parseEvent({ requestContext: {}, isBase64Encoded: true, body }), { readingId: 4, requestId: RID });
  for (const bad of [{ readingId: 0, requestId: RID }, { readingId: 1.5, requestId: RID }, { readingId: 1, requestId: 'x' }, {}]) {
    assert.throws(() => parseEvent(bad), BadRequest);
  }
  assert.throws(() => parseEvent({ requestContext: {}, body: '{bad' }), BadRequest);
});
