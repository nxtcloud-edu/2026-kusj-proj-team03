import { classicInput } from './classic.js';
import { randomInt, randomUUID } from 'node:crypto';
import type { PoolConnection } from 'mysql2/promise';
import type { AiType, ReadingRow, ReadingsRepository } from '../database/readingsRepository.js';
import { SessionExpired, type QuizState, type SessionsRepository } from '../database/sessionsRepository.js';
import { HttpError } from '../errors.js';
import { logger } from '../logger.js';
import {
  DECK,
  DRAW_COUNT,
  GRACE_MS,
  LIMIT_MS,
  QUESTIONS,
  TIERS,
  TOPICS,
  cardKeywords,
  characterPublic,
  fallbackReading,
  isTopic,
  masterLine,
  questFor,
  tierIndex,
  type Topic,
} from '../tarot.js';
import type { LambdaInvoker } from './lambdaInvoker.js';

/** 공통 AI 해석 규격(lambda/shared/reading-schema.json). 모델이 바뀌어도 이 모양만 지키면 프런트는 그대로다. */
export interface AiResult {
  version: 1;
  reading: string;
  advice: string;
  keywords: string[];
  model: string;
}

export function parseAiNote(aiNote: string | null): AiResult | null {
  if (!aiNote) return null;
  try {
    const v = JSON.parse(aiNote);
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      return {
        version: 1,
        reading: typeof v.reading === 'string' ? v.reading : '',
        advice: typeof v.advice === 'string' ? v.advice : '',
        keywords: Array.isArray(v.keywords) ? v.keywords.filter((k: unknown): k is string => typeof k === 'string') : [],
        model: typeof v.model === 'string' ? v.model : '',
      };
    }
  } catch {
    /* 일반 텍스트로 저장된 결과 */
  }
  return { version: 1, reading: aiNote, advice: '', keywords: [], model: 'legacy' };
}

export function toDto(r: ReadingRow) {
  const tier = TIERS[r.tier] ?? TIERS[0]!;
  const topic = isTopic(r.topic) ? r.topic : 'daily';
  return {
    share_id: r.share_id,
    tier: { index: r.tier, name: tier.name, title: tier.title },
    score: r.score,
    topic,
    topic_name: TOPICS[topic].name,
    card: { id: r.card_id, name: r.card_name, reversed: !!r.reversed, keywords: r.card_keywords },
    base_reading: r.base_reading,
    master: masterLine(r.tier),
    quest: questFor(topic, r.card_id),
    ai_status: r.ai_status,
    ai_type: r.ai_type,
    request_id: r.request_id,
    error_message: r.error_message,
    ai_result: r.ai_status === 'completed' ? parseAiNote(r.ai_note) : null,
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}

const shuffle = <T>(arr: T[]): T[] => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
};

const questionPayload = (s: QuizState) => {
  const q = s.questions[s.i]!;
  return { i: s.i, total: s.questions.length, q: q.q, choices: q.choices, limit_ms: LIMIT_MS };
};

export class TarotService {
  constructor(
    private readonly readings: ReadingsRepository,
    private readonly sessions: SessionsRepository,
    private readonly invoker: LambdaInvoker,
    private readonly opts: { staleSeconds: number; sessionTtlSeconds: number },
  ) {}

  /** 세션 잠금 + 만료를 410으로 변환한다. 프런트는 410을 보고 처음부터 다시 시작하게 한다. */
  private async session<T>(sid: string, fn: (s: QuizState, conn: PoolConnection) => Promise<T> | T): Promise<T> {
    try {
      return await this.sessions.withSession(sid, fn);
    } catch (e) {
      if (e instanceof SessionExpired) throw new HttpError(410, '세션이 만료되었습니다. 처음부터 다시 시작해 주세요.', 'session_expired');
      throw e;
    }
  }

  // ---------------------------------------------------------------- 배치고사
  async quizStart() {
    const questions = QUESTIONS.map((q) => {
      const order = shuffle(q.choices.map((_, k) => k));
      return { q: q.q, choices: order.map((k) => q.choices[k]!), answer: order.indexOf(q.answer), explain: q.explain };
    });
    const state: QuizState = { questions, i: 0, score: 0, awaiting: false, done: false, servedAt: Date.now(), tier: null, topic: null, draw: null, picked: false };
    const sid = await this.sessions.create(state, this.opts.sessionTtlSeconds);
    return { sid, ...questionPayload(state) };
  }

