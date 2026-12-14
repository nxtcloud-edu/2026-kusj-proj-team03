import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import { RECORD_KINDS } from '../../shared/memberContract'
import type { RecordKind } from '../../shared/memberContract'
import { computeExpiresAt } from '../../src/member/retention'
import type { RetentionPolicy } from '../../src/member/retention'
import { readFileSync } from 'node:fs'

const isoArb = fc
  .date({ min: new Date('2020-01-01T00:00:00.000Z'), max: new Date('2040-12-31T23:59:59.999Z'), noInvalidDate: true })
  .map((d) => d.toISOString())
const monthsArb = fc.oneof(fc.constant(null), fc.integer({ min: 1, max: 60 }))
const policyArb = fc.record({
  archetype: fc.record({ months: monthsArb }),
  mission: fc.record({ months: monthsArb }),
  goal: fc.record({ months: monthsArb }),
  fortune: fc.record({ months: monthsArb }),
}) as fc.Arbitrary<RetentionPolicy>

describe('computeExpiresAt', () => {
  it('Validates: 요구사항 16.1, 16.2 - 종류별 정책을 독립적으로 따른다', () => {
    fc.assert(
      fc.property(policyArb, isoArb, fc.constantFrom(...RECORD_KINDS), fc.integer({ min: 1, max: 60 }), (policy, iso, kind, other) => {
        const before = computeExpiresAt(kind, iso, policy)
        // 다른 종류의 기간을 바꿔도 이 종류의 결과는 같다
        for (const k of RECORD_KINDS as readonly RecordKind[]) {
          if (k === kind) continue
          const changed = { ...policy, [k]: { months: other } } as RetentionPolicy
          expect(computeExpiresAt(kind, iso, changed)).toBe(before)
        }
      }),
    )
  })

  it('months가 null이면 null이고, 값이 있으면 생성 시각보다 늦고 기간이 길수록 늦거나 같다', () => {
    fc.assert(
      fc.property(isoArb, fc.constantFrom(...RECORD_KINDS), fc.integer({ min: 1, max: 59 }), (iso, kind, m) => {
        const mk = (months: number | null) => ({ archetype: { months }, mission: { months }, goal: { months }, fortune: { months } }) as RetentionPolicy
        expect(computeExpiresAt(kind, iso, mk(null))).toBeNull()
        const a = computeExpiresAt(kind, iso, mk(m)) as number
        const b = computeExpiresAt(kind, iso, mk(m + 1)) as number
        expect(a).toBeGreaterThan(Date.parse(iso) / 1000 - 1)
        expect(b).toBeGreaterThanOrEqual(a)
      }),
    )
  })

  it('보존 연장은 소급되지 않는다: 같은 입력이면 같은 값이고 정책 객체를 읽기만 한다', () => {
    const policy: RetentionPolicy = Object.freeze({
      archetype: { months: 13 },
      mission: { months: 18 },
      goal: { months: 24 },
      fortune: { months: null },
    })
    const iso = '2026-01-31T10:00:00.000Z'
    const first = computeExpiresAt('mission', iso, policy)
    expect(computeExpiresAt('mission', iso, policy)).toBe(first)
    // 이미 만든 항목의 expiresAt은 새 정책으로 다시 계산하지 않는 한 변하지 않는다 (값은 숫자로 고정)
    const longer: RetentionPolicy = { ...policy, mission: { months: 24 } }
    expect(computeExpiresAt('mission', iso, longer)).not.toBe(first)
    expect(first).toBe(Date.UTC(2027, 6, 31, 10) / 1000)
  })

  it('달 끝 날짜는 대상 달의 마지막 날로 맞추고 연도를 넘긴다', () => {
    const p = (months: number): RetentionPolicy => ({
      archetype: { months },
      mission: { months },
      goal: { months },
      fortune: { months },
    })
    expect(computeExpiresAt('goal', '2026-01-31T00:00:00.000Z', p(1))).toBe(Date.UTC(2026, 1, 28) / 1000)
    expect(computeExpiresAt('goal', '2024-01-31T00:00:00.000Z', p(1))).toBe(Date.UTC(2024, 1, 29) / 1000)
    expect(computeExpiresAt('goal', '2026-11-15T12:00:00.000Z', p(14))).toBe(Date.UTC(2028, 0, 15, 12) / 1000)
  })

  it('잘못된 입력은 거부한다', () => {
    const p = (months: number): RetentionPolicy => ({
      archetype: { months },
      mission: { months },
      goal: { months },
      fortune: { months },
    })
    for (const bad of [0, -1, 1.5, Number.NaN]) {
      expect(() => computeExpiresAt('mission', '2026-01-01T00:00:00.000Z', p(bad))).toThrow()
    }
    for (const iso of ['', '2026-01-01', '2026-02-30T00:00:00.000Z', 'x']) {
      expect(() => computeExpiresAt('mission', iso, p(3))).toThrow()
    }
  })

  it('코드에 운영 보존 기본값을 두지 않는다', () => {
    const src = readFileSync(new URL('../../src/member/retention.ts', import.meta.url), 'utf8')
    expect(src).not.toMatch(/months:\s*\d/)
  })
})
