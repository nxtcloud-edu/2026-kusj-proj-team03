/**
 * Property 1: 요청 검증은 기준 모델과 일치한다
 *
 * **Validates: Requirements 4.1, 4.3, 4.7, 4.9, 4.10, 4.12**
 */
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { REPORT_LIMITS } from '../../shared/reportLimits'
import { validateReportRequest } from '../../shared/reportRequest'

const MARKER = 'ZQXMARK7731'
const NAMES = ['achievements', 'regrets', 'goals'] as const

// 기준 모델: 구현과 독립적으로 위반 집합을 계산한다.
function referenceViolations(input: unknown): string[] {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return ['_body:type']
  const rec = input as Record<string, unknown>
  const out: string[] = []
  if (Object.keys(rec).some((k) => !NAMES.some((n) => n === k))) out.push('_body:unknown_field')
  let total = 0
  for (const name of NAMES) {
    const v = Object.prototype.hasOwnProperty.call(rec, name) ? rec[name] : undefined
    if (v === undefined) {
      out.push(`${name}:required`)
      continue
    }
    if (typeof v !== 'string') {
      out.push(`${name}:type`)
      continue
    }
    if (/^\s*$/u.test(v)) out.push(`${name}:required`)
    const count = Array.from(v).length
    total += count
    if (count > 600) out.push(`${name}:too_long`)
  }
  if (total > 1500) out.push('_total:total_too_long')
  return out
}

const unit = fc.constantFrom(
  'a',
  '가',
  ' ',
  '\n',
  '\t',
  '\u3000',
  '😀',
  '🧑‍🚀',
  '𠮷',
  'e\u0301',
  '\u0301',
  '한글 ',
  '.',
)

const text = fc
  .tuple(
    unit,
    fc.oneof(
      fc.integer({ min: 0, max: 5 }),
      fc.constantFrom(299, 300, 499, 500, 501, 599, 600, 601, 650),
      fc.integer({ min: 0, max: 700 }),
    ),
    fc.array(unit, { maxLength: 6 }),
    fc.boolean(),
  )
  .map(([u, n, tail, withMarker]) => (withMarker ? MARKER : '') + u.repeat(n) + tail.join(''))

const wrongType = fc.oneof(
  fc.constant(null),
  fc.constant(undefined),
  fc.integer(),
  fc.boolean(),
  fc.array(text, { maxLength: 2 }),
  fc.record({ x: text }),
)

const fieldValue = fc.oneof({ weight: 8, arbitrary: text }, { weight: 1, arbitrary: wrongType })

const body = fc
  .tuple(
    fc.record(
      { achievements: fieldValue, regrets: fieldValue, goals: fieldValue },
      { requiredKeys: [] },
    ),
    fc.oneof(
      { weight: 4, arbitrary: fc.constant({}) },
      { weight: 1, arbitrary: fc.dictionary(fc.constantFrom('extra', 'name', 'Goals', 'goals '), text) },
    ),
  )
  .map(([fields, extra]) => ({ ...extra, ...fields }))

// 대부분은 유효에 가까운 본문, 일부는 객체가 아닌 값
const anyInput = fc.oneof(
  { weight: 12, arbitrary: body },
  { weight: 1, arbitrary: fc.oneof(fc.constant(null), fc.constant(undefined), text, fc.integer(), fc.array(text)) },
)

// 유효 입력 비율을 확보하기 위한 생성기
const validish = fc
  .tuple(fc.integer({ min: 0, max: 500 }), fc.integer({ min: 0, max: 500 }), fc.integer({ min: 0, max: 500 }), unit)
  .map(([a, b, c, u]) => ({
    achievements: 'x' + u.repeat(a),
    regrets: 'y' + u.repeat(b),
    goals: 'z' + u.repeat(c),
  }))

describe('Property 1: 요청 검증은 기준 모델과 일치한다', () => {
  it('임의 입력에서 validateReportRequest 판정과 위반 집합이 기준 모델과 같다', () => {
    fc.assert(
      fc.property(fc.oneof(anyInput, validish), (input) => {
        const expected = referenceViolations(input)
        const result = validateReportRequest(input)
        expect(result.ok).toBe(expected.length === 0)
        if (result.ok) return
        expect(result.violations.length).toBeGreaterThan(0)
        const actual = result.violations.map((v) => `${v.field}:${v.rule}`)
        expect([...actual].sort()).toEqual([...expected].sort())
        // 위반 정보는 입력 문자열을 포함하지 않는다
        const serialized = JSON.stringify(result.violations)
        expect(serialized).not.toContain(MARKER)
        for (const name of NAMES) {
          const v = (input as Record<string, unknown> | null)?.[name]
          if (typeof v === 'string' && v.trim().length > 1) expect(serialized).not.toContain(v)
        }
      }),
      { numRuns: 500 },
    )
  })

  it('경계값: 필드 600자, 합계 1500자', () => {
    const ok = { achievements: '😀'.repeat(500), regrets: '😀'.repeat(500), goals: '😀'.repeat(500) }
    expect(validateReportRequest(ok).ok).toBe(true)
    expect(REPORT_LIMITS.totalMax).toBe(1500)
    expect(validateReportRequest({ ...ok, goals: '😀'.repeat(601) }).ok).toBe(false)
    const over = { achievements: 'a'.repeat(600), regrets: 'a'.repeat(600), goals: 'a'.repeat(301) }
    expect(validateReportRequest(over).ok).toBe(false)
  })
})
