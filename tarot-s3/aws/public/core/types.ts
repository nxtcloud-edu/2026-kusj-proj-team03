import type { TOPICS, characterPublic } from './rules.js';

export type Topic = keyof typeof TOPICS;
export type QuizQuestion = {
  q: string;
  choices: string[];
  limit_ms: number;
  i: number;
  total: number;
};
export type QuizAnswer = {
  answer: number;
  explain: string;
  correct: boolean;
  timed_out: boolean;
  done: boolean;
  result?: { score: number; tier: number; name: string; title: string; msg: string };
};
export type DrawInfo = {
  count: number;
  topic: Topic;
  topic_name: string;
  character: ReturnType<typeof characterPublic>;
};
export type Reading = {
  share_id: string;
  topic: Topic;
  topic_name: string;
  tier: { index: number; name: string; title: string };
  score: number;
  card: { id: number; name: string; reversed: boolean; keywords: string };
  base_reading: string;
  master: string;
  quest: string;
  created_at: string;
  updated_at: string;
  ai_status: 'idle';
  ai_type: null;
  ai_result: null;
  request_id: null;
  error_message: null;
};
