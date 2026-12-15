export type AiType = 'gemini' | 'nova';
export type AiStatus = 'idle' | 'pending' | 'processing' | 'completed' | 'failed';
export type Topic = 'love' | 'money' | 'career' | 'daily';

/** 공통 AI 해석 규격(lambda/shared/reading-schema.json). 모델이 달라도 모양은 같다. */
export interface AiResult {
  version: 1;
  reading: string;
  advice: string;
  keywords: string[];
  model: string;
}

export interface Reading {
  share_id: string;
  tier: { index: number; name: string; title: string };
  score: number;
  topic: Topic | 'classic';
  topic_name: string;
  card: { id: number; name: string; reversed: boolean; keywords: string };
  base_reading: string;
  master: string;
  quest: string;
  ai_status: AiStatus;
  ai_type: AiType | null;
  request_id: string | null;
  error_message: string | null;
  ai_result: AiResult | null;
  created_at: string;
  updated_at: string;
}

export interface AnalysisAccepted {
  share_id: string;
  request_id: string;
  ai_type: AiType;
  ai_status: 'pending';
  status_url: string;
}

export interface AnalysisStatus {
  share_id: string;
  ai_status: AiStatus;
  ai_type: AiType | null;
  request_id: string | null;
  error_message: string | null;
  ai_result: AiResult | null;
  updated_at: string;
}

export interface QuizQuestion {
  i: number;
  total: number;
  q: string;
  choices: string[];
  limit_ms: number;
}

export interface QuizAnswer {
  correct: boolean;
  timed_out: boolean;
  answer: number;
  explain: string;
  done: boolean;
  result?: { score: number; tier: number; name: string; title: string; msg: string };
}

export interface Character {
  name: string;
  title: string;
  accent: string;
  intro: string[];
  image: string;
}

export interface DrawInfo {
  count: number;
  topic: Topic;
  topic_name: string;
  character: Character;
}

export const isActive = (s: AiStatus) => s === 'pending' || s === 'processing';
