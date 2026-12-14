import { describe, expect, it } from 'vitest'
import { isMemberFailure, requireMember, TOKEN_POLICY } from '../../src/member/auth/context'

// Requirements 4.1~4.4, 15
const SUB = '3f2b8c1e-5a4d-4e6f-9a1b-0c2d3e4f5a6b'

function ev(claims: Record<string, unknown> | undefined, extra: Record<string, unknown> = {}) {
  return {
    ...extra,
    requestContext: { authorizer: claims === undefined ? undefined : { jwt: { claims } } },
  }
}

describe('requireMember', () => {
  it('유효한 access 토큰의 sub로 컨텍스트를 만든다', () => {
    expect(requireMember(ev({ sub: SUB, token_use: 'access' }))).toEqual({ userId: SUB })
  })

  it('클레임이 없으면 401', () => {
    for (const e of [{}, ev(undefined), ev({})]) {
      const r = requireMember(e)
      expect(isMemberFailure(r) && r.statusCode).toBe(401)
    }
  })

  it('sub가 비어 있거나 UUID가 아니면 401', () => {
    for (const sub of ['', '   ', 'not-a-uuid', 123, null]) {
      const r = requireMember(ev({ sub, token_use: 'access' }))
      expect(isMemberFailure(r) && r.statusCode).toBe(401)
    }
  })

  it('token_use가 access가 아니면 401', () => {
    for (const t of ['id', undefined]) {
      const r = requireMember(ev({ sub: SUB, token_use: t }))
      expect(isMemberFailure(r) && r.statusCode).toBe(401)
    }
  })

  it('본문, 경로, 쿼리, 헤더의 다른 사용자 ID는 무시한다', () => {
    const other = '00000000-0000-4000-8000-000000000000'
    const r = requireMember(
      ev(
        { sub: SUB, token_use: 'access' },
        {
          body: JSON.stringify({ userId: other, sub: other }),
          pathParameters: { userId: other },
          queryStringParameters: { userId: other },
          headers: { 'x-user-id': other },
        },
      ),
    )
    expect(r).toEqual({ userId: SUB })
  })

  it('clientIds를 설정하면 client_id/aud를 검사한다', () => {
    const prev = TOKEN_POLICY.clientIds
    TOKEN_POLICY.clientIds = ['app-client']
    try {
      expect(requireMember(ev({ sub: SUB, token_use: 'access', client_id: 'app-client' }))).toEqual({ userId: SUB })
      const bad = requireMember(ev({ sub: SUB, token_use: 'access', client_id: 'other' }))
      expect(isMemberFailure(bad) && bad.statusCode).toBe(401)
    } finally {
      TOKEN_POLICY.clientIds = prev
    }
  })

  it('401 응답 본문에 sub가 들어가지 않는다', () => {
    const r = requireMember(ev({ sub: SUB, token_use: 'id' }))
    expect(isMemberFailure(r) && r.body.includes(SUB)).toBe(false)
  })
})
