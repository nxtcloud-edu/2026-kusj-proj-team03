import { randomInt } from 'node:crypto';
import { HttpError } from '../errors.js';
import { cardKeywords, DECK } from '../tarot.js';

export const spreads = { one: ['오늘의 카드'], three: ['과거', '현재', '미래'] };

export function classicCards(input: unknown) {
  if (!Array.isArray(input) || ![1,3].includes(input.length)) throw new HttpError(400, '카드는 1장 또는 3장만 가능합니다.', 'invalid_spread');
  const positions = input.length === 1 ? spreads.one : spreads.three;
  const seen = new Set<number>();
  return input.map((v, i) => {
    if (!Number.isInteger(v?.id) || !DECK[v.id] || seen.has(v.id) || typeof v.reversed !== 'boolean') {
      throw new HttpError(400, '카드 번호와 방향을 확인하세요.', 'invalid_card');
    }
    seen.add(v.id);
    const card = DECK[v.id]!;
    return { position: positions[i]!, id: card.id, name: card.name, symbol: card.symbol,
      reversed: v.reversed as boolean, keywords: cardKeywords(card, v.reversed) };
  });
}

export function drawClassic(spread: unknown = 'three') {
  if (spread !== 'one' && spread !== 'three') throw new HttpError(400, '알 수 없는 스프레드입니다.', 'invalid_spread');
  const deck = [...DECK];
  return classicCards(spreads[spread].map(() => ({
    id: deck.splice(randomInt(deck.length), 1)[0]!.id, reversed: randomInt(2) === 1,
  })));
}

export function classicInput(body: unknown) {
  const b = (body ?? {}) as Record<string,unknown>;
  const question = b.question ?? '';
  if (typeof question !== 'string' || question.length > 300) throw new HttpError(400, '질문은 300자 이내로 작성해 주세요.', 'invalid_question');
  return { cards: classicCards(b.cards), question: question.trim() };
}
