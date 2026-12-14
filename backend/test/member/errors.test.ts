import { describe, expect, it } from 'vitest'
import { ERROR_STATUS } from '../../shared/apiContract'
import { MEMBER_ERROR_STATUS } from '../../shared/memberContract'
import { memberError } from '../../src/member/http/errors'

// Requirements 15, 4, 18.4: 공통 오류 응답
describe('회원 API 오류 상태 표', () => {
  it('기존 공개 API 코드의 상태를 바꾸지 않는다', () => {
    for (const [code, status] of Object.entries(ERROR_STATUS)) {
      expect(MEMBER_ERROR_STATUS[code as keyof typeof ERROR_STATUS]).toBe(status)
    }
  })

  it('추가 코드의 상태가 설계 6.1 표와 같다', () => {
    expect(MEMBER_ERROR_STATUS).toMatchObject({
      UNAUTHORIZED: 401,
      CONSENT_REQUIRED: 403,
      NOT_FOUND: 404,
      CONFLICT: 409,
      VERSION_CONFLICT: 409,
      INVALID_TRANSITION: 409,
      ACCOUNT_DELETING: 409,
      CONSENT_VERSION_MISMATCH: 409,
      LIMIT_EXCEEDED: 422,
    })
  })
})

describe('memberError', () => {
  const parse = (r: { body: string }) => JSON.parse(r.body)

  it('공통 헤더와 코드만 담는다', () => {
    const r = memberError('NOT_FOUND')
    expect(r.statusCode).toBe(404)
    expect(r.headers).toEqual({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    expect(parse(r)).toEqual({ error: { code: 'NOT_FOUND' } })
  })

  it('CONSENT_REQUIRED는 missing을 담는다', () => {
    const r = memberError('CONSENT_REQUIRED', { missing: ['storage', 'analysis'] })
    expect(r.statusCode).toBe(403)
    expect(parse(r)).toEqual({ error: { code: 'CONSENT_REQUIRED', missing: ['storage', 'analysis'] } })
  })

  it('CONFLICT는 reason을, VERSION_CONFLICT는 currentVersion을 담는다', () => {
    expect(parse(memberError('CONFLICT', { reason: 'PURGE_IN_PROGRESS' }))).toEqual({
      error: { code: 'CONFLICT', reason: 'PURGE_IN_PROGRESS' },
    })
    expect(parse(memberError('CONFLICT', { reason: 'PURGE_LIMIT' })).error.reason).toBe('PURGE_LIMIT')
    const v = memberError('VERSION_CONFLICT', { currentVersion: 0 })
    expect(v.statusCode).toBe(409)
    expect(parse(v)).toEqual({ error: { code: 'VERSION_CONFLICT', currentVersion: 0 } })
  })

  it('VALIDATION_FAILED는 violations의 field와 rule만 담는다', () => {
    const r = memberError('VALIDATION_FAILED', {
      violations: [{ field: 'cursor', rule: 'invalid_format', secret: 'sub-123' } as never],
    })
    expect(parse(r)).toEqual({ error: { code: 'VALIDATION_FAILED', violations: [{ field: 'cursor', rule: 'invalid_format' }] } })
  })

  it('해당 코드가 아니면 보조 필드를 무시한다', () => {
    const r = memberError('NOT_FOUND', { missing: ['storage'], reason: 'PURGE_LIMIT', currentVersion: 3 })
    expect(parse(r)).toEqual({ error: { code: 'NOT_FOUND' } })
  })

  it('MODEL_THROTTLED만 Retry-After를 담는다', () => {
    expect(memberError('MODEL_THROTTLED', { retryAfterSeconds: 7 }).headers['Retry-After']).toBe('7')
    expect(memberError('INTERNAL', { retryAfterSeconds: 7 }).headers['Retry-After']).toBeUndefined()
  })

  it('INTERNAL과 UNAUTHORIZED 본문에는 메시지나 식별자가 없다', () => {
    for (const code of ['INTERNAL', 'UNAUTHORIZED', 'ACCOUNT_DELETING', 'INVALID_TRANSITION', 'LIMIT_EXCEEDED'] as const) {
      const body = parse(memberError(code))
      expect(Object.keys(body)).toEqual(['error'])
      expect(Object.keys(body.error)).toEqual(['code'])
    }
  })
})
