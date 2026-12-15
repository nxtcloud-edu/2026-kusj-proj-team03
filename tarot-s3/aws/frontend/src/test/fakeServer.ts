// 테스트용 가짜 API 서버. fetch를 가로채 백엔드 계약(docs/API.md)대로 응답한다.
import { vi } from 'vitest';
import type { AiResult, AiStatus, AiType, Reading } from '../types';

export const AI_RESULT: AiResult = { version: 1, reading: 'AI가 쓴 해석 본문입니다.', advice: '작은 일 하나를 끝내 보세요.', keywords: ['시작', '용기'], model: 'fake-model' };

export interface FakeOptions {
  /** 상태 조회를 몇 번 받으면 completed가 되는지(그 전에는 pending → processing) */
  completeAfterPolls?: number;
  /** true면 첫 AI 요청은 실패로 끝난다(재요청은 성공) */
  failFirst?: boolean;
  /** true면 AI 요청 접수 자체를 502로 거절 */
  rejectRequest?: boolean;
  /** true면 퀴즈 답안 제출이 410(세션 만료)으로 끝난다 */
  expireSession?: boolean;
}

export function makeReading(over: Partial<Reading> = {}): Reading {
  return {
    share_id: 'abcd1234',
    tier: { index: 3, name: 'DIAMOND', title: '두뇌 풀가동' },
    score: 6,
    topic: 'love',
    topic_name: '연애 랭크전',
    card: { id: 3, name: '여황제', reversed: false, keywords: '풍요, 양육, 감성' },
    base_reading: '여황제(정방향)가 나왔다. 기본 해석 문장입니다.',
    master: '전략적 해석을 해도 되겠어.',
    quest: '새로운 모임이나 활동 한 가지 찾아보기',
    ai_status: 'idle',
    ai_type: null,
    request_id: null,
    error_message: null,
    ai_result: null,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    ...over,
  };
}

export function installFakeServer(opts: FakeOptions = {}) {
  const completeAfter = opts.completeAfterPolls ?? 2;
  const calls: { method: string; path: string; body: any }[] = [];
  let answered = 0;
  let status: AiStatus = 'idle';
  let aiType: AiType | null = null;
  let polls = 0;
  let requests = 0;
  let requestId: string | null = null;
  let failThisRun = false;
  const reading = makeReading();

  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const err = (status: number, code: string, message: string) => json(status, { error: { code, message } });

  const handler = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const path = url.pathname;
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method, path, body });

    if (path === '/quiz/start') {
      answered = 0;
      return json(200, { sid: 'sid-1', i: 0, total: 10, q: '왕이 넘어지면?', choices: ['킹다운', '킹콩', '킹크랩', '킹슬레이어'], limit_ms: 30_000 });
    }
    if (path === '/quiz/answer') {
      if (opts.expireSession) return err(410, 'session_expired', '세션이 만료되었습니다. 처음부터 다시 시작해 주세요.');
      answered += 1;
      const done = answered === 10;
      return json(200, {
        correct: true, timed_out: false, answer: body.choice ?? 0, explain: '해설입니다.', done,
        ...(done ? { result: { score: 6, tier: 3, name: 'DIAMOND', title: '두뇌 풀가동', msg: '전략적 해석을 해도 되겠어.' } } : {}),
      });
    }
    if (path === '/quiz/next') return json(200, { i: answered, total: 10, q: `문제 ${answered + 1}`, choices: ['가', '나', '다', '라'], limit_ms: 30_000 });
    if (path === '/reading/draw') {
      return json(200, {
        count: 9, topic: body.topic, topic_name: '연애 랭크전',
        character: { name: '루나', title: '달빛 연애 점술가', accent: '#e79bc0', intro: ['어서 와.', '카드한테 물어보자.'], image: '/characters/love.jpg' },
      });
    }
    if (path === '/reading/pick') return json(201, reading);
    if (path === '/gemini-readings' || path === '/nova-readings') {
      if (opts.rejectRequest) return err(502, 'dispatch_failed', 'AI 해석 요청을 전달하지 못했습니다. 잠시 후 다시 시도해 주세요.');
      if (status === 'pending' || status === 'processing') return err(409, 'analysis_in_progress', '이미 AI 해석이 진행 중입니다.');
      requests += 1;
      aiType = path === '/gemini-readings' ? 'gemini' : 'nova';
      status = 'pending';
      polls = 0;
      requestId = `00000000-0000-4000-8000-00000000000${requests}`;
      failThisRun = !!opts.failFirst && requests === 1;
      return json(202, { share_id: reading.share_id, request_id: requestId, ai_type: aiType, ai_status: 'pending', status_url: `/readings/${reading.share_id}/status` });
    }
    if (path === `/readings/${reading.share_id}/status`) {
      polls += 1;
      if (status === 'pending' || status === 'processing') {
        if (polls >= completeAfter) status = failThisRun ? 'failed' : 'completed';
        else status = 'processing';
      }
      return json(200, {
        share_id: reading.share_id, ai_status: status, ai_type: aiType, request_id: requestId,
        error_message: status === 'failed' ? 'Mock AI 실패' : null,
        ai_result: status === 'completed' ? AI_RESULT : null,
        updated_at: '2026-01-01T00:00:01.000Z',
      });
    }
    if (path === `/readings/${reading.share_id}`) return json(200, { ...reading, ai_status: status, ai_type: aiType, ai_result: status === 'completed' ? AI_RESULT : null });
    if (path.startsWith('/readings/')) return err(404, 'not_found', '존재하지 않는 결과입니다.');
    return err(404, 'not_found', '없는 경로입니다.');
  };

  const fetchMock = vi.fn(handler);
  vi.stubGlobal('fetch', fetchMock);
  return {
    calls,
    fetchMock,
    count: (path: string) => calls.filter((c) => c.path === path).length,
    setStatus(s: AiStatus, t: AiType | null = null) {
      status = s;
      aiType = t;
    },
  };
}
