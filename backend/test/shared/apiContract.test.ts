import { describe, expect, it } from 'vitest'
import { ERROR_STATUS } from '../../shared/apiContract'
import { DEFAULT_RETRY_AFTER_SECONDS, parseRetryAfter } from '../../shared/retryAfter'

describe('ERROR_STATUS', () => {
  it('maps each error code to its HTTP status', () => {
    expect(ERROR_STATUS).toEqual({
      INVALID_JSON: 400,
      VALIDATION_FAILED: 400,
      PAYLOAD_TOO_LARGE: 413,
      UNSUPPORTED_MEDIA_TYPE: 415,
      MODEL_THROTTLED: 429,
      MODEL_OUTPUT_INVALID: 502,
      MODEL_UNAVAILABLE: 503,
      INTERNAL: 500,
    })
  })
})

describe('parseRetryAfter', () => {
  it('accepts integers 1..120', () => {
    expect(parseRetryAfter('1')).toBe(1)
    expect(parseRetryAfter('120')).toBe(120)
  })

  it('falls back to the default otherwise', () => {
    for (const v of [null, undefined, '', '0', '-5', '1.5', '121', '99999999999999999999', 'Wed, 21 Oct 2026 07:28:00 GMT']) {
      expect(parseRetryAfter(v)).toBe(DEFAULT_RETRY_AFTER_SECONDS)
    }
  })
})
