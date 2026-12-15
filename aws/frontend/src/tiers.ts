import type { Topic } from './types';

export const TIERS = [
  { name: 'BRONZE', title: '튜토리얼 수련생', range: '0–1개', color: '#bd9069' },
  { name: 'SILVER', title: '두뇌 절전모드', range: '2–3개', color: '#b8c2d2' },
  { name: 'GOLD', title: '평범한 지구인', range: '4–5개', color: '#d7b85d' },
  { name: 'DIAMOND', title: '두뇌 풀가동', range: '6–7개', color: '#8fb9ee' },
  { name: 'MASTER', title: '인간 계산기', range: '8–9개', color: '#c1a0ed' },
  { name: 'CHALLENGER', title: '운명을 설계하는 자', range: '10개', color: '#efd48b' },
] as const;

export const TOPIC_NAMES: Record<Topic, string> = {
  love: '연애 랭크전',
  money: '재물 파밍',
  career: '인생 전직 퀘스트',
  daily: '오늘의 일일 퀘스트',
};

export const AI_LABEL = { gemini: 'Google Gemini', nova: 'Amazon Nova' } as const;