  quizAnswer(sid: string, choice: number | null) {
    return this.session(sid, (s) => {
      if (s.done || s.awaiting) throw new HttpError(409, '이미 답한 문제입니다.', 'already_answered');
      const q = s.questions[s.i]!;
      const elapsed = Date.now() - s.servedAt;
      const timedOut = choice === null || elapsed > LIMIT_MS + GRACE_MS;
      const correct = !timedOut && choice === q.answer;
      if (correct) s.score += 1;
      s.awaiting = true;
      const out: Record<string, unknown> = { correct, timed_out: timedOut, answer: q.answer, explain: q.explain, done: s.i === s.questions.length - 1 };
      if (out.done) {
        s.done = true;
        s.tier = tierIndex(s.score);
        const t = TIERS[s.tier]!;
        out.result = { score: s.score, tier: s.tier, name: t.name, title: t.title, msg: t.msg };
      }
      return out;
    });
  }

  quizNext(sid: string) {
    return this.session(sid, (s) => {
      if (s.done || !s.awaiting) throw new HttpError(409, '다음 문제를 받을 수 없는 상태입니다.', 'invalid_state');
      s.i += 1;
      s.awaiting = false;
      s.servedAt = Date.now();
      return questionPayload(s);
    });
  }

  // ---------------------------------------------------------------- 리딩
  readingDraw(sid: string, topic: string) {
    return this.session(sid, (s) => {
      if (!s.done) throw new HttpError(409, '배치고사를 먼저 끝내 주세요.', 'quiz_not_done');
      if (!isTopic(topic)) throw new HttpError(400, '알 수 없는 주제입니다.', 'invalid_topic');
      s.topic = topic;
      s.draw = shuffle(DECK).slice(0, DRAW_COUNT).map((c) => ({ id: c.id, rev: randomInt(2) === 1 }));
      s.picked = false;
      return { count: DRAW_COUNT, topic, topic_name: TOPICS[topic].name, character: characterPublic(topic) };
    });
  }

  /** 카드를 고르면 기본 해석과 함께 리딩을 저장한다. AI 해석은 별도 요청(/gemini-readings, /nova-readings)이다. */
  readingPick(sid: string, pick: number) {
    return this.session(sid, async (s, conn) => {
      if (!s.draw || s.picked || s.tier === null || !s.topic) throw new HttpError(409, '카드를 먼저 뽑아 주세요.', 'invalid_state');
      const chosen = s.draw[pick];
      if (!chosen) throw new HttpError(400, '카드 번호가 올바르지 않습니다.', 'invalid_pick');
      const card = DECK[chosen.id]!;
      const topic = s.topic as Topic;
      const row = await this.readings.create(
        {
          sessionId: sid,
          tier: s.tier,
          score: s.score,
          topic,
          cardId: card.id,
          cardName: card.name,
          cardKeywords: cardKeywords(card, chosen.rev),
          reversed: chosen.rev,
          baseReading: fallbackReading(s.tier, card, chosen.rev, topic),
        },
        conn,
      );
      s.picked = true; // 같은 세션에서 두 번 고르는 것을 막는다(저장과 같은 트랜잭션)
      return toDto(row);
    });
  }

  async createClassic(body: unknown) {
    const classic = classicInput(body);
    const sid = await this.sessions.create({
      classic, questions: [], i: 0, score: 0, awaiting: false, done: true, servedAt: Date.now(),
      tier: null, topic: 'classic', draw: null, picked: true,
    }, this.opts.sessionTtlSeconds);
    const card = classic.cards[0]!;
    const row = await this.readings.create({ sessionId: sid, tier: 0, score: 0, topic: 'classic',
      cardId: card.id, cardName: card.name, reversed: card.reversed, cardKeywords: card.keywords,
      baseReading: classic.cards.map(c => c.position+' · '+c.name+' ('+(c.reversed ? '역방향' : '정방향')+') — '+c.keywords).join('\n') });
    return { sid, cards: classic.cards, reading: { ...toDto(row), topic_name: '클래식 타로', topic: 'classic', master: '', quest: '' } };
  }

