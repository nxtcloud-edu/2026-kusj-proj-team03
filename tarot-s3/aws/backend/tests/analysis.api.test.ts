// AI 해석 요청 → 상태 조회 → 재요청, 그리고 request_id로 오래된 요청을 막는 규칙
import type { Pool } from 'mysql2/promise';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FakeInvoker, buildTestApp, resetDb, sessionState, testConfig } from './helpers.js';

let pool: Pool;
let app: ReturnType<typeof buildTestApp>['app'];
let invoker: FakeInvoker;

beforeAll(async () => {
  pool = await resetDb();
});
beforeEach(() => {
  invoker = new FakeInvoker();
  app = buildTestApp(pool, invoker).app;
});
afterAll(async () => {
  await pool.end();
});

/** 퀴즈를 끝내고 카드를 골라 리딩 하나를 만든다. */
async function newReading(a = app) {
  const s = (await request(a).post('/quiz/start').expect(200)).body as { sid: string };
  const st = await sessionState(pool, s.sid);
  for (let i = 0; i < st.questions.length; i += 1) {
    const r = await request(a).post('/quiz/answer').send({ sid: s.sid, choice: st.questions[i]!.answer }).expect(200);
    if (!r.body.done) await request(a).post('/quiz/next').send({ sid: s.sid }).expect(200);
  }
  await request(a).post('/reading/draw').send({ sid: s.sid, topic: 'career' }).expect(200);
  const pick = (await request(a).post('/reading/pick').send({ sid: s.sid, pick: 0 }).expect(201)).body;
  return { sid: s.sid, shareId: pick.share_id as string, baseReading: pick.base_reading as string };
}

const row = async (shareId: string) => {
  const [rows] = await pool.query('SELECT * FROM readings WHERE share_id = ?', [shareId]);
  return (rows as Record<string, any>[])[0]!;
};

/** Lambda가 하는 갱신 SQL을 그대로 흉내 낸다(lambda/gemini/lib/worker.js). */
async function lambdaComplete(readingId: number, requestId: string, note: object) {
  const [claim] = (await pool.execute("UPDATE readings SET ai_status = 'processing' WHERE id = ? AND request_id = ? AND ai_status = 'pending'", [readingId, requestId])) as any;
  if (claim.affectedRows === 0) return 'skipped';
  const [done] = (await pool.execute(
    "UPDATE readings SET ai_note = ?, ai_status = 'completed' WHERE id = ? AND request_id = ? AND ai_status = 'processing'",
    [JSON.stringify(note), readingId, requestId],
  )) as any;
  return done.affectedRows === 1 ? 'completed' : 'skipped';
}

const AI = { version: 1, reading: 'AI가 쓴 해석', advice: '오늘 할 일', keywords: ['시작', '용기'], model: 'test-model' };

