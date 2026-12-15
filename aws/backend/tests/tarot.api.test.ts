// 배치고사 → 티어 → 카드 뽑기 → 결과 저장/조회 흐름과 입력 검증
import type { Pool } from 'mysql2/promise';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DECK, LIMIT_MS } from '../src/tarot.js';
import { buildTestApp, resetDb, sessionState } from './helpers.js';

let pool: Pool;
let app: ReturnType<typeof buildTestApp>['app'];

beforeAll(async () => {
  pool = await resetDb();
});
beforeEach(() => {
  app = buildTestApp(pool).app;
});
afterAll(async () => {
  await pool.end();
});

async function start() {
  const res = await request(app).post('/quiz/start').expect(200);
  return res.body as { sid: string; i: number; total: number; q: string; choices: string[]; limit_ms: number };
}

/** 정답표(서버 DB)를 보고 correctCount개를 맞히며 10문제를 끝낸다. */
async function finishQuiz(sid: string, correctCount: number) {
  const st = await sessionState(pool, sid);
  let last: Record<string, any> = {};
  for (let i = 0; i < st.questions.length; i += 1) {
    const right = i < correctCount;
    const q = st.questions[i]!;
    const choice = right ? q.answer : (q.answer + 1) % 4;
    last = (await request(app).post('/quiz/answer').send({ sid, choice }).expect(200)).body;
    if (!last.done) await request(app).post('/quiz/next').send({ sid }).expect(200);
  }
  return last;
}

describe('상태 확인과 설정', () => {
  it('GET /health 는 DB 연결을 확인한다', async () => {
    const res = await request(app).get('/health').expect(200);
    expect(res.body).toMatchObject({ status: 'ok', db: 'ok' });
  });

  it('/api 접두사로도 같은 응답을 준다(CloudFront 경로)', async () => {
    await request(app).get('/api/health').expect(200);
    const cfg = await request(app).get('/api/config').expect(200);
    expect(cfg.body.ai).toEqual(['gemini', 'nova']);
    expect(cfg.body.tiers).toHaveLength(6);
  });
});

describe('배치고사', () => {
  it('문제를 내고, 응답에는 정답이 들어 있지 않다', async () => {
    const s = await start();
    expect(s).toMatchObject({ i: 0, total: 10, limit_ms: LIMIT_MS });
    expect(s.choices).toHaveLength(4);
    expect(JSON.stringify(s)).not.toContain('answer');
  });

  it('정답이면 점수가 오르고 해설과 정답 위치를 돌려준다', async () => {
    const s = await start();
    const st = await sessionState(pool, s.sid);
    const res = await request(app).post('/quiz/answer').send({ sid: s.sid, choice: st.questions[0]!.answer }).expect(200);
    expect(res.body).toMatchObject({ correct: true, timed_out: false, done: false, answer: st.questions[0]!.answer });
    expect((await sessionState(pool, s.sid)).score).toBe(1);
  });

  it('choice가 null이면 시간 초과로 오답 처리한다', async () => {
    const s = await start();
    const res = await request(app).post('/quiz/answer').send({ sid: s.sid, choice: null }).expect(200);
    expect(res.body).toMatchObject({ correct: false, timed_out: true });
  });

  it('서버 기준 제한 시간(+여유)을 넘기면 정답이어도 오답이다', async () => {
    const s = await start();
    const st = await sessionState(pool, s.sid);
    await pool.query("UPDATE quiz_sessions SET state = JSON_SET(state, '$.servedAt', ?) WHERE sid = ?", [Date.now() - 60_000, s.sid]);
    const res = await request(app).post('/quiz/answer').send({ sid: s.sid, choice: st.questions[0]!.answer }).expect(200);
    expect(res.body).toMatchObject({ correct: false, timed_out: true });
  });

  it('같은 문제에 두 번 답하거나 답하기 전에 next를 부르면 409', async () => {
    const s = await start();
    await request(app).post('/quiz/next').send({ sid: s.sid }).expect(409);
    await request(app).post('/quiz/answer').send({ sid: s.sid, choice: 0 }).expect(200);
    const again = await request(app).post('/quiz/answer').send({ sid: s.sid, choice: 0 }).expect(409);
    expect(again.body.error.code).toBe('already_answered');
  });

  it('동시에 같은 문제에 답해도 한 번만 처리된다(행 잠금)', async () => {
    const s = await start();
    const st = await sessionState(pool, s.sid);
    const a = st.questions[0]!.answer;
    const results = await Promise.all([1, 2, 3, 4].map(() => request(app).post('/quiz/answer').send({ sid: s.sid, choice: a })));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(3);
    expect((await sessionState(pool, s.sid)).score).toBe(1);
  });

  it.each([
    [0, 0],
    [3, 1],
    [5, 2],
    [7, 3],
    [9, 4],
    [10, 5],
  ])('%i개 정답이면 티어 %i', async (correct, tier) => {
    const s = await start();
    const last = await finishQuiz(s.sid, correct);
    expect(last.done).toBe(true);
    expect(last.result).toMatchObject({ score: correct, tier });
  });

  it('없는 세션은 410', async () => {
    const res = await request(app).post('/quiz/answer').send({ sid: 'nope', choice: 0 }).expect(410);
    expect(res.body.error.code).toBe('session_expired');
  });

  it('만료된 세션은 410', async () => {
    const s = await start();
    await pool.query('UPDATE quiz_sessions SET expires_at = NOW(3) - INTERVAL 1 SECOND WHERE sid = ?', [s.sid]);
    await request(app).post('/quiz/answer').send({ sid: s.sid, choice: 0 }).expect(410);
  });
});

