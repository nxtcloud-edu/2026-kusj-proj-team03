import type { ApiErrorBody, ErrorCode } from '../../shared/apiContract'
import { ERROR_STATUS } from '../../shared/apiContract'

export type BedrockMetric = 'BedrockThrottles' | 'BedrockFailures'

export type MappedBedrockError = {
  status: number
  body: ApiErrorBody
  headers: Record<string, string>
  metric: BedrockMetric
}

const UNAVAILABLE_NAMES = new Set([
  'AbortError',
  'TimeoutError',
  'ModelTimeoutException',
  'ServiceUnavailableException',
  'InternalServerException',
  'ModelNotReadyException',
  'ServiceQuotaExceededException',
  'ModelErrorException',
])

// name getter가 예외를 던져도 이 함수는 던지지 않는다. 읽지 못하면 빈 이름(알 수 없는 오류)이다.
function errorName(error: unknown): string {
  try {
    if (typeof error === 'object' && error !== null) {
      const name = (error as { name?: unknown }).name
      if (typeof name === 'string') return name
    }
  } catch {
    // 이름을 읽지 못한 경우. 예외 내용은 사용하지 않는다.
  }
  return ''
}

function build(code: ErrorCode, metric: BedrockMetric, headers: Record<string, string> = {}): MappedBedrockError {
  return { status: ERROR_STATUS[code], body: { error: { code } }, headers, metric }
}

// 오류 이름만 보고 분류한다. 메시지, 입력, 모델 응답은 결과에 넣지 않는다.
export function mapBedrockError(error: unknown, retryAfterSeconds: number): MappedBedrockError {
  const name = errorName(error)
  if (name === 'ThrottlingException') {
    return build('MODEL_THROTTLED', 'BedrockThrottles', { 'Retry-After': String(retryAfterSeconds) })
  }
  if (UNAVAILABLE_NAMES.has(name)) {
    return build('MODEL_UNAVAILABLE', 'BedrockFailures')
  }
  return build('INTERNAL', 'BedrockFailures')
}