describe('AI 해석 요청', () => {
  it.each([
    ['gemini', '/gemini-readings'],
    ['nova', '/nova-readings'],
  ])('%s: 202를 돌려주고 pending으로 등록한 뒤 해당 Lambda 작업을 넘긴다', async (ai, path) => {
    const r = await newReading();
    const res = await request(app).post(path).send({ shareId: r.shareId, sid: r.sid }).expect(202);
    expect(res.body).toMatchObject({ share_id: r.shareId, ai_type: ai, ai_status: 'pending', status_url: `/readings/${r.shareId}/status` });
    const db = await row(r.shareId);
    expect(db).toMatchObject({ ai_status: 'pending', ai_type: ai, request_id: res.body.request_id });
    expect(invoker.jobs).toEqual([{ readingId: db.id, requestId: res.body.request_id, aiType: ai }]);
  });

  it('리딩을 만든 세션이 아니면 403, 없는 결과는 404, 잘못된 본문은 400', async () => {
    const r = await newReading();
    const other = await newReading();
    await request(app).post('/gemini-readings').send({ shareId: r.shareId, sid: other.sid }).expect(403);
    await request(app).post('/gemini-readings').send({ shareId: 'nonexist', sid: r.sid }).expect(404);
    await request(app).post('/gemini-readings').send({ shareId: r.shareId }).expect(400);
    await request(app).post('/gemini-readings').send({ sid: r.sid }).expect(400);
    expect(invoker.jobs).toHaveLength(0);
    expect((await row(r.shareId)).ai_status).toBe('idle');
  });

  it('기존(레거시) 공유 결과는 세션이 없어 AI 요청을 받지 않는다', async () => {
    const r = await newReading();
    await pool.query('UPDATE readings SET session_id = NULL WHERE share_id = ?', [r.shareId]);
    await request(app).post('/nova-readings').send({ shareId: r.shareId, sid: r.sid }).expect(403);
  });

  it('진행 중에 다시 요청하면 409(중복 요청 방지)이고 Lambda를 한 번만 부른다', async () => {
    const r = await newReading();
    await request(app).post('/gemini-readings').send({ shareId: r.shareId, sid: r.sid }).expect(202);
    const dup = await request(app).post('/nova-readings').send({ shareId: r.shareId, sid: r.sid }).expect(409);
    expect(dup.body.error.code).toBe('analysis_in_progress');
    expect(invoker.jobs).toHaveLength(1);
  });

  it('동시에 여러 번 요청해도 한 번만 접수된다', async () => {
    const r = await newReading();
    const rs = await Promise.all([1, 2, 3, 4, 5].map(() => request(app).post('/gemini-readings').send({ shareId: r.shareId, sid: r.sid })));
    expect(rs.filter((x) => x.status === 202)).toHaveLength(1);
    expect(rs.filter((x) => x.status === 409)).toHaveLength(4);
    expect(invoker.jobs).toHaveLength(1);
  });

  it('Lambda 접수에 실패하면 502, 상태는 failed, 기본 해석은 유지된다', async () => {
    const r = await newReading();
    invoker.fail = true;
    const res = await request(app).post('/gemini-readings').send({ shareId: r.shareId, sid: r.sid }).expect(502);
    expect(res.body.error.code).toBe('dispatch_failed');
    const db = await row(r.shareId);
    expect(db).toMatchObject({ ai_status: 'failed', base_reading: r.baseReading });
    expect(db.error_message).toContain('전달하지 못했습니다');
    // 같은 리딩에 다시 요청할 수 있다
    invoker.fail = false;
    await request(app).post('/gemini-readings').send({ shareId: r.shareId, sid: r.sid }).expect(202);
  });

  it('Function URL 모드에서 늦게 알게 된 실패는 같은 request_id일 때만 failed로 바꾼다', async () => {
    const r = await newReading();
    const res = await request(app).post('/gemini-readings').send({ shareId: r.shareId, sid: r.sid }).expect(202);
    invoker.lateFailures[0]!('AI Lambda 호출 실패(HTTP 500)');
    await new Promise((x) => setTimeout(x, 100));
    expect(await row(r.shareId)).toMatchObject({ ai_status: 'failed', error_message: 'AI Lambda 호출 실패(HTTP 500)', request_id: res.body.request_id });
  });

  it('IP당 분당 한도를 넘기면 429', async () => {
    const limited = buildTestApp(pool, new FakeInvoker(), testConfig({ rateLimitPerMinute: 2 })).app;
    const r = await newReading(limited);
    for (let i = 0; i < 2; i += 1) await request(limited).post('/gemini-readings').send({ shareId: r.shareId, sid: r.sid });
    const res = await request(limited).post('/gemini-readings').send({ shareId: r.shareId, sid: r.sid }).expect(429);
    expect(res.body.error.code).toBe('rate_limited');
  });
});