  private async checkPrivate(r: ReadingRow, sid?: string) {
    if (r.topic !== 'classic') return;
    if (!sid || sid !== r.session_id) throw new HttpError(403, '비공개 리딩입니다.', 'forbidden');
    if (!(await this.sessions.isLive(sid))) throw new HttpError(410, '세션이 만료되었습니다.', 'session_expired');
  }

  async getReading(shareId: string, sid?: string) {
    const r = await this.readings.getByShareId(shareId);
    if (!r) throw new HttpError(404, '존재하지 않는 결과입니다.', 'not_found');
    await this.checkPrivate(r, sid);
    return r.topic === 'classic' ? { ...toDto(r), topic: 'classic', topic_name: '클래식 타로', master: '', quest: '' } : toDto(r);
  }

  // ---------------------------------------------------------------- AI 해석
  /** AI 해석 요청. 상태를 pending으로 등록한 뒤 Lambda에 작업을 넘기고 바로 반환한다. */
  async requestAnalysis(aiType: AiType, input: { shareId: string; sid: string }) {
    const reading = await this.readings.getByShareId(input.shareId);
    if (!reading) throw new HttpError(404, '존재하지 않는 결과입니다.', 'not_found');
    // 결과 링크를 아는 사람이 아니라, 리딩을 만든 세션만 AI를 호출할 수 있다(비용 보호).
    if (!reading.session_id || reading.session_id !== input.sid) throw new HttpError(403, '이 결과에 AI 해석을 요청할 권한이 없습니다.', 'forbidden');

    if (!(await this.sessions.isLive(input.sid))) throw new HttpError(410, '세션이 만료되었습니다.', 'session_expired');
    const requestId = randomUUID();
    const marked = await this.readings.markPending(reading.id, aiType, requestId, this.opts.staleSeconds);
    if (marked === 'not_found') throw new HttpError(404, '존재하지 않는 결과입니다.', 'not_found');
    if (marked === 'busy') throw new HttpError(409, '이미 AI 해석이 진행 중입니다. 결과가 나온 뒤 다시 요청해 주세요.', 'analysis_in_progress');

    const fail = (message: string) =>
      this.readings.markFailed(reading.id, requestId, message).catch((e: Error) => logger.error('mark_failed_error', { readingId: reading.id, error: e.name }));
    try {
      await this.invoker.dispatch({ readingId: reading.id, requestId, aiType }, (m) => void fail(m));
    } catch (err) {
      // 기본 해석은 그대로 두고 상태만 실패로 남긴다.
      logger.error('lambda_dispatch_failed', { readingId: reading.id, requestId, aiType, error: (err as Error).name });
      await fail('AI 해석 요청을 전달하지 못했습니다. 잠시 후 다시 시도해 주세요.');
      throw new HttpError(502, 'AI 해석 요청을 전달하지 못했습니다. 잠시 후 다시 시도해 주세요.', 'dispatch_failed');
    }
    logger.info('analysis_requested', { readingId: reading.id, requestId, aiType });
    return { share_id: reading.share_id, request_id: requestId, ai_type: aiType, ai_status: 'pending' as const, status_url: `/readings/${reading.share_id}/status` };
  }

  async status(shareId: string, sid?: string) {
    const r0 = await this.readings.getByShareId(shareId);
    if (!r0) throw new HttpError(404, '존재하지 않는 결과입니다.', 'not_found');
    await this.checkPrivate(r0, sid);
    await this.readings.expireStale(r0.id, this.opts.staleSeconds);
    const r = (await this.readings.getById(r0.id))!;
    return {
      share_id: r.share_id,
      ai_status: r.ai_status,
      ai_type: r.ai_type,
      request_id: r.request_id,
      error_message: r.error_message,
      ai_result: r.ai_status === 'completed' ? parseAiNote(r.ai_note) : null,
      updated_at: r.updated_at,
    };
  }
}
