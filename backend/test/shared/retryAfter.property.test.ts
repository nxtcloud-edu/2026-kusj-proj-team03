/**
 * Feature: arcana-aws-backend, Property 10: Retry-After 해석은 유효한 정수만 따르고 나머지는 기본값을 쓴다
 *
 * **Validates: Requirements 11.10, 11.11, 11.13**
 */
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_RETRY_AFTER_SECONDS,
  MAX_RETRY_AFTER_SECONDS,
  parseRetryAfter,
} from '../../shared/retryAfter'

const RUNS = { numRuns: 200 }

const validInteger = fc.integer({ min: 1, max: MAX_RETRY_AFTER_SECONDS })

const invalidHeader = fc.oneof(
  fc.constant(null),
  fc.constant(undefined),
  fc.constant(''),
  fc.constant('0'),
  fc.integer({ min: -1_000_000, max: -1 }).map(String),
  fc.integer({ min: 0, max: 1000 }).chain((i) => fc.integer({ min: 0, max: 99 }).map((f) => `${i}.${f}`)),
  fc.date({ min: new Date(0), max: new Date('2100-01-01'), noInvalidDate: true }).chain((d) =>
    fc.constantFrom(d.toUTCString(), d.toISOString()),
  ),
  fc.integer({ min: MAX_RETRY_AFTER_SECONDS + 1, max: 1_000_000 }).map(String),
  fc.bigInt({ min: 10n ** 16n, max: 10n ** 40n }).map(String),
  fc.constantFrom('abc', ' 15', '15 ', '1e2', '+15', '0x10', 'Infinity', 'NaN'),
)

// 기준 모델: 10진 숫자만으로 이루어진 문자열이 1~120일 때만 그 값을 쓴다.
function reference(header: string | null | undefined): number {
  if (typeof header === 'string' && /^[0-9]+$/.test(header)) {
    const n = Number(header)
    if (Number.isInteger(n) && n >= 1 && n <= MAX_RETRY_AFTER_SECONDS) return n
  }
  return DEFAULT_RETRY_AFTER_SECONDS
}

describe('Property 10: parseRetryAfter', () => {
  it('1~120 정수 문자열은 그 정수를 반환한다', () => {
    fc.assert(
      fc.property(validInteger, (n) => {
        expect(parseRetryAfter(String(n))).toBe(n)
      }),
      RUNS,
    )
  })

  it('유효하지 않은 값은 기본값 15를 반환한다', () => {
    fc.assert(
      fc.property(invalidHeader, (h) => {
        expect(parseRetryAfter(h)).toBe(DEFAULT_RETRY_AFTER_SECONDS)
      }),
      RUNS,
    )
  })

  it('어떤 입력이든 결과는 1 이상 120 이하의 정수이고 기준 모델과 같다', () => {
    const anyHeader = fc.oneof(
      invalidHeader,
      validInteger.map(String),
      fc.string(),
      fc.stringMatching(/^[0-9]{0,6}$/),
    )
    fc.assert(
      fc.property(anyHeader, (h) => {
        const result = parseRetryAfter(h)
        expect(Number.isInteger(result)).toBe(true)
        expect(result).toBeGreaterThanOrEqual(1)
        expect(result).toBeLessThanOrEqual(MAX_RETRY_AFTER_SECONDS)
        expect(result).toBe(reference(h))
      }),
      RUNS,
    )
  })

  it('선행 0이 붙은 정수 문자열 "007"은 7을 반환한다', () => {
    expect(parseRetryAfter('007')).toBe(7)
  })
})
