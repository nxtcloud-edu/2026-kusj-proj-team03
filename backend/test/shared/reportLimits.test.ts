import { describe, expect, it } from 'vitest'
import { REPORT_LIMITS } from '../../shared/reportLimits'
import { countCodePoints, validateReportRequest } from '../../shared/reportRequest'
import type { Violation } from '../../shared/reportRequest'

const { fieldMax, totalMax } = REPORT_LIMITS
const text = (n: number) => 'a'.repeat(n)
const valid = { achievements: 'a', regrets: 'b', goals: 'c' }

function violationsOf(input: unknown): Violation[] {
  const result = validateReportRequest(input)
  if (result.ok) throw new Error('expected validation failure')
  return result.violations
}

describe('REPORT_LIMITS', () => {
  it('keeps the total limit below three full fields', () => {
    expect(totalMax).toBeLessThan(fieldMax * 3)
  })
})

describe('validateReportRequest', () => {
  it('accepts a valid request', () => {
    expect(validateReportRequest(valid)).toEqual({ ok: true, value: valid })
  })

  it('accepts a field of exactly fieldMax and rejects fieldMax + 1', () => {
    expect(validateReportRequest({ ...valid, goals: text(fieldMax) }).ok).toBe(true)
    expect(violationsOf({ ...valid, goals: text(fieldMax + 1) })).toEqual([
      { field: 'goals', rule: 'too_long' },
    ])
  })

  it('accepts a total of exactly totalMax and rejects totalMax + 1', () => {
    const rest = totalMax - fieldMax * 2
    const at = { achievements: text(fieldMax), regrets: text(fieldMax), goals: text(rest) }
    expect(validateReportRequest(at).ok).toBe(true)
    const over = { ...at, goals: text(rest + 1) }
    expect(violationsOf(over)).toEqual([{ field: '_total', rule: 'total_too_long' }])
  })

  it('treats whitespace-only and missing values as required', () => {
    expect(violationsOf({ ...valid, regrets: ' \n\t ' })).toEqual([
      { field: 'regrets', rule: 'required' },
    ])
    expect(violationsOf({ achievements: 'a', goals: 'c' })).toEqual([
      { field: 'regrets', rule: 'required' },
    ])
  })

  it('rejects unknown fields', () => {
    expect(violationsOf({ ...valid, extra: 'x' })).toEqual([
      { field: '_body', rule: 'unknown_field' },
    ])
  })

  it('rejects non-string field values', () => {
    expect(violationsOf({ ...valid, goals: 5 })).toEqual([{ field: 'goals', rule: 'type' }])
  })

  it.each([null, [], 'text', 3, undefined])('rejects non-object body %j', (input) => {
    expect(violationsOf(input)).toEqual([{ field: '_body', rule: 'type' }])
  })

  it('counts an emoji as one code point', () => {
    const emoji = '😀'
    expect(emoji.length).toBe(2)
    expect(countCodePoints(emoji)).toBe(1)
    expect(validateReportRequest({ ...valid, goals: emoji.repeat(fieldMax) }).ok).toBe(true)
    expect(violationsOf({ ...valid, goals: emoji.repeat(fieldMax + 1) })).toEqual([
      { field: 'goals', rule: 'too_long' },
    ])
  })

  it('does not include input values in the result', () => {
    const secret = 'SECRET-VALUE'
    const violations = violationsOf({ ...valid, [secret]: secret, goals: 1 })
    expect(JSON.stringify(violations)).not.toContain(secret)
  })
})
