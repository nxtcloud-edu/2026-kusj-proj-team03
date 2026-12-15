import { drawClassic, spreads } from '../services/classic.js';
import { HttpError } from '../errors.js';
import type { Request, Response } from 'express';
import type { ReadingsRepository } from '../database/readingsRepository.js';
import { parseAnalysisBody, parseChoice, parsePick, parseShareId, parseSid, parseTopic } from '../middleware/validate.js';
import type { TarotService } from '../services/tarotService.js';
import { DRAW_COUNT, LIMIT_MS, TIERS, TOPICS } from '../tarot.js';

export function tarotController(service: TarotService, repo: ReadingsRepository) {
  return {
    health: async (_req: Request, res: Response) => {
      try {
        await repo.ping();
        res.json({ status: 'ok', db: 'ok', time: new Date().toISOString() });
      } catch {
        res.status(503).json({ status: 'degraded', db: 'unreachable', time: new Date().toISOString() });
      }
    },
    config: (_req: Request, res: Response) => {
      res.json({
        ai: ['gemini', 'nova'],
        spreads, llm: true,
        draw_count: DRAW_COUNT,
        quiz_limit_ms: LIMIT_MS,
        tiers: TIERS.map(({ name, title, color, range }) => ({ name, title, color, range })),
        topics: Object.fromEntries(Object.entries(TOPICS).map(([k, v]) => [k, v.name])),
      });
    },
    classicDraw: (req: Request, res: Response) => {
      res.set('Cache-Control', 'no-store').json(drawClassic(req.query.spread));
    },
    classicSave: async (req: Request, res: Response) => {
      res.status(201).set('Cache-Control', 'no-store').json(await service.createClassic(req.body));
    },
    interpret: async (req: Request, res: Response) => {
      const model = req.body?.ai_type ?? 'gemini';
      if (model !== 'gemini' && model !== 'nova') throw new HttpError(400, '모델을 선택하세요.', 'invalid_model');
      const { sid, reading } = await service.createClassic(req.body);
      const result = await service.requestAnalysis(model, { sid, shareId: reading.share_id });
      res.status(202).set('Cache-Control','no-store').json({ ...result, sid });
    },
    quizStart: async (_req: Request, res: Response) => {
      res.json(await service.quizStart());
    },
    quizAnswer: async (req: Request, res: Response) => {
      res.json(await service.quizAnswer(parseSid(req.body), parseChoice(req.body)));
    },
    quizNext: async (req: Request, res: Response) => {
      res.json(await service.quizNext(parseSid(req.body)));
    },
    readingDraw: async (req: Request, res: Response) => {
      res.json(await service.readingDraw(parseSid(req.body), parseTopic(req.body)));
    },
    readingPick: async (req: Request, res: Response) => {
      const reading = await service.readingPick(parseSid(req.body), parsePick(req.body));
      res.status(201).location(`/readings/${reading.share_id}`).json(reading);
    },
    getReading: async (req: Request, res: Response) => {
      res.set('Cache-Control','no-store').json(await service.getReading(parseShareId(req.params.shareId), req.get('x-reading-session')));
    },
    status: async (req: Request, res: Response) => {
      res.set('Cache-Control', 'no-store').json(await service.status(parseShareId(req.params.shareId), req.get('x-reading-session')));
    },
    gemini: async (req: Request, res: Response) => {
      res.status(202).json(await service.requestAnalysis('gemini', parseAnalysisBody(req.body)));
    },
    nova: async (req: Request, res: Response) => {
      res.status(202).json(await service.requestAnalysis('nova', parseAnalysisBody(req.body)));
    },
  };
}