describe('카드 뽑기와 결과 저장', () => {
  it('배치고사 전에는 카드를 뽑을 수 없다', async () => {
    const s = await start();
    await request(app).post('/reading/draw').send({ sid: s.sid, topic: 'love' }).expect(409);
  });

  it('주제를 고르면 9장을 펼치고 그중 한 장을 골라 결과를 저장한다', async () => {
    const s = await start();
    await finishQuiz(s.sid, 6);
    const draw = await request(app).post('/reading/draw').send({ sid: s.sid, topic: 'love' }).expect(200);
    expect(draw.body).toMatchObject({ count: 9, topic: 'love', topic_name: '연애 랭크전' });
    expect(draw.body.character.name).toBe('루나');
    expect(JSON.stringify(draw.body)).not.toContain('persona'); // 프롬프트용 값은 노출하지 않는다

    const st = await sessionState(pool, s.sid);
    expect(new Set(st.draw!.map((d) => d.id)).size).toBe(9); // 중복 없는 9장
    const pick = await request(app).post('/reading/pick').send({ sid: s.sid, pick: 4 }).expect(201);
    const chosen = st.draw![4]!;
    expect(pick.body.card).toMatchObject({ id: chosen.id, name: DECK[chosen.id]!.name, reversed: chosen.rev });
    expect(pick.body).toMatchObject({ tier: { index: 3, name: 'DIAMOND' }, score: 6, topic: 'love', ai_status: 'idle', ai_result: null });
    expect(pick.body.base_reading).toContain(DECK[chosen.id]!.name);
    expect(pick.body.share_id).toMatch(/^[A-Za-z0-9_-]{8}$/);
    expect(pick.body).not.toHaveProperty('session_id');

    // 공유 링크로 누구나 조회, 기존 /share 경로도 같은 결과
    const got = await request(app).get(`/readings/${pick.body.share_id}`).expect(200);
    expect(got.body.base_reading).toBe(pick.body.base_reading);
    await request(app).get(`/share/${pick.body.share_id}`).expect(200);
  });

  it('한 세션에서 카드를 두 번 고를 수 없다', async () => {
    const s = await start();
    await finishQuiz(s.sid, 2);
    await request(app).post('/reading/draw').send({ sid: s.sid, topic: 'daily' }).expect(200);
    await request(app).post('/reading/pick').send({ sid: s.sid, pick: 0 }).expect(201);
    await request(app).post('/reading/pick').send({ sid: s.sid, pick: 1 }).expect(409);
    const [[{ n }]] = (await pool.query('SELECT COUNT(*) AS n FROM readings WHERE session_id = ?', [s.sid])) as unknown as [[{ n: number }]];
    expect(n).toBe(1);
  });

  it('다시 뽑기(draw 재호출)는 새 카드 9장을 준다', async () => {
    const s = await start();
    await finishQuiz(s.sid, 8);
    await request(app).post('/reading/draw').send({ sid: s.sid, topic: 'money' }).expect(200);
    await request(app).post('/reading/pick').send({ sid: s.sid, pick: 0 }).expect(201);
    await request(app).post('/reading/draw').send({ sid: s.sid, topic: 'career' }).expect(200);
    await request(app).post('/reading/pick').send({ sid: s.sid, pick: 1 }).expect(201);
  });

  it('없는 결과는 404', async () => {
    await request(app).get('/readings/zzzzzzzz').expect(404);
  });
});

describe('입력값 검증', () => {
  it.each([
    ['sid 없음', '/quiz/answer', {}],
    ['sid 형식', '/quiz/answer', { sid: "x'; DROP TABLE readings;--", choice: 0 }],
    ['choice 범위', '/quiz/answer', { sid: 'abc', choice: 4 }],
    ['choice 타입', '/quiz/answer', { sid: 'abc', choice: '1' }],
    ['topic 타입', '/reading/draw', { sid: 'abc', topic: 5 }],
    ['pick 범위', '/reading/pick', { sid: 'abc', pick: 9 }],
    ['pick 소수', '/reading/pick', { sid: 'abc', pick: 1.5 }],
  ])('%s → 400', async (_n, path, body) => {
    const res = await request(app).post(path).send(body).expect(400);
    expect(res.body.error.code).toBeTruthy();
  });

  it('알 수 없는 주제는 400', async () => {
    const s = await start();
    await finishQuiz(s.sid, 1);
    await request(app).post('/reading/draw').send({ sid: s.sid, topic: 'weather' }).expect(400);
  });

  it('잘못된 JSON은 400, 없는 경로는 404 JSON', async () => {
    await request(app).post('/quiz/answer').set('content-type', 'application/json').send('{bad').expect(400);
    const res = await request(app).get('/nope').expect(404);
    expect(res.body.error.code).toBe('not_found');
  });

  it('잘못된 결과 ID는 400', async () => {
    await request(app).get('/readings/a').expect(400);
    await request(app).get('/readings/abc%20def').expect(400);
  });
});

describe('CORS', () => {
  it('허용한 출처에만 Access-Control-Allow-Origin을 준다', async () => {
    const ok = await request(app).get('/health').set('Origin', 'https://app.example.com');
    expect(ok.headers['access-control-allow-origin']).toBe('https://app.example.com');
    const no = await request(app).get('/health').set('Origin', 'https://evil.example.com');
    expect(no.headers['access-control-allow-origin']).toBeUndefined();
  });
});
