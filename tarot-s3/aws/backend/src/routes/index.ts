import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { tarotController } from '../controllers/tarotController.js';

type Controller = ReturnType<typeof tarotController>;

export function buildRouter(c: Controller, opts: { aiRateLimitPerMinute: number }): Router {
  const r = Router();
  // AI 요청은 비용이 들기 때문에 IP당 분당 횟수를 제한한다.
  const aiLimiter = rateLimit({
    windowMs: 60_000,
    limit: opts.aiRateLimitPerMinute,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: { code: 'rate_limited', message: 'AI 해석 요청이 너무 많습니다. 1분 뒤 다시 시도해 주세요.' } },
  });

  r.get('/health', c.health);
  r.get('/config', c.config);

  const sessionLimiter = rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: 'draft-8', legacyHeaders: false,
    message: { error: { code: 'rate_limited', message: '새 리딩 요청이 많습니다. 1분 뒤 다시 시도해 주세요.' } } });
  r.get('/draw', c.classicDraw);
  r.post('/classic', sessionLimiter, c.classicSave);
  r.post('/interpret', aiLimiter, c.interpret);
  r.post('/quiz/start', sessionLimiter, c.quizStart);
  r.post('/quiz/answer', c.quizAnswer);
  r.post('/quiz/next', c.quizNext);

  r.post('/reading/draw', c.readingDraw);
  r.post('/reading/pick', c.readingPick);

  r.get('/readings/:shareId', c.getReading);
  r.get('/share/:shareId', c.getReading); // 기존 tarot의 /api/share/{id} 호환 경로
  r.get('/readings/:shareId/status', c.status);
  r.post('/gemini-readings', aiLimiter, c.gemini);
  r.post('/nova-readings', aiLimiter, c.nova);
  return r;
}
