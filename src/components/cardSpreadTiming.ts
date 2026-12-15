/** 카드 섞기와 펼치기 모션의 길이(밀리초). 화면 모션과 동작 가능 시점이 같은 값을 쓴다. */

/** 덱을 섞는 시간 */
export const SHUFFLE_MS = 1700
/** 카드 한 장이 제자리로 펼쳐지는 시간 */
export const SPREAD_CARD_MS = 620
/** 카드마다 펼치기가 시작되는 간격 */
export const SPREAD_STAGGER_MS = 32
/** 섞는 동안 덱으로 보여 주는 카드 장수 */
export const DECK_CARDS = 9

/** 펼치기 전체에 걸리는 시간 */
export function spreadTotalMs(count: number): number {
  return Math.max(0, count - 1) * SPREAD_STAGGER_MS + SPREAD_CARD_MS
}
