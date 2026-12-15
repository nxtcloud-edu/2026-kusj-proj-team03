import { describe, expect, it } from 'vitest'
import { MAJOR_ARCANA } from '../../../backend/shared/tarot/majorArcana'
import { ARCHETYPE_READINGS } from '../../data/archetypeReadings'

describe('아키타입 카드별 해석', () => {
  it('22장 모두 있고 키가 카드 번호와 같다', () => {
    expect(Object.keys(ARCHETYPE_READINGS).map(Number).sort((a, b) => a - b)).toEqual(MAJOR_ARCANA.map((c) => c.id))
  })

  it.each(MAJOR_ARCANA.map((c) => [c.id, c.name] as const))('%i %s: 다섯 항목이 모두 있고 길이가 알맞다', (id) => {
    const r = ARCHETYPE_READINGS[id as keyof typeof ARCHETYPE_READINGS]
    for (const [field, max] of [['title', 40], ['summary', 140], ['strength', 120], ['watch', 120], ['tryThis', 120]] as const) {
      const text = r[field]
      expect(text.trim(), `${id}.${field}`).not.toBe('')
      expect(text.length, `${id}.${field}`).toBeLessThanOrEqual(max)
    }
  })

  it('단정적인 예언 표현을 쓰지 않는다', () => {
    const text = JSON.stringify(ARCHETYPE_READINGS)
    for (const banned of ['반드시', '틀림없이', '무조건', '저주', '불행해']) expect(text).not.toContain(banned)
  })

  it('별칭이 서로 다르다', () => {
    const titles = Object.values(ARCHETYPE_READINGS).map((r) => r.title)
    expect(new Set(titles).size).toBe(22)
  })
})
