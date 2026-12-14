import { describe, expect, it } from 'vitest'
import { MAJOR_ARCANA } from '../../../backend/shared/tarot/majorArcana'
import { ARCHETYPE_QUESTIONS } from '../../data/archetypeQuestions'
import { isCompleteAnswers, pickArchetype, scoreAnswers } from '../../lib/archetype'

function allAnswerSets(): number[][] {
  let sets: number[][] = [[]]
  for (const q of ARCHETYPE_QUESTIONS) sets = sets.flatMap((s) => q.options.map((_, i) => [...s, i]))
  return sets
}

describe('아키타입 질문 데이터', () => {
  it('질문마다 선택지가 4개이고 카드는 0..21, 중복 없이 5개 이상 연결된다', () => {
    expect(ARCHETYPE_QUESTIONS.length).toBeGreaterThanOrEqual(5)
    for (const q of ARCHETYPE_QUESTIONS) {
      expect(q.prompt.trim()).not.toBe('')
      expect(q.options).toHaveLength(4)
      for (const o of q.options) {
        expect(o.label.trim()).not.toBe('')
        expect(o.cards.length).toBeGreaterThanOrEqual(5)
        expect(new Set(o.cards).size).toBe(o.cards.length)
        for (const c of o.cards) expect(MAJOR_ARCANA.some((m) => m.id === c)).toBe(true)
      }
    }
    expect(new Set(ARCHETYPE_QUESTIONS.map((q) => q.id)).size).toBe(ARCHETYPE_QUESTIONS.length)
  })
})

describe('pickArchetype', () => {
  it('같은 답이면 항상 같은 카드다', () => {
    const answers = [0, 1, 2, 3, 0, 1, 2]
    expect(pickArchetype(answers)).toBe(pickArchetype([...answers]))
  })

  it('불완전하거나 범위 밖의 답은 거부한다', () => {
    expect(isCompleteAnswers([0, 1])).toBe(false)
    expect(isCompleteAnswers([0, 0, 0, 0, 0, 0, 4])).toBe(false)
    expect(isCompleteAnswers([0, 0, 0, 0, 0, 0, -1])).toBe(false)
    expect(isCompleteAnswers([0, 0, 0, 0, 0, 0, 1.5])).toBe(false)
    expect(() => pickArchetype([0, 1])).toThrow()
  })

  it('점수는 카드 22장 모두에 대해 0 이상 1 이하의 유한한 값이다', () => {
    for (const answers of [[0, 0, 0, 0, 0, 0, 0], [3, 3, 3, 3, 3, 3, 3], [0, 1, 2, 3, 0, 1, 2]]) {
      const scores = scoreAnswers(answers)
      expect(scores).toHaveLength(22)
      for (const s of scores) {
        expect(Number.isFinite(s)).toBe(true)
        expect(s).toBeGreaterThanOrEqual(0)
        expect(s).toBeLessThanOrEqual(1)
      }
    }
  })

  it('모든 답 조합에서 결과가 0..21이고 22장이 모두 나올 수 있다', () => {
    const counts = new Array<number>(22).fill(0)
    for (const answers of allAnswerSets()) counts[pickArchetype(answers)] += 1
    expect(counts.every((n) => n > 0), `도달하지 못하는 카드: ${counts.flatMap((n, i) => (n === 0 ? [i] : []))}`).toBe(true)
    expect(counts.reduce((a, b) => a + b, 0)).toBe(4 ** ARCHETYPE_QUESTIONS.length)
  })

  it('결과가 한쪽으로 쏠리지 않는다(가장 많은 카드 12% 미만, 가장 적은 카드 0.5% 초과)', () => {
    const counts = new Array<number>(22).fill(0)
    const sets = allAnswerSets()
    for (const answers of sets) counts[pickArchetype(answers)] += 1
    expect(Math.max(...counts) / sets.length).toBeLessThan(0.12)
    expect(Math.min(...counts) / sets.length).toBeGreaterThan(0.005)
  })
})
