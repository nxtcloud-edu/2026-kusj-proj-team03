import { randomUUID, timingSafeEqual } from 'node:crypto';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import type { AppConfig } from './config.js';
import { tarotController } from './controllers/tarotController.js';
import type { ReadingsRepository } from './database/readingsRepository.js';
import type { SessionsRepository } from './database/sessionsRepository.js';
import { HttpError } from './errors.js';
import { logger } from './logger.js';
import { buildRouter } from './routes/index.js';
import type { LambdaInvoker } from './services/lambdaInvoker.js';
import { TarotService } from './services/tarotService.js';

export interface AppDeps {
  config: AppConfig;
  readings: ReadingsRepository;
  sessions: SessionsRepository;
  invoker: LambdaInvoker;
}

const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export function createApp({ config, readings, sessions, invoker }: AppDeps) {
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy > 0) app.set('trust proxy', config.trustProxy); // CloudFront 뒤에서 실제 클라이언트 IP 사용
  app.use(helmet());
  app.use(express.json({ limit: '10kb' }));

  // 요청 로그 + 요청 ID. 헬스체크 성공 로그는 생략한다.
  app.use((req, res, next) => {
    const id = (req.get('x-amz-cf-id') || randomUUID()).slice(0, 64);
    res.set('x-request-id', id);
    const start = process.hrtime.bigint();
    res.on('finish', () => {
      if ((req.path === '/health' || req.path === '/api/health') && res.statusCode === 200) return;
      logger.info('http', { id, method: req.method, path: req.path, status: res.statusCode, ms: Number(process.hrtime.bigint() - start) / 1e6, ip: req.ip });
    });
    next();
  });

  // CloudFront를 거치지 않은 직접 접근 차단(CloudFront가 비밀 헤더를 붙인다). /health는 내부 점검용으로 허용.
  if (config.originVerifySecret) {
    const secret = config.originVerifySecret;
    app.use((req, _res, next) => {
      if (req.path === '/health' || req.path === '/api/health') return next();
      const got = req.get('x-origin-verify') ?? '';
      if (!safeEqual(got, secret)) return next(new HttpError(403, '허용되지 않은 접근입니다.', 'forbidden'));
      next();
    });
  }

  // 같은 출처(CloudFront)로 오면 CORS가 필요 없고, 다른 출처는 허용 목록만 통과한다.
  app.use(
    cors({
      origin: (origin, cb) => cb(null, !origin || config.corsOrigins.includes(origin)),
      methods: ['GET', 'POST'],
      allowedHeaders: ['Content-Type', 'X-Reading-Session'],
      maxAge: 600,
    }),
  );

  const service = new TarotService(readings, sessions, invoker, { staleSeconds: config.ai.staleSeconds, sessionTtlSeconds: config.sessionTtlSeconds });
  const router = buildRouter(tarotController(service, readings), { aiRateLimitPerMinute: config.ai.rateLimitPerMinute });
  app.use('/api', router); // CloudFront의 /api/* 경로
  app.use(router); // 직접 호출(/readings 등)

  app.use((_req, _res, next) => next(new HttpError(404, '없는 경로입니다.', 'not_found')));
  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: { code: err.code, message: err.message } });
      return;
    }
    const e = err as { type?: string; status?: number; message?: string };
    if (e?.type === 'entity.parse.failed') {
      res.status(400).json({ error: { code: 'invalid_json', message: '요청 본문이 올바른 JSON이 아닙니다.' } });
      return;
    }
    if (e?.type === 'entity.too.large') {
      res.status(413).json({ error: { code: 'too_large', message: '요청 본문이 너무 큽니다.' } });
      return;
    }
    logger.error('unhandled_error', { path: req.path, error: (err as Error)?.name });
    res.status(500).json({ error: { code: 'internal', message: '서버 오류가 발생했습니다.' } });
  });
  return app;
}
