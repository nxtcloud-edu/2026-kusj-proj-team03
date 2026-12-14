import { describe, expect, it } from 'vitest'
import { REPORT_LIMITS } from '../../backend/shared/reportLimits'
import { validateReportRequest } from '../../backend/shared/reportRequest'

const { fieldMax, totalMax } = REPORT_LIMITS
const text = (n: number) => '가'.repeat(n)

// 합계가 total이 되도록 앞 두 필드를 fieldMax로 채우고 나머지를 세 번째에 둔다.
function withTotal(total: number) {
  return {
    achievements: text(fieldMax),
    regrets: text(fieldMax),
    goals: text(total - fieldMax * 2),
  }
}

describe('프론트엔드 환경의 공통 검증 동작', () => {
  // Validates: Requirements 4.14, 4.16, 11.8
  it('필드 최대 길이는 통과하고 최대 길이 + 1은 거부한다', () => {
    const base = { achievements: 'a', regrets: 'b', goals: 'c' }
    expect(validateReportRequest({ ...base, achievements: text(fieldMax) }).ok).toBe(true)
    const result = validateReportRequest({ ...base, achievements: text(fieldMax + 1) })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.violations).toContainEqual({ field: 'achievements', rule: 'too_long' })
    }
  })

  it('합계 최대 길이는 통과하고 최대 길이 + 1은 거부한다', () => {
    expect(validateReportRequest(withTotal(totalMax)).ok).toBe(true)
    const result = validateReportRequest(withTotal(totalMax + 1))
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.violations).toContainEqual({ field: '_total', rule: 'total_too_long' })
    }
  })

  it('공백만 있는 필드는 거부한다', () => {
    const result = validateReportRequest({ achievements: ' \n\t ', regrets: 'b', goals: 'c' })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.violations).toContainEqual({ field: 'achievements', rule: 'required' })
    }
  })

  it('정의되지 않은 필드가 있으면 거부한다', () => {
    const result = validateReportRequest({ achievements: 'a', regrets: 'b', goals: 'c', extra: 'x' })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.violations).toContainEqual({ field: '_body', rule: 'unknown_field' })
    }
  })
})
