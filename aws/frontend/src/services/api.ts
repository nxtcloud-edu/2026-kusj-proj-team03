// Express REST API 클라이언트. DB 비밀번호나 AI API Key는 프론트에 두지 않는다.
import type { AiType, AnalysisAccepted, AnalysisStatus, DrawInfo, QuizAnswer, QuizQuestion, Reading } from '../types';

const BASE = (import.meta.env.VITE_SERVER_URL ?? '').replace(/\/+$/, '');

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code = 'error',
  ) {
    super(message);
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      ...init,
      headers: { ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...init.headers },
    });
  } catch {
    throw new ApiError(0, '서버에 연결할 수 없습니다. 네트워크 상태를 확인해 주세요.', 'network');
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const err = body?.error;
    throw new ApiError(res.status, err?.message ?? `요청에 실패했습니다(HTTP ${res.status}).`, err?.code);
  }
  return body as T;
}

const post = <T>(path: string, body: unknown) => request<T>(path, { method: 'POST', body: JSON.stringify(body) });

export type ClassicCard = Reading['card'] & { position: string; symbol: string };
export const api = {
  classic: (spread: 'one' | 'three') => request<ClassicCard[]>('/draw?spread=' + spread),
  saveClassic: (cards: ClassicCard[], question: string) => post<{sid:string;reading:Reading}>('/classic', { cards, question }),
  health: () => request<{ status: string }>('/health'),
  quizStart: () => post<QuizQuestion & { sid: string }>('/quiz/start', {}),
  quizAnswer: (sid: string, choice: number | null) => post<QuizAnswer>('/quiz/answer', { sid, choice }),
  quizNext: (sid: string) => post<QuizQuestion>('/quiz/next', { sid }),
  draw: (sid: string, topic: string) => post<DrawInfo>('/reading/draw', { sid, topic }),
  pick: (sid: string, pick: number) => post<Reading>('/reading/pick', { sid, pick }),
  getReading: (shareId: string) => request<Reading>(`/readings/${encodeURIComponent(shareId)}`),
  requestAnalysis: (ai: AiType, shareId: string, sid: string) =>
    post<AnalysisAccepted>(ai === 'gemini' ? '/gemini-readings' : '/nova-readings', { shareId, sid }),
  getStatus: (shareId: string, sid?: string) => request<AnalysisStatus>('/readings/' + encodeURIComponent(shareId) + '/status',
    sid ? { headers: { 'X-Reading-Session': sid } } : {}),
};
