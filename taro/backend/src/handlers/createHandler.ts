import type { ApiErrorBody, ErrorCode, ReportResult } from '../../shared/apiContract'
import { ERROR_STATUS } from '../../shared/apiContract'
import { REPORT_LIMITS } from '../../shared/reportLimits'
import { countCodePoints, validateReportRequest } from '../../shared/reportRequest'
import type { ModelConfig } from '../config/modelConfig'
import type { Logger } from '../log/logger'
import { errorNameOf } from '../log/logger'
import { mapBedrockError } from '../pipeline/errors'
import { parseReportResult } from '../pipeline/parseResult'
import { buildPrompt } from '../pipeline/prompt'

export interface BedrockPort {
  converse(req: {
    modelId: string
    system: string
    userText: string
    maxTokens: number
    temperature: number
    timeoutMs: number
  }): Promise<{ text: string; stopReason: string }>
}

export type HandlerDeps = {
  bedrock: BedrockPort
  config: ModelConfig
  logger: Logger
  now: () => number
}

// API Gateway HTTP API(payload v2)에서 쓰는 필드만 정의한다. AWS 타입 패키지에 의존하지 않는다.
export type HandlerEvent = {
  headers?: Record<string, string | undefined> | null
  body?: string | null
  isBase64Encoded?: boolean
  requestContext?: { requestId?: string } | null
}

export type HandlerResponse = {
  statusCode: number
  headers: Record<string, string>
  body: string
}

const ROUTE = 'POST /report'
const BASE_HEADERS = {
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
} as const

function isJsonContentType(headers: HandlerEvent['headers']): boolean {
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

type Outcome = {
  status: number
  body: unknown
  headers?: Record<string, string>
  errorCode?: ErrorCode
  inputChars?: number
}

function failure(
  code: ErrorCode,
  extra: { violations?: ApiErrorBody['error']['violations']; headers?: Record<string, string>; inputChars?: number } = {},
): Outcome {
  const body: ApiErrorBody = { error: { code } }
  if (extra.violations) body.error.violations = extra.violations
  return {
    status: ERROR_STATUS[code],
    body,
    headers: extra.headers,
    errorCode: code,
    inputChars: extra.inputChars,
  }
}

export function createHandler(deps: HandlerDeps) {
  const { bedrock, config, logger, now } = deps

  async function process(event: HandlerEvent): Promise<Outcome> {
    // 1. Content-Type
    if (!isJsonContentType(event.headers)) return failure('UNSUPPORTED_MEDIA_TYPE')

    // 2. 본문 크기와 base64 디코딩
    if (typeof event.body !== 'string' || event.body.length === 0) return failure('INVALID_JSON')
    const rawBytes = event.isBase64Encoded
      ? Buffer.from(event.body, 'base64')
      : Buffer.from(event.body, 'utf8')
    if (rawBytes.length > REPORT_LIMITS.bodyMaxBytes) return failure('PAYLOAD_TOO_LARGE')
    const text = rawBytes.toString('utf8')

    // 3. JSON 파싱
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      return failure('INVALID_JSON')
    }

    // 4. 스키마와 길이
    const validation = validateReportRequest(parsed)
    if (!validation.ok) {
      return failure('VALIDATION_FAILED', {
        violations: validation.violations.map((v) => ({ field: v.field, rule: v.rule })),
      })
    }
    const request = validation.value
    const inputChars =
      countCodePoints(request.achievements) +
      countCodePoints(request.regrets) +
      countCodePoints(request.goals)

    // 5. 프롬프트
    const prompt = buildPrompt(request)

    // 6. Bedrock 호출
    let output: { text: string; stopReason: string }
    logger.metrics({ invocations: 1 })
    try {
      output = await bedrock.converse({
        modelId: config.modelId,
        system: prompt.system,
        userText: prompt.userText,
        maxTokens: config.maxOutputTokens,
        temperature: config.temperature,
        timeoutMs: config.bedrockTimeoutMs,
      })
    } catch (error) {
      const mapped = mapBedrockError(error, config.retryAfterSeconds)
      logger.metrics(
        mapped.metric === 'BedrockThrottles' ? { throttles: 1 } : { failures: 1 },
      )
      return {
        status: mapped.status,
        body: mapped.body,
        headers: mapped.headers,
        errorCode: mapped.body.error.code,
        inputChars,
      }
    }

    // 7. 결과 파싱
    if (output.stopReason === 'max_tokens') return failure('MODEL_OUTPUT_INVALID', { inputChars })
    const result: ReportResult | null = parseReportResult(output.text)
    if (result === null) return failure('MODEL_OUTPUT_INVALID', { inputChars })

    // 8. 응답
    return { status: 200, body: result, inputChars }
  }

  return async function handler(event: HandlerEvent): Promise<HandlerResponse> {
    const startedAt = now()
    const requestId = event?.requestContext?.requestId
    let outcome: Outcome
    let errorName: string | undefined
    try {
      outcome = await process(event)
    } catch (error) {
      errorName = errorNameOf(error)
      outcome = failure('INTERNAL')
    }

    try {
      logger.request({
        requestId,
        route: ROUTE,
        status: outcome.status,
        durationMs: now() - startedAt,
        errorCode: outcome.errorCode,
        errorName,
        inputChars: outcome.inputChars,
      })
    } catch {
      // 로깅 실패가 응답을 막지 않는다.
    }

    return {
      statusCode: outcome.status,
      headers: { ...BASE_HEADERS, ...(outcome.headers ?? {}) },
      body: JSON.stringify(outcome.body),
    }
  }
}
