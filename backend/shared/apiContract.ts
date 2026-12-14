export type ErrorCode =
  | 'INVALID_JSON'
  | 'VALIDATION_FAILED'
  | 'PAYLOAD_TOO_LARGE'
  | 'UNSUPPORTED_MEDIA_TYPE'
  | 'MODEL_THROTTLED'
  | 'MODEL_OUTPUT_INVALID'
  | 'MODEL_UNAVAILABLE'
  | 'INTERNAL'

export const ERROR_STATUS: Record<ErrorCode, number> = {
  INVALID_JSON: 400,
  VALIDATION_FAILED: 400,
  PAYLOAD_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  MODEL_THROTTLED: 429,
  MODEL_OUTPUT_INVALID: 502,
  MODEL_UNAVAILABLE: 503,
  INTERNAL: 500,
}

export type ApiViolation = { field: string; rule: string }

export type ApiErrorBody = {
  error: {
    code: ErrorCode
    violations?: ApiViolation[]
  }
}

export type ReportResult = {
  analysis: {
    summary: string
    achievements: string[]
    lessons: string[]
  }
  goals: Array<{
    title: string
    reason: string
    tasks: string[]
  }>
}
