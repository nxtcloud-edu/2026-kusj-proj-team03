import { FORTUNE, FORTUNE_CATEGORIES } from '../../backend/shared/tarot/fortune'
import type { FortuneCategory } from '../../backend/shared/tarot/fortune'
import { MAJOR_ARCANA } from '../../backend/shared/tarot/majorArcana'
import type { MajorArcanaCard } from '../../backend/shared/tarot/majorArcana'

export type FortuneDraw = { category: FortuneCategory; card: MajorArcanaCard; text: string }

export function isFortuneCategory(v: unknown): v is FortuneCategory {
  return typeof v === 'string' && (FORTUNE_CATEGORIES as readonly string[]).includes(v)
}

/** 사용자가 고른 카드와 분야로 해석을 만든다. */
export function readFortune(category: FortuneCategory, cardId: number): FortuneDraw {
  if (!isFortuneCategory(category)) throw new Error('invalid category')
  const card = MAJOR_ARCANA.find((c) => c.id === cardId)
  if (!card) throw new Error('invalid card')
  return { category, card, text: FORTUNE[card.id][category] }
}
