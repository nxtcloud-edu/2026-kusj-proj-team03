import { FORTUNE, FORTUNE_CATEGORIES } from '../../backend/shared/tarot/fortune'
import type { FortuneCategory } from '../../backend/shared/tarot/fortune'
import { MAJOR_ARCANA } from '../../backend/shared/tarot/majorArcana'
import type { MajorArcanaCard } from '../../backend/shared/tarot/majorArcana'

export type FortuneDraw = { category: FortuneCategory; card: MajorArcanaCard; text: string }

export function isFortuneCategory(v: unknown): v is FortuneCategory {
  return typeof v === 'string' && (FORTUNE_CATEGORIES as readonly string[]).includes(v)
}

/** 0 이상 `count` 미만의 정수를 균등하게 뽑는다(치우침 없는 거부 표집). */
export function randomIndex(count: number, random: () => number = () => crypto.getRandomValues(new Uint32Array(1))[0]): number {
  if (!Number.isInteger(count) || count < 1 || count > 0x100000000) throw new Error('invalid count')
  const limit = Math.floor(0x100000000 / count) * count
  for (;;) {
    const v = random()
    if (v < limit) return v % count
  }
}

/** 분야를 정하고 카드 한 장을 무작위로 뽑는다. 같은 분야를 다시 뽑으면 다른 카드가 나올 수 있다. */
export function drawFortune(category: FortuneCategory, pick: (count: number) => number = randomIndex): FortuneDraw {
  if (!isFortuneCategory(category)) throw new Error('invalid category')
  const card = MAJOR_ARCANA[pick(MAJOR_ARCANA.length)]
  return { category, card, text: FORTUNE[card.id][category] }
}