describe('상태 조회', () => {
  it('pending → processing → completed 순서로 보이고 완료되면 공통 규격 결과를 준다', async () => {
    const r = await newReading();
    const acc = await request(app).post('/nova-readings').send({ shareId: r.shareId, sid: r.sid }).expect(202);
    const id = (await row(r.shareId)).id;
    let st = await request(app).get(`/readings/${r.shareId}/status`).expect(200);
    expect(st.body).toMatchObject({ ai_status: 'pending', ai_result: null });
    expect(st.headers['cache-control']).toBe('no-store');

    expect(await lambdaComplete(id, acc.body.request_id, AI)).toBe('completed');
    st = await request(app).get(`/readings/${r.shareId}/status`).expect(200);
    expect(st.body).toMatchObject({ ai_status: 'completed', ai_type: 'nova', ai_result: { version: 1, reading: 'AI가 쓴 해석', keywords: ['시작', '용기'], model: 'test-model' } });

    const full = await request(app).get(`/readings/${r.shareId}`).expect(200);
    expect(full.body.base_reading).toBe(r.baseReading); // 기본 해석은 AI와 별개로 보존
    expect(full.body.ai_result.advice).toBe('오늘 할 일');
  });

  it('오래된 요청의 Lambda는 최신 결과를 덮어쓰지 못한다(request_id 검증)', async () => {
    const r = await newReading();
    const first = await request(app).post('/gemini-readings').send({ shareId: r.shareId, sid: r.sid }).expect(202);
    const id = (await row(r.shareId)).id;
    // 첫 요청이 멈춘 채 오래 지났다고 가정 → 새 요청이 교체한다
    await pool.query('UPDATE readings SET updated_at = NOW(3) - INTERVAL 10 MINUTE WHERE id = ?', [id]);
    const second = await request(app).post('/nova-readings').send({ shareId: r.shareId, sid: r.sid }).expect(202);
    expect(second.body.request_id).not.toBe(first.body.request_id);

    expect(await lambdaComplete(id, first.body.request_id, { ...AI, reading: '예전 결과' })).toBe('skipped');
    expect(await lambdaComplete(id, second.body.request_id, { ...AI, reading: '최신 결과' })).toBe('completed');
    // 최신 결과가 저장된 뒤 예전 Lambda가 늦게 도착해도 덮어쓰지 못한다
    expect(await lambdaComplete(id, first.body.request_id, { ...AI, reading: '예전 결과' })).toBe('skipped');
    const st = await request(app).get(`/readings/${r.shareId}/status`).expect(200);
    expect(st.body.ai_result.reading).toBe('최신 결과');
    expect(st.body.ai_type).toBe('nova');
  });

  it('너무 오래 멈춘 요청은 조회할 때 failed로 정리되어 폴링이 끝난다', async () => {
    const r = await newReading();
    await request(app).post('/gemini-readings').send({ shareId: r.shareId, sid: r.sid }).expect(202);
    await pool.query('UPDATE readings SET ai_status = ?, updated_at = NOW(3) - INTERVAL 10 MINUTE WHERE share_id = ?', ['processing', r.shareId]);
    const st = await request(app).get(`/readings/${r.shareId}/status`).expect(200);
    expect(st.body.ai_status).toBe('failed');
    expect(st.body.error_message).toContain('시간이 초과');
    expect((await row(r.shareId)).base_reading).toBe(r.baseReading);
  });

  it('실패 뒤 재요청하면 새 request_id로 pending이 된다', async () => {
    const r = await newReading();
    const a = await request(app).post('/gemini-readings').send({ shareId: r.shareId, sid: r.sid }).expect(202);
    await pool.query("UPDATE readings SET ai_status = 'failed', error_message = 'boom' WHERE share_id = ?", [r.shareId]);
    const b = await request(app).post('/gemini-readings').send({ shareId: r.shareId, sid: r.sid }).expect(202);
    expect(b.body.request_id).not.toBe(a.body.request_id);
    expect(await row(r.shareId)).toMatchObject({ ai_status: 'pending', error_message: null });
  });

  it('일반 텍스트로 저장된 AI 결과도 읽을 수 있다', async () => {
    const r = await newReading();
    await pool.query("UPDATE readings SET ai_status = 'completed', ai_type = 'gemini', ai_note = '그냥 문장입니다' WHERE share_id = ?", [r.shareId]);
    const st = await request(app).get(`/readings/${r.shareId}/status`).expect(200);
    expect(st.body.ai_result).toMatchObject({ reading: '그냥 문장입니다', model: 'legacy' });
  });
});
