import type { ConsentKind } from '../../../shared/memberConsent'
import type { ConflictReason, MemberErrorBody, MemberErrorCode, MemberViolation } from '../../../shared/memberContract'
import { MEMBER_ERROR_STATUS } from '../../../shared/memberContract'

export type MemberErrorResponse = {
  statusCode: number
  headers: Record<string, string>
  body: string
}

export type MemberErrorExtras = {
  violations?: MemberViolation[]
  missing?: ConsentKind[]
  reason?: ConflictReason
  currentVersion?: number
  retryAfterSeconds?: number
}

const BASE_HEADERS = {
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
} as const

/**
 * 회원 API 오류 응답을 만든다 (design 6.1). 본문은 코드와 허용된 보조 필드만 담는다.
 * 서버 내부 메시지, 예외 내용, 사용자 식별자는 입력으로 받지 않으므로 응답에 들어갈 수 없다.
 * 각 보조 필드는 해당 코드에서만 포함한다.
 */
export function memberError(code: MemberErrorCode, extras: MemberErrorExtras = {}): MemberErrorResponse {
  const error: MemberErrorBody['error'] = { code }
  if (code === 'VALIDATION_FAILED' && extras.violations) {
    error.violations = extras.violations.map((v) => ({ field: v.field, rule: v.rule }))
  }
  if (code === 'CONSENT_REQUIRED' && extras.missing) error.missing = [...extras.missing]
  if (code === 'CONFLICT' && extras.reason) error.reason = extras.reason
  if (code === 'VERSION_CONFLICT' && typeof extras.currentVersion === 'number') {
    error.currentVersion = extras.currentVersion
  }

  const headers: Record<string, string> = { ...BASE_HEADERS }
  if (code === 'MODEL_THROTTLED' && typeof extras.retryAfterSeconds === 'number') {
    headers['Retry-After'] = String(extras.retryAfterSeconds)
  }

  return { statusCode: MEMBER_ERROR_STATUS[code], headers, body: JSON.stringify({ error }) }
}
