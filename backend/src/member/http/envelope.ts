import { MEMBER_LIMITS } from '../../../shared/memberLimits'
import type { MemberErrorResponse } from './errors'
import { memberError } from './errors'

// API Gateway HTTP API(payload v2)에서 쓰는 필드만 정의한다. 공개 HandlerEvent와 같은 모양이다.
export type EnvelopeEvent = {
  headers?: Record<string, string | undefined> | null
  body?: string | null
  isBase64Encoded?: boolean
}

export type EnvelopeResult = { ok: true; value: unknown } | { ok: false; response: MemberErrorResponse }

// 아래 검사는 `src/handlers/createHandler.ts`의 Content-Type, 크기, base64, JSON 검사를 복사한 것이다.
// 공유 모듈로 추출하지 않으며, 같은 입력에 같은 결과가 나오는지는 envelope.equivalence.test.ts가 확인한다.

function isJsonContentType(headers: EnvelopeEvent['headers']): boolean {
  if (!headers) return false
  let value: string | undefined
  for (const [name, v] of Object.entries(headers)) {
    if (name.toLowerCase() === 'content-type') {
      value = v
      break
    }
  }
  if (typeof value !== 'string') return false
  const media = value.split(';')[0].trim().toLowerCase()
  return media === 'application/json'
}

/**
 * 회원 요청 봉투를 검사하고 JSON 본문을 파싱한다.
 * 순서: Content-Type(415) → 빈 본문(400) → 크기(413) → JSON 파싱(400).
 * 본문이 없어도 되는 요청(GET, DELETE)은 호출하지 않는다.
 */
export function parseJsonEnvelope(event: EnvelopeEvent): EnvelopeResult {
  if (!isJsonContentType(event.headers)) {
    return { ok: false, response: memberError('UNSUPPORTED_MEDIA_TYPE') }
  }

  if (typeof event.body !== 'string' || event.body.length === 0) {
    return { ok: false, response: memberError('INVALID_JSON') }
  }
  const rawBytes = event.isBase64Encoded
    ? Buffer.from(event.body, 'base64')
    : Buffer.from(event.body, 'utf8')
  if (rawBytes.length > MEMBER_LIMITS.bodyMaxBytes) {
    return { ok: false, response: memberError('PAYLOAD_TOO_LARGE') }
  }
  const text = rawBytes.toString('utf8')

  try {
    return { ok: true, value: JSON.parse(text) }
  } catch {
    return { ok: false, response: memberError('INVALID_JSON') }
  }
}
