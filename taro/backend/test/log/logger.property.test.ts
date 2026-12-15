/**
 * Property 3: 로그는 허용된 필드만 담고 입력, 모델 응답, 오류 메시지를 담지 않는다
 *
 * **Validates: Requirements 5.2, 5.3, 5.4, 8.11, 10.4, 14.3**
 */
import fc from 'fast-check'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReportResult } from '../../shared/apiContract'
import { createBedrockPort } from '../../src/bedrock/client'
import type { ModelConfig } from '../../src/config/modelConfig'
import type { BedrockPort, HandlerEvent } from '../../src/handlers/createHandler'
import { createHandler } from '../../src/handlers/createHandler'
import {
  ALLOWED_LOG_KEYS,
  EMF_NAMESPACE,
  buildMetricsLine,
  createLogger,
  errorNameOf,
  sanitizeRequestEvent,
} from '../../src/log/logger'

const NUM_RUNS = 200

// 서로 다른 출처의 고유 표식. 로그 어디에도 나타나면 안 된다.
const MARK_INPUT = 'ZQINPUTMARK4471'
const MARK_MODEL = 'ZQMODELMARK9082'
const MARK_ERROR = 'ZQERRORMARK3356'
const MARK_PROMPT = 'ZQPROMPTMARK5519'
const MARKERS = [MARK_INPUT, MARK_MODEL, MARK_ERROR, MARK_PROMPT]

const METRIC_KEYS = ['BedrockInvocations', 'BedrockFailures', 'BedrockThrottles']
const FORBIDDEN_KEYS = new Set([
  'ip',
  'sourceIp',
  'userAgent',
  'headers',
  'body',
  'message',
  'stack',
  'cause',
  'prompt',
  'input',
  'text',
  'response',
])

const config: ModelConfig = {
  modelId: 'amazon.nova-lite-v1:0',
  maxOutputTokens: 2000,
  temperature: 0.4,
  bedrockTimeoutMs: 22000,
  retryAfterSeconds: 11,
}

// ---------------------------------------------------------------------------
// console 출력과 logger 출력을 모두 수집한다.
// ---------------------------------------------------------------------------

const CONSOLE_METHODS = ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const
let consoleLines: string[] = []

beforeEach(() => {
  consoleLines = []
  for (const method of CONSOLE_METHODS) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      consoleLines.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '))
    })
  }
})

afterEach(() => {
  vi.restoreAllMocks()
})

