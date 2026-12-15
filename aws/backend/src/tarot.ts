// 타로 도메인 데이터와 규칙. 데이터는 scripts/export-tarot-data.py 가 기존 tarot 프로젝트에서 내보낸 JSON이다.
import data from './data/tarot-data.json' with { type: 'json' };

export interface Card {
  id: number;
  name: string;
  symbol: string;
  upright: string;
  reversed: string;
}
export interface QuizQuestion {
  q: string;
  choices: string[];
  answer: number;
  explain: string;
}
export type Topic = 'love' | 'money' | 'career' | 'daily';

export const DECK: Card[] = data.cards;
export const TIERS = data.tiers;
export const TOPICS = data.topics as Record<Topic, { name: string; domain: string }>;
export const QUESTIONS: QuizQuestion[] = data.quiz.questions;
export const LIMIT_MS: number = data.quiz.limitMs;
export const GRACE_MS: number = data.quiz.graceMs;
export const DRAW_COUNT = 9; // 리딩에서 펼쳐 보여 줄 카드 수(이 중 한 장을 고른다)

export const isTopic = (v: unknown): v is Topic => typeof v === 'string' && Object.hasOwn(TOPICS, v);

export function tierIndex(score: number): number {
  if (score >= 10) return 5;
  if (score >= 8) return 4;
  if (score >= 6) return 3;
  if (score >= 4) return 2;
  if (score >= 2) return 1;
  return 0;
}

/** 프런트에 보낼 캐릭터 정보(프롬프트용 persona 제외). 이미지는 프런트의 /characters/{topic}.jpg */
export function characterPublic(topic: Topic) {
  const c = data.characters[topic];
  return { name: c.name, title: c.title, accent: c.accent, intro: c.intro, image: `/characters/${topic}.jpg` };
}

export const cardKeywords = (card: Card, reversed: boolean) => (reversed ? card.reversed : card.upright);
export const questFor = (topic: Topic, cardId: number) => data.quests[topic][cardId % 3] ?? '';
export const masterLine = (tier: number) => TIERS[tier]?.msg ?? '';

/** AI 없이도 항상 쓸 수 있는 티어별 기본 해석(원본 reading.py의 fallback_reading과 같다). */
export function fallbackReading(tier: number, card: Card, reversed: boolean, topic: Topic): string {
  const name = card.name;
  const d = reversed ? '역방향' : '정방향';
  const kw = cardKeywords(card, reversed).split('(')[0]!.trim();
  const dom = TOPICS[topic].domain;
  const adv = data.advice[topic][reversed ? 1 : 0];
  const frames = [
    `${name}(${d}). 핵심은 '${kw}'. ${adv}`,
    `${name} ${d} 카드야. 쉽게 말하면 '${kw}'. ${dom}에서는 ${adv}`,
    `${name}(${d})는 '${kw}'의 흐름을 말해. ${dom} 쪽에서는 이렇게 해 봐. ${adv}`,
    `${name}(${d})가 나왔다. '${kw}'가 핵심 변수다. ${dom}에서의 전략은 이렇다. ${adv}`,
    `${name}는 ${d}으로 놓였다. 이 배치는 '${kw}'의 맥락을 가리킨다. ${dom}에서 상징을 현실로 옮긴다면, ${adv}`,
    `${name}(${d}). '${kw}'라는 변수를 ${dom}의 의사결정에 대입하라. 불확실성은 남지만 통제 가능한 행동은 분명하다. ${adv}`,
  ];
  return frames[tier] ?? frames[0]!;
}
