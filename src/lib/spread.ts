import { MAJOR_ARCANA } from '../../backend/shared/tarot/majorArcana'
import type { CardId } from '../../backend/shared/tarot/majorArcana'
import { randomIndex } from './random'

/**
 * 22장을 무작위 순서로 섞는다(Fisher-Yates). 화면은 이 순서대로 뒷면 카드를 펼치고,
 * 사용자가 고른 자리의 카드가 결과가 된다. 같은 순서가 반복되지 않도록 펼칠 때마다 새로 섞는다.
 * `pick(n)`은 0 이상 n 미만의 정수를 돌려주는 함수이며 테스트에서 바꿔 끼운다.
 */
export function shuffleCards(pick: (count: number) => number = randomIndex): CardId[] {
  const order = MAJOR_ARCANA.map((c) => c.id)
  for (let i = order.length - 1; i > 0; i--) {
    const j = pick(i + 1)
    if (!Number.isInteger(j) || j < 0 || j > i) throw new Error('invalid pick')
    ;[order[i], order[j]] = [order[j], order[i]]
  }
  return order
}
