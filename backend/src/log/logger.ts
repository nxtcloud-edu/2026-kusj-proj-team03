export const ALLOWED_LOG_KEYS = [
  'requestId',
  'route',
  'status',
  'durationMs',
  'errorCode',
  'errorName',
  'inputChars',
] as const

type AllowedKey = (typeof ALLOWED_LOG_KEYS)[number]

export type RequestLogEvent = {
  requestId?: string
  route?: string
  status?: number
  durationMs?: number
  errorCode?: string
  errorName?: string
  inputChars?: number
}

export type MetricCounts = {
  invocations?: number
  failures?: number
  throttles?: number
}

export type Logger = {
  request(event: RequestLogEvent): void
  metrics(counts: MetricCounts): void
}

export const EMF_NAMESPACE = 'Arcana/Report'

const METRIC_NAMES = {
  invocations: 'BedrockInvocations',
  failures: 'BedrockFailures',
  throttles: 'BedrockThrottles',
} as const

const STRING_KEYS: readonly AllowedKey[] = [
  'requestId',
  'route',
  'errorCode',
  'errorName',
]

const MAX_STRING_LENGTH = 200

/** 허용 키만 남기고 값은 문자열(길이 제한)이나 유한한 숫자일 때만 받는다. */
export function sanitizeRequestEvent(event: unknown): Record<string, string | number> {
  const out: Record<string, string | number> = {}
  if (typeof event !== 'object' || event === null) return out
  const source = event as Record<string, unknown>
  for (const key of ALLOWED_LOG_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(source, key)) continue
    const value = source[key]
    if (STRING_KEYS.includes(key)) {
      if (typeof value === 'string') out[key] = value.slice(0, MAX_STRING_LENGTH)
    } else if (typeof value === 'number' && Number.isFinite(value)) {
      out[key] = value
    }
  }
  return out
}

/** 오류 객체에서 이름만 꺼낸다. message와 stack은 읽지 않는다. */
export function errorNameOf(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    const name = (error as { name?: unknown }).name
    if (typeof name === 'string' && name.length > 0) {
      return name.slice(0, MAX_STRING_LENGTH)
    }
  }
  return 'UnknownError'
}

/** CloudWatch EMF 한 줄을 만든다. 차원은 두지 않는다. */
export function buildMetricsLine(counts: MetricCounts, nowMs: number): string {
  const keys = Object.keys(METRIC_NAMES) as (keyof typeof METRIC_NAMES)[]
  const values: Record<string, number> = {}
  for (const key of keys) {
    const raw = counts[key]
    values[METRIC_NAMES[key]] =
      typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : 0
  }
  return JSON.stringify({
    _aws: {
      Timestamp: nowMs,
      CloudWatchMetrics: [
        {
          Namespace: EMF_NAMESPACE,
          Dimensions: [[]],
          Metrics: keys.map((key) => ({
            Name: METRIC_NAMES[key],
            Unit: 'Count',
          })),
        },
      ],
    },
    ...values,
  })
}

export function createLogger(
  write: (line: string) => void = (line) => console.log(line),
  now: () => number = Date.now,
): Logger {
  return {
    request(event) {
      write(JSON.stringify(sanitizeRequestEvent(event)))
    },
    metrics(counts) {
      write(buildMetricsLine(counts, now()))
    },
  }
}
