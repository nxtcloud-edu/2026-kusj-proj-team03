import { describe, expect, it } from 'vitest'
import {
  ACTIVE_RECORD_KINDS,
  RECORD_KINDS,
  isCardId,
  isValidDateString,
  isValidRecordId,
  parseRecordKind,
  validateCreateBody,
} from '../shared/memberContract'
import { KIND_PREFIX } from '../shared/memberRecords'
import { MEMBER_LIMITS } from '../shared/memberLimits'

// Requirements 5, 6, 8, 11.3, 15: 회원 기록 공유 계약

describe('기록 종류와 단계 게이트', () => {
  it('종류는 네 가지이고 1단계에서 goal은 비활성이다', () => {
    expect(RECORD_KINDS).toEqual(['archetype', 'mission', 'goal', 'fortune'])
    expect(ACTIVE_RECORD_KINDS).toEqual(['archetype', 'mission', 'fortune'])
  })

  it('모든 종류에 접두사가 있다', () => {
    expect(Object.keys(KIND_PREFIX).sort()).toEqual([...RECORD_KINDS].sort())
  })

  it('활성 종류만 통과하고 goal과 알 수 없는 값은 kind 위반이다', () => {
    expect(parseRecordKind('mission')).toEqual({ ok: true, value: 'mission' })
    expect(parseRecordKind('goal')).toEqual({ ok: false, violations: [{ field: 'kind', rule: 'not_active' }] })
    expect(parseRecordKind('x')).toMatchObject({ ok: false })
    expect(parseRecordKind(1)).toMatchObject({ ok: false })
  })

  it('all은 allowAll일 때만 허용한다', () => {
    expect(parseRecordKind('all')).toMatchObject({ ok: false })
    expect(parseRecordKind('all', { allowAll: true })).toEqual({ ok: true, value: 'all' })
  })
})

describe('날짜, 카드, id 검증', () => {
  it('날짜는 달력에 있는 YYYY-MM-DD만 허용한다', () => {
    expect(isValidDateString('2026-02-28')).toBe(true)
    expect(isValidDateString('2024-02-29')).toBe(true)
    for (const bad of ['2026-02-30', '2026-13-01', '2026-1-01', '2026-01-01T00:00', '', 20260101, null]) {
      expect(isValidDateString(bad)).toBe(false)
    }
  })

  it('카드 번호는 0..21 정수만 허용한다 (전수)', () => {
    for (let n = -3; n < 30; n++) expect(isCardId(n)).toBe(n >= 0 && n <= 21)
    for (const bad of [1.5, NaN, '3', null, undefined]) expect(isCardId(bad)).toBe(false)
  })

  it('id 형식', () => {
    expect(isValidRecordId('2026-01-01T00:00:00.000Z#ab12cd34')).toBe(false)
    expect(isValidRecordId('2026-01-01T00:00:00.000Z_ab12cd34')).toBe(true)
    expect(isValidRecordId('a'.repeat(MEMBER_LIMITS.idMaxLength))).toBe(true)
    expect(isValidRecordId('a'.repeat(MEMBER_LIMITS.idMaxLength + 1))).toBe(false)
    expect(isValidRecordId('')).toBe(false)
  })
})

describe('생성 본문 스키마', () => {
  it('archetype', () => {
    expect(validateCreateBody('archetype', { cardId: 21 })).toEqual({ ok: true, value: { cardId: 21 } })
    expect(validateCreateBody('archetype', { cardId: 22 })).toEqual({
      ok: false,
      violations: [{ field: 'cardId', rule: 'out_of_range' }],
    })
    expect(validateCreateBody('archetype', {})).toEqual({
      ok: false,
      violations: [{ field: 'cardId', rule: 'required' }],
    })
  })

  it('정의되지 않은 필드는 거부한다 (achievedAt, status 등 서버가 정하는 값 포함)', () => {
    for (const kind of ['archetype', 'fortune', 'mission'] as const) {
      const valid = {
        archetype: { cardId: 0 },
        fortune: { category: '연애운', cardId: 0 },
        mission: { date: '2026-01-01', cardId: 0, category: 'study', difficulty: 'easy', origin: 'RULE' },
      }[kind]
      expect(validateCreateBody(kind, valid).ok).toBe(true)
      for (const extra of ['achievedAt', 'status', 'version', 'note', 'pk']) {
        const result = validateCreateBody(kind, { ...valid, [extra]: 'x' })
        expect(result).toEqual({ ok: false, violations: [{ field: '_body', rule: 'unknown_field' }] })
      }
    }
  })

  it('본문은 객체여야 한다', () => {
    for (const bad of [null, [], 'x', 1, undefined]) {
      expect(validateCreateBody('archetype', bad)).toEqual({ ok: false, violations: [{ field: '_body', rule: 'type' }] })
    }
  })

  it('fortune 분야는 다섯 분야만 허용한다', () => {
    for (const c of ['연애운', '금전운', '학업운', '진로운', '대인관계운']) {
      expect(validateCreateBody('fortune', { category: c, cardId: 3 }).ok).toBe(true)
    }
    expect(validateCreateBody('fortune', { category: '건강운', cardId: 3 })).toMatchObject({ ok: false })
  })

  it('mission 분야와 난이도는 임시 형식 ^[a-z0-9-]{1,24}$ 이다', () => {
    const base = { date: '2026-03-01', cardId: 5, category: 'study-1', difficulty: 'easy', origin: 'GUEST_STYLE' }
    expect(validateCreateBody('mission', base).ok).toBe(true)
    expect(validateCreateBody('mission', { ...base, category: 'a'.repeat(24) }).ok).toBe(true)
    for (const bad of ['', 'a'.repeat(25), 'Study', 'a b', '공부']) {
      expect(validateCreateBody('mission', { ...base, category: bad })).toEqual({
        ok: false,
        violations: [{ field: 'category', rule: 'invalid_format' }],
      })
    }
    expect(validateCreateBody('mission', { ...base, difficulty: 'HARD' })).toMatchObject({ ok: false })
  })

  it('mission 날짜와 origin을 검증하고 모든 위반을 모은다', () => {
    const result = validateCreateBody('mission', { date: '2026-02-30', cardId: 99, category: 'a', difficulty: 'b', origin: 'X' })
    expect(result).toEqual({
      ok: false,
      violations: [
        { field: 'date', rule: 'invalid_format' },
        { field: 'cardId', rule: 'out_of_range' },
        { field: 'origin', rule: 'invalid_format' },
      ],
    })
  })

  it('goal 스키마는 정의되어 있다 (2단계 활성화 전에도 검증 가능)', () => {
    expect(validateCreateBody('goal', { title: '운동', source: 'MANUAL', linkedMissionIds: ['a'] }).ok).toBe(true)
    expect(validateCreateBody('goal', { title: ' ', source: 'MANUAL' })).toMatchObject({
      ok: false,
      violations: [{ field: 'title', rule: 'too_short' }],
    })
    expect(validateCreateBody('goal', { title: '가'.repeat(61), source: 'MANUAL' })).toMatchObject({ ok: false })
    expect(
      validateCreateBody('goal', { title: 'x', source: 'MANUAL', linkedMissionIds: Array(11).fill('a') }),
    ).toMatchObject({ ok: false, violations: [{ field: 'linkedMissionIds', rule: 'too_many' }] })
  })
})
