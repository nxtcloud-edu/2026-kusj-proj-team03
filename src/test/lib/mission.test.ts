import { describe, expect, it } from 'vitest'
import { MAJOR_ARCANA } from '../../../backend/shared/tarot/majorArcana'
import { MISSION_CATEGORIES, MISSION_DIFFICULTIES, MISSION_MINUTES, MISSION_TEMPLATES } from '../../data/missionTemplates'
import { buildMission, isDateKey, localDateKey } from '../../lib/mission'

describe('미션 문구 틀', () => {
  it('분야 5개, 난이도 3개이고 모든 조합에 문구 3개가 있다', () => {
    expect(MISSION_CATEGORIES).toHaveLength(5)
    expect(MISSION_DIFFICULTIES).toHaveLength(3)
    for (const c of MISSION_CATEGORIES) {
      for (const d of MISSION_DIFFICULTIES) {
        expect(MISSION_TEMPLATES[c][d]).toHaveLength(3)
        for (const t of MISSION_TEMPLATES[c][d]) {
          expect(t.trim()).not.toBe('')
          expect(t.length).toBeLessThanOrEqual(120)
        }
      }
    }
  })

  it('소요 시간 안내가 난이도 문구의 분과 어긋나지 않는다', () => {
    for (const c of MISSION_CATEGORIES) {
      for (const d of MISSION_DIFFICULTIES) {
        for (const t of MISSION_TEMPLATES[c][d]) {
          const minutes = [...t.matchAll(/(\d+)분/g)].map((m) => Number(m[1]))
          for (const n of minutes) expect(n, `${c}/${d}: ${t}`).toBe(MISSION_MINUTES[d])
        }
      }
    }
  })
})

describe('buildMission', () => {
  it('같은 카드와 선택이면 같은 미션이다', () => {
    expect(buildMission('2026-03-01', '학업', '보통', 5)).toEqual(buildMission('2026-03-01', '학업', '보통', 5))
  })

  it('사용자가 고른 카드가 그대로 미션의 카드가 되고 키워드는 그 카드의 것이며 문구에 남은 자리표시가 없다', () => {
    for (const card of MAJOR_ARCANA) {
      for (const c of MISSION_CATEGORIES) {
        for (const d of MISSION_DIFFICULTIES) {
          const m = buildMission('2026-02-10', c, d, card.id)
          expect(m.card).toBe(card)
          expect(card.keywords).toContain(m.keyword)
          expect(m.text).not.toContain('{')
          expect(m.minutes).toBe(MISSION_MINUTES[d])
        }
      }
    }
  })

  it('카드가 다르면 문구가 다양하게 나온다(22장으로 한 분야와 난이도에서 22개 중 10종 이상)', () => {
    const texts = new Set(MAJOR_ARCANA.map((c) => buildMission('2026-04-01', '성장', '보통', c.id).text))
    expect(texts.size).toBeGreaterThanOrEqual(10)
  })

  it('입력이 올바르지 않으면 던진다', () => {
    expect(() => buildMission('2026-02-30', '학업', '보통', 1)).toThrow()
    expect(() => buildMission('2026-02-01', '없음' as never, '보통', 1)).toThrow()
    expect(() => buildMission('2026-02-01', '학업', '없음' as never, 1)).toThrow()
    expect(() => buildMission('2026-02-01', '학업', '보통', 22)).toThrow()
    expect(() => buildMission('2026-02-01', '학업', '보통', -1)).toThrow()
    expect(() => buildMission('2026-02-01', '학업', '보통', 1.5)).toThrow()
  })
})

describe('날짜', () => {
  it('isDateKey는 달력에 없는 날짜를 거부한다', () => {
    expect(isDateKey('2026-02-28')).toBe(true)
    expect(isDateKey('2024-02-29')).toBe(true)
    expect(isDateKey('2026-02-29')).toBe(false)
    expect(isDateKey('2026-2-1')).toBe(false)
    expect(isDateKey(20260201)).toBe(false)
  })
  it('localDateKey는 현지 날짜를 YYYY-MM-DD로 만든다', () => {
    expect(localDateKey(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05')
    expect(localDateKey(new Date(2026, 11, 31, 0, 0))).toBe('2026-12-31')
  })
})
