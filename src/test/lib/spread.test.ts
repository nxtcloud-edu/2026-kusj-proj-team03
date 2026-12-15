import { describe, expect, it } from 'vitest'
import { randomIndex } from '../../lib/random'
import { shuffleCards } from '../../lib/spread'
import { readFortune } from '../../lib/fortune'
import { FORTUNE, FORTUNE_CATEGORIES } from '../../../backend/shared/tarot/fortune'
import { MAJOR_ARCANA } from '../../../backend/shared/tarot/majorArcana'

describe('shuffleCards', () => {
  it('항상 0..21을 한 번씩 담은 22장의 순열이다', () => {
    for (let i = 0; i < 200; i++) {
      const order = shuffleCards()
      expect(order).toHaveLength(22)
      expect([...order].sort((a, b) => a - b)).toEqual(MAJOR_ARCANA.map((c) => c.id))
    }
  })

  it('어떤 난수열이 와도 순열이다(무작위 난수열 500번)', () => {
    for (let t = 0; t < 500; t++) {
      const seq = Array.from({ length: 21 }, () => Math.floor(Math.random() * 1_000_000))
      let k = 0
      const order = shuffleCards((n) => seq[k++] % n)
      expect([...order].sort((a, b) => a - b)).toEqual(MAJOR_ARCANA.map((c) => c.id))
    }
  })

  it('주입한 난수에 대해 결정적이고, 항상 0을 고르면 알려진 순서가 나온다', () => {
    expect(shuffleCards(() => 0)).toEqual(shuffleCards(() => 0))
    // i=21..1에서 매번 0번과 맞바꾼다
    const expected = Array.from({ length: 22 }, (_, i) => i)
    for (let i = 21; i > 0; i--) [expected[i], expected[0]] = [expected[0], expected[i]]
    expect(shuffleCards(() => 0)).toEqual(expected)
  })

  it('범위를 벗어난 난수는 거부한다', () => {
    expect(() => shuffleCards(() => 99)).toThrow()
    expect(() => shuffleCards(() => -1)).toThrow()
    expect(() => shuffleCards(() => 0.5)).toThrow()
  })

  it('실제 난수로 섞으면 순서가 매번 달라지고 모든 카드가 모든 자리에 올 수 있다(통계 점검)', () => {
    const seen = new Set<string>()
    const firstSlot = new Set<number>()
    for (let i = 0; i < 300; i++) {
      const o = shuffleCards()
      seen.add(o.join(','))
      firstSlot.add(o[0])
    }
    expect(seen.size).toBe(300)
    expect(firstSlot.size).toBeGreaterThanOrEqual(18)
  })
})

describe('randomIndex', () => {
  it('범위 안의 정수만 돌려주고 치우친 값(거부 구간)은 다시 뽑는다', () => {
    const seq = [0xffffffff, 0xfffffffe, 5]
    expect(randomIndex(22, () => seq.shift() as number)).toBe(5 % 22)
    for (let i = 0; i < 200; i++) {
      const v = randomIndex(22)
      expect(Number.isInteger(v) && v >= 0 && v < 22).toBe(true)
    }
    expect(() => randomIndex(0)).toThrow()
    expect(() => randomIndex(1.5)).toThrow()
  })

  it('22개 값을 모두 낼 수 있다', () => {
    const seen = new Set<number>()
    for (let i = 0; i < 22; i++) seen.add(randomIndex(22, () => i))
    expect(seen.size).toBe(22)
  })
})

describe('readFortune', () => {
  it('고른 카드와 분야의 해석을 그대로 돌려준다(22장 x 5분야)', () => {
    for (const card of MAJOR_ARCANA) {
      for (const c of FORTUNE_CATEGORIES) {
        const d = readFortune(c, card.id)
        expect(d.card).toBe(card)
        expect(d.category).toBe(c)
        expect(d.text).toBe(FORTUNE[card.id][c])
      }
    }
  })

  it('없는 분야나 카드는 거부한다', () => {
    expect(() => readFortune('없는운' as never, 1)).toThrow()
    expect(() => readFortune('연애운', 22)).toThrow()
    expect(() => readFortune('연애운', -1)).toThrow()
  })
})
