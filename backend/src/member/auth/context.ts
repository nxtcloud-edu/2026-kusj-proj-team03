import type { MemberErrorResponse } from '../http/errors'
import { memberError } from '../http/errors'

/** 인증된 회원. userId는 Cognito sub이며 로그 인자로 넘기지 않는다. */
export type MemberContext = { readonly userId: string }

/** JWT Authorizer가 넣은 클레임만 읽는다. 본문, 경로, 쿼리, 헤더는 타입에 포함하지 않는다. */
export type MemberEvent = {
  requestContext?: {
    authorizer?: {
      jwt?: { claims?: Record<string, unknown> }
    }
  }
}

export type MemberFailure = MemberErrorResponse

/**
 * 토큰 종류와 대상 클라이언트 검증 정책. V-M1 결과에 따라 이 객체만 조정한다.
 * clientIds가 비어 있으면 client_id/aud 검사는 하지 않는다(Authorizer의 audience 검증에 맡김).
 */
export const TOKEN_POLICY: { tokenUse: string; clientIds: readonly string[] } = {
  tokenUse: 'access',
  clientIds: [],
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function claimString(claims: Record<string, unknown>, name: string): string | undefined {
  const v = claims[name]
  return typeof v === 'string' ? v : undefined
}

export function requireMember(event: MemberEvent): MemberContext | MemberFailure {
  const claims = event?.requestContext?.authorizer?.jwt?.claims
  if (!claims || typeof claims !== 'object') return memberError('UNAUTHORIZED')

  const sub = claimString(claims, 'sub')
  if (!sub || sub.trim() === '' || !UUID.test(sub)) return memberError('UNAUTHORIZED')

  if (claimString(claims, 'token_use') !== TOKEN_POLICY.tokenUse) return memberError('UNAUTHORIZED')

  if (TOKEN_POLICY.clientIds.length > 0) {
    const client = claimString(claims, 'client_id') ?? claimString(claims, 'aud')
    if (!client || !TOKEN_POLICY.clientIds.includes(client)) return memberError('UNAUTHORIZED')
  }

  return { userId: sub }
}

export function isMemberFailure(r: MemberContext | MemberFailure): r is MemberFailure {
  return 'statusCode' in r
}