function assertLogLines(lines: string[]) {
  const all = lines.join('\n')
  for (const marker of MARKERS) expect(all).not.toContain(marker)

  for (const line of lines) {
    const parsed = JSON.parse(line) as Record<string, unknown>
    if ('_aws' in parsed) {
      // 지표 줄: 차원이 비어 있고 지표 세 개만 있다.
      expect(Object.keys(parsed).sort()).toEqual(['_aws', ...METRIC_KEYS].sort())
      const metric = (parsed._aws as { CloudWatchMetrics: { Namespace: string; Dimensions: unknown }[] })
        .CloudWatchMetrics[0]
      expect(metric.Namespace).toBe(EMF_NAMESPACE)
      expect(metric.Dimensions).toEqual([[]])
      for (const key of METRIC_KEYS) {
        expect(Number.isFinite(parsed[key])).toBe(true)
        expect(parsed[key] as number).toBeGreaterThanOrEqual(0)
      }
    } else {
      // 요청 줄: 허용된 키만 있다.
      for (const key of Object.keys(parsed)) {
        expect(ALLOWED_LOG_KEYS as readonly string[]).toContain(key)
        expect(FORBIDDEN_KEYS.has(key)).toBe(false)
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 처리 경로 생성기
// ---------------------------------------------------------------------------

const validResult = (summary: string): ReportResult => ({
  analysis: { summary, achievements: ['a1', 'a2'], lessons: ['l1', 'l2'] },
  goals: [1, 2, 3].map((i) => ({ title: `t${i}`, reason: `r${i}`, tasks: ['x', 'y'] })),
})

const ERROR_NAMES = [
  'ThrottlingException',
  'AbortError',
  'TimeoutError',
  'ModelTimeoutException',
  'ServiceUnavailableException',
  'InternalServerException',
  'ModelNotReadyException',
  'ServiceQuotaExceededException',
  'ModelErrorException',
  'AccessDeniedException',
  'ValidationException',
  'ResourceNotFoundException',
  'WeirdUnknownError',
  'Error',
] as const

type Throwable = () => unknown

/** 이름 외의 모든 곳(message, stack, cause, 추가 속성)에 표식을 넣은 예외를 만든다. */
const throwable: fc.Arbitrary<Throwable> = fc.oneof(
  fc
    .record({
      name: fc.constantFrom(...ERROR_NAMES),
      noise: fc.string({ maxLength: 40 }),
      withStatus: fc.boolean(),
    })
    .map(({ name, noise, withStatus }): Throwable => () => {
      const error = new Error(`${MARK_ERROR} ${noise}`, { cause: new Error(MARK_ERROR) })
      error.name = name
      error.stack = `${name}: ${MARK_ERROR}\n    at ${MARK_ERROR}`
      Object.assign(error, {
        $response: { body: MARK_ERROR },
        body: MARK_ERROR,
        ...(withStatus ? { $metadata: { httpStatusCode: 429, requestId: MARK_ERROR } } : {}),
      })
      return error
    }),
  fc.constantFrom<Throwable>(
    () => MARK_ERROR,
    () => ({ message: MARK_ERROR, name: 'NotAnError' }),
    () => ({ toString: () => MARK_ERROR }),
    () => new Error(MARK_ERROR),
  ),
)

type PathCase = {
  label: string
  event: HandlerEvent
  bedrock: () => BedrockPort
}

const validBody = (extra: Record<string, string> = {}) =>
  JSON.stringify({
    achievements: `${MARK_INPUT} achievements`,
    regrets: `${MARK_INPUT} regrets`,
    goals: `${MARK_INPUT} goals`,
    ...extra,
  })

const jsonHeaders = { 'content-type': 'application/json' }
const eventOf = (body: string, headers: Record<string, string> = jsonHeaders): HandlerEvent => ({
  headers,
  body,
  isBase64Encoded: false,
  requestContext: { requestId: 'req-1' },
})

const portReturning = (text: string, stopReason = 'end_turn'): (() => BedrockPort) => () => ({
  async converse() {
    return { text, stopReason }
  },
})

const unusedPort = (): BedrockPort => ({
  async converse() {
    throw new Error(MARK_ERROR)
  },
})

const pathCase: fc.Arbitrary<PathCase> = fc.oneof(
  // 성공: 모델 응답에 표식이 있어도 로그에는 나오지 않는다.
  fc.constant<PathCase>({
    label: 'success',
    event: eventOf(validBody()),
    bedrock: portReturning(JSON.stringify(validResult(MARK_MODEL))),
  }),
  // 결과 파싱 실패: 모델 출력은 스키마에 맞지 않는다.
  fc
    .constantFrom(
      `not json ${MARK_MODEL}`,
      JSON.stringify({ analysis: MARK_MODEL }),
      `\`\`\`json\n{"x":"${MARK_MODEL}"}\n\`\`\``,
      JSON.stringify({ ...validResult(MARK_MODEL), extra: MARK_MODEL }),
    )
    .map<PathCase>((text) => ({
      label: 'parse-failure',
      event: eventOf(validBody()),
      bedrock: portReturning(text),
    })),
  fc.constant<PathCase>({
    label: 'max-tokens',
    event: eventOf(validBody()),
    bedrock: portReturning(MARK_MODEL, 'max_tokens'),
  }),
  // 처리 중 예외: 모델이 문자열이 아닌 값을 돌려줘 최상위 catch로 간다.
  fc.constant<PathCase>({
    label: 'handler-exception',
    event: eventOf(validBody()),
    bedrock: () => ({
      async converse() {
        return { text: { [MARK_MODEL]: MARK_MODEL } as never, stopReason: 'end_turn' }
      },
    }),
  }),
  // 검증 실패 계열
  fc.constant<PathCase>({
    label: 'validation-failure',
    event: eventOf(validBody({ [`extra${MARK_INPUT}`]: MARK_INPUT })),
    bedrock: unusedPort,
  }),
  fc.constant<PathCase>({
    label: 'invalid-json',
    event: eventOf(`{"achievements": "${MARK_INPUT}`),
    bedrock: unusedPort,
  }),
  fc.constant<PathCase>({
    label: 'wrong-content-type',
    event: eventOf(validBody(), { 'content-type': `text/plain; ${MARK_INPUT}` }),
    bedrock: unusedPort,
  }),
  fc.constant<PathCase>({
    label: 'body-too-large',
    event: eventOf(`${MARK_INPUT}${'a'.repeat(17000)}`),
    bedrock: unusedPort,
  }),
  // Bedrock 오류: 포트가 직접 던지는 경우와 실제 어댑터를 거치는 경우
  throwable.map<PathCase>((make) => ({
    label: 'bedrock-error-port',
    event: eventOf(validBody()),
    bedrock: () => ({
      async converse() {
        throw make()
      },
    }),
  })),
  throwable.map<PathCase>((make) => ({
    label: 'bedrock-error-adapter',
    event: eventOf(validBody()),
    bedrock: () =>
      createBedrockPort({
        timeoutMs: 1000,
        client: {
          async send() {
            throw make()
          },
        },
      }),
  })),
)

describe('Property 3: 로그 안전성 (핸들러 전체 경로)', () => {
  it('모든 로그와 console 출력에 표식이 없고, 요청 줄의 키는 허용 목록 안에 있으며, 지표 차원은 비어 있다', async () => {
    await fc.assert(
      fc.asyncProperty(pathCase, async (c) => {
        consoleLines = []
        // 기본 작성기(console.log)를 쓰는 실제 로거를 연결한다.
        const handler = createHandler({
          bedrock: c.bedrock(),
          config,
          logger: createLogger(undefined, () => 1700000000000),
          now: () => 0,
        })

        const response = await handler(c.event)

        expect(response.statusCode).toBeGreaterThanOrEqual(200)
        // 요청마다 요청 줄은 정확히 한 줄이다.
        const requestLines = consoleLines.filter((line) => !line.includes('"_aws"'))
        expect(requestLines).toHaveLength(1)
        assertLogLines(consoleLines)
        // 응답 본문도 오류 메시지와 입력을 되풀이하지 않는다(성공 응답의 모델 결과는 예외).
        if (response.statusCode !== 200) {
          for (const marker of MARKERS) expect(response.body).not.toContain(marker)
        }
      }),
      { numRuns: NUM_RUNS },
    )
  })

  it('요청 줄에는 요청자 IP 등 허용되지 않은 필드가 없다', async () => {
    await fc.assert(
      fc.asyncProperty(pathCase, async (c) => {
        consoleLines = []
        const handler = createHandler({
          bedrock: c.bedrock(),
          config,
          logger: createLogger(undefined, () => 0),
          now: () => 0,
        })
        await handler({
          ...c.event,
          // 로그에 남기면 안 되는 값들을 이벤트에 실어 보낸다.
          requestContext: {
            requestId: 'req-1',
            ...({ http: { sourceIp: '203.0.113.9', userAgent: MARK_INPUT } } as object),
          },
        } as HandlerEvent)
        const all = consoleLines.join('\n')
        expect(all).not.toContain('203.0.113.9')
        expect(all).not.toMatch(/sourceIp|userAgent/i)
      }),
      { numRuns: NUM_RUNS },
    )
  })
})

// ---------------------------------------------------------------------------
// logger 규칙 자체 (참조 모델과 비교)
// ---------------------------------------------------------------------------

const STRING_KEYS = ['requestId', 'route', 'errorCode', 'errorName'] as const

/** 문서화된 규칙을 그대로 옮긴 참조 모델이다. */
function referenceSanitize(source: Record<string, unknown>): Record<string, string | number> {
  const out: Record<string, string | number> = {}
  for (const key of ALLOWED_LOG_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(source, key)) continue
    const value = source[key]
    if ((STRING_KEYS as readonly string[]).includes(key)) {
      if (typeof value === 'string') out[key] = value.slice(0, 200)
    } else if (typeof value === 'number' && Number.isFinite(value)) {
      out[key] = value
    }
  }
  return out
}

const messyValue: fc.Arbitrary<unknown> = fc.oneof(
  fc.string({ maxLength: 500 }),
  fc.string({ minLength: 201, maxLength: 600 }),
  fc.integer(),
  fc.double({ noNaN: false }),
  fc.constantFrom(NaN, Infinity, -Infinity, -0, null, undefined, true, false),
  fc.array(fc.string(), { maxLength: 3 }),
  fc.dictionary(fc.string({ maxLength: 8 }), fc.string({ maxLength: 8 }), { maxKeys: 3 }),
)

const messyEvent: fc.Arbitrary<Record<string, unknown>> = fc
  .tuple(
    // 허용 키에 임의 타입의 값
    fc.record(
      Object.fromEntries(ALLOWED_LOG_KEYS.map((k) => [k, messyValue])) as Record<string, fc.Arbitrary<unknown>>,
      { requiredKeys: [] },
    ),
    // 허용되지 않은 키(민감한 이름 포함)에 표식이 든 값
    fc.dictionary(
      fc.oneof(
        fc.constantFrom('message', 'stack', 'cause', 'body', 'prompt', 'sourceIp', 'headers', 'input', 'response'),
        fc.string({ maxLength: 12 }),
      ),
      fc.oneof(fc.constant(MARK_INPUT), fc.constant(MARK_MODEL), fc.constant(MARK_ERROR), messyValue),
      { maxKeys: 8 },
    ),
  )
  .map(([allowed, extra]) => {
    // 허용 키와 같은 이름의 추가 값이 덮어쓰지 않도록 허용 키를 나중에 합친다.
    const merged: Record<string, unknown> = { ...extra, ...allowed }
    return merged
  })

describe('Property 3: logger 규칙', () => {
  it('요청 이벤트는 참조 모델과 같은 결과만 기록하고, 허용되지 않은 키의 값은 나타나지 않는다', () => {
    fc.assert(
      fc.property(messyEvent, (event) => {
        const lines: string[] = []
        const logger = createLogger((line) => lines.push(line), () => 0)
        logger.request(event as never)

        expect(lines).toHaveLength(1)
        const parsed = JSON.parse(lines[0]) as Record<string, unknown>
        // JSON 직렬화를 거치므로 -0은 0이 된다. 참조 결과도 같은 경로로 비교한다.
        expect(parsed).toEqual(JSON.parse(JSON.stringify(referenceSanitize(event))))
        expect(JSON.parse(JSON.stringify(sanitizeRequestEvent(event)))).toEqual(parsed)

        for (const key of Object.keys(parsed)) expect(ALLOWED_LOG_KEYS as readonly string[]).toContain(key)
        // 문자열은 200자 이하이고 숫자는 유한하다.
        for (const value of Object.values(parsed)) {
          if (typeof value === 'string') expect(value.length).toBeLessThanOrEqual(200)
          else expect(Number.isFinite(value)).toBe(true)
        }
        // 허용되지 않은 키에 담긴 표식은 나타나지 않는다. 허용 키의 값이 표식이면 그 키는 허용 키다.
        const allowedValues = new Set(Object.values(parsed))
        for (const marker of MARKERS) {
          if (!allowedValues.has(marker)) expect(lines[0]).not.toContain(marker)
        }
      }),
      { numRuns: 300 },
    )
  })

  it('입력이 객체가 아니면 빈 객체를 기록한다', () => {
    fc.assert(
      fc.property(
        fc.oneof(fc.constant(null), fc.constant(undefined), fc.string(), fc.integer(), fc.boolean()),
        (value) => {
          expect(sanitizeRequestEvent(value)).toEqual({})
        },
      ),
      { numRuns: 100 },
    )
  })

  it('errorNameOf는 이름만 읽고 200자로 자르며 message, stack, cause에 접근하지 않는다', () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.string({ maxLength: 400 }),
          fc.constant(''),
          fc.constant(undefined),
          fc.integer(),
        ),
        (name) => {
          let touched = false
          const guarded = {
            name,
            get message(): string {
              touched = true
              return MARK_ERROR
            },
            get stack(): string {
              touched = true
              return MARK_ERROR
            },
            get cause(): unknown {
              touched = true
              return MARK_ERROR
            },
          }
          const result = errorNameOf(guarded)
          expect(touched).toBe(false)
          expect(result.length).toBeLessThanOrEqual(200)
          expect(result.length).toBeGreaterThan(0)
          if (typeof name === 'string' && name.length > 0) expect(result).toBe(name.slice(0, 200))
          else expect(result).toBe('UnknownError')
          expect(result).not.toContain(MARK_ERROR)
        },
      ),
      { numRuns: 200 },
    )
    for (const value of [null, undefined, 'text', 42, true]) {
      expect(errorNameOf(value)).toBe('UnknownError')
    }
  })

  it('지표 줄은 임의의 입력에서도 차원이 비고 지표 세 개만 유한한 0 이상 숫자로 담는다', () => {
    const countValue = fc.oneof(
      fc.integer({ min: -5, max: 1000 }),
      fc.double(),
      fc.constantFrom(NaN, Infinity, -Infinity, undefined, null, '3', MARK_INPUT),
    )
    fc.assert(
      fc.property(
        fc.record({ invocations: countValue, failures: countValue, throttles: countValue }, { requiredKeys: [] }),
        fc.dictionary(fc.string({ maxLength: 10 }), fc.constant(MARK_INPUT), { maxKeys: 4 }),
        fc.integer({ min: 0, max: 2 ** 40 }),
        (counts, extra, nowMs) => {
          const line = buildMetricsLine({ ...extra, ...counts } as never, nowMs)
          expect(line).not.toContain(MARK_INPUT)
          assertLogLines([line])
          const parsed = JSON.parse(line)
          expect(parsed._aws.Timestamp).toBe(nowMs)
          expect(parsed._aws.CloudWatchMetrics[0].Metrics.map((m: { Name: string }) => m.Name)).toEqual(METRIC_KEYS)
        },
      ),
      { numRuns: 300 },
    )
  })
})
