/**
 * Property 8: Bedrock 오류는 정해진 상태와 429 규격으로 변환된다
 *
 * **Validates: Requirements 3.7, 8.8, 8.12, 8.13**
 */
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { ErrorCode } from '../../shared/apiContract'
import { MAX_RETRY_AFTER_SECONDS } from '../../shared/retryAfter'
import type { ModelConfig } from '../../src/config/modelConfig'
import { createHandler } from '../../src/handlers/createHandler'
import type { Logger } from '../../src/log/logger'
import { mapBedrockError } from '../../src/pipeline/errors'

const MARKER = 'ZQBEDROCKERR6613'

// ---------------------------------------------------------------------------
// 설계의 오류 매핑 표(독립 기대값)
// ---------------------------------------------------------------------------

type Expected = { status: number; code: ErrorCode; metric: 'BedrockThrottles' | 'BedrockFailures' }

const THROTTLED: Expected = { status: 429, code: 'MODEL_THROTTLED', metric: 'BedrockThrottles' }
const UNAVAILABLE: Expected = { status: 503, code: 'MODEL_UNAVAILABLE', metric: 'BedrockFailures' }
const INTERNAL: Expected = { status: 500, code: 'INTERNAL', metric: 'BedrockFailures' }

// 일반 객체로 조회하면 `toString`, `constructor`, `__proto__`, `hasOwnProperty` 같은 이름이
// Object.prototype의 상속 속성으로 읽혀 기대값이 어긋난다. 기대값 표는 Map으로 두어 자체 항목만 조회한다.
const TABLE_ENTRIES: Record<string, Expected> = {
  ThrottlingException: THROTTLED,
  AbortError: UNAVAILABLE,
  TimeoutError: UNAVAILABLE,
  ModelTimeoutException: UNAVAILABLE,
  ServiceUnavailableException: UNAVAILABLE,
  InternalServerException: UNAVAILABLE,
  ModelNotReadyException: UNAVAILABLE,
  ServiceQuotaExceededException: UNAVAILABLE,
  ModelErrorException: UNAVAILABLE,
  AccessDeniedException: INTERNAL,
  ValidationException: INTERNAL,
  ResourceNotFoundException: INTERNAL,
}
const TABLE: ReadonlyMap<string, Expected> = new Map(Object.entries(TABLE_ENTRIES))
const KNOWN_NAMES = [...TABLE.keys()]

/** 표에 있는 이름이면 그 기대값, 없는 이름(상속 속성 이름 포함)은 500 INTERNAL이다. */
const expectedFor = (name: string): Expected => TABLE.get(name) ?? INTERNAL

// 정의된 Bedrock 오류 이름이 아닌, Object.prototype에서 상속되는 이름들
const PROTOTYPE_NAMES = [
  'toString',
  'constructor',
  '__proto__',
  'hasOwnProperty',
  'isPrototypeOf',
  'propertyIsEnumerable',
  'toLocaleString',
  'valueOf',
  '__defineGetter__',
  '__lookupGetter__',
] as const

// ---------------------------------------------------------------------------
// 생성기
// ---------------------------------------------------------------------------

const retryAfter = fc.integer({ min: 1, max: MAX_RETRY_AFTER_SECONDS })

/** 표에 없는 이름. 표 이름과 대소문자만 다른 이름, 접두사·접미사가 붙은 이름도 포함한다. */
const unknownName: fc.Arbitrary<string> = fc.oneof(
  fc.string({ maxLength: 40 }),
  fc.string({ unit: 'binary', maxLength: 20 }),
  fc.constantFrom(...KNOWN_NAMES).map((n) => n.toLowerCase()),
  fc.constantFrom(...KNOWN_NAMES).map((n) => n.toUpperCase()),
  fc.constantFrom(...KNOWN_NAMES).map((n) => ` ${n}`),
  fc.constantFrom(...KNOWN_NAMES).map((n) => `${n} `),
  fc.constantFrom(...KNOWN_NAMES).map((n) => `${n}X`),
  fc.constantFrom(...KNOWN_NAMES).map((n) => n.slice(0, -1)),
  fc.constantFrom('', 'Error', 'TypeError', 'UnknownError', 'ThrottledException', 'TooManyRequestsException'),
  fc.constantFrom(...PROTOTYPE_NAMES),
).filter((n) => !KNOWN_NAMES.includes(n))

/** 이름을 제외한 모든 곳(message, stack, cause, 추가 속성)에 표식을 넣은 오류. */
function sensitiveError(name: string, extra: boolean): Error {
  const error = new Error(`${MARKER} message`, { cause: new Error(`${MARKER} cause`) })
  error.name = name
  error.stack = `${name}: ${MARKER}\n    at ${MARKER}`
  Object.assign(error, {
    body: MARKER,
    $response: { body: MARKER, headers: { 'x-secret': MARKER } },
    ...(extra ? { $metadata: { httpStatusCode: 429, requestId: MARKER }, code: MARKER } : {}),
  })
  return error
}

/** 오류로 보이지 않는 예외와 이름이 없는 예외. 모두 500 INTERNAL이어야 한다. */
const odd: fc.Arbitrary<unknown> = fc.oneof(
  fc.constantFrom(undefined, null, 0, 1, NaN, true, false, MARKER, Symbol(MARKER), 10n),
  fc.string({ maxLength: 30 }).map((s) => `${MARKER}${s}`),
  fc.array(fc.string({ maxLength: 5 }), { maxLength: 3 }),
  fc.constant(() => MARKER),
  // 이름이 없거나 문자열이 아닌 객체
  fc.constantFrom<unknown>(
    {},
    { message: MARKER },
    { name: undefined, message: MARKER },
    { name: null, message: MARKER },
    { name: 42, message: MARKER },
    { name: ['ThrottlingException'], message: MARKER },
    { name: { toString: () => 'ThrottlingException' }, message: MARKER },
    { Name: 'ThrottlingException' },
    { code: 'ThrottlingException', message: MARKER },
    { $metadata: { httpStatusCode: 429 }, message: MARKER },
    Object.create(null),
    new Map([[MARKER, MARKER]]),
  ),
)

/** name 속성에 접근하면 예외가 나는 오류. message, stack, cause 접근도 예외이며 표식을 담는다. */
const hostileError: fc.Arbitrary<() => unknown> = fc.constantFrom<() => unknown>(
  () =>
    new Proxy(
      {},
      {
        get() {
          throw new Error(MARKER)
        },
      },
    ),
  () => ({
    get name(): string {
      throw new Error(MARKER)
    },
    message: MARKER,
  }),
  () =>
    Object.defineProperty(new Error(MARKER), 'name', {
      get() {
        throw new TypeError(MARKER)
      },
    }),
  () =>
    Object.create(null, {
      name: {
        get() {
          throw MARKER
        },
      },
    }),
)

// ---------------------------------------------------------------------------
// mapBedrockError 단위 속성
// ---------------------------------------------------------------------------

// 회귀: fast-check가 `name: "toString"`을 뽑았을 때 일반 객체 기대값 표가 Object.prototype.toString을 읽어
// 기대값이 깨졌다(운영 코드는 영향 없음). 상속 속성 이름은 정의된 Bedrock 오류가 아니므로 모두 500 INTERNAL이다.
describe('Property 8 회귀: Object.prototype 상속 속성 이름', () => {
  it('기대값 표는 상속 속성 이름을 항목으로 취급하지 않는다(테스트 오라클)', () => {
    for (const name of PROTOTYPE_NAMES) {
      expect(TABLE.has(name), name).toBe(false)
      expect(expectedFor(name), name).toBe(INTERNAL)
      expect(expectedFor(name).status, name).toBe(500)
    }
    // 일반 객체로 조회하면 상속 속성이 읽힌다는 것이 원인이었다.
    const plain: Record<string, Expected> = { ...TABLE_ENTRIES }
    expect(plain.toString).toBeDefined()
    expect(plain.toString ?? INTERNAL).not.toBe(INTERNAL)
  })

  it.each(PROTOTYPE_NAMES)('mapBedrockError: 오류 이름이 %s이면 500 INTERNAL이고 Retry-After가 없다', (name) => {
    for (const make of [() => sensitiveError(name, false), () => sensitiveError(name, true), () => ({ name, message: MARKER })]) {
      const result = mapBedrockError(make(), 30)
      expect(result.status).toBe(500)
      expect(result.body).toEqual({ error: { code: 'INTERNAL' } })
      expect(result.headers).toEqual({})
      expect(result.metric).toBe('BedrockFailures')
      expect(JSON.stringify(result)).not.toContain(MARKER)
    }
  })

  it.each(PROTOTYPE_NAMES)('createHandler: 오류 이름이 %s이면 500 INTERNAL, BedrockFailures 1회, 재던짐 없음', async (name) => {
    for (const seconds of [1, 15, 120]) {
      const { handler, logs, metrics } = run(sensitiveError(name, true), seconds)
      const response = await handler(event)

      expect(response.statusCode).toBe(500)
      expect(JSON.parse(response.body)).toEqual({ error: { code: 'INTERNAL' } })
      expect(response.headers['Retry-After']).toBeUndefined()
      expect(metrics).toEqual([{ invocations: 1 }, { failures: 1 }])
      expect(response.body).not.toContain(MARKER)
      expect(logs.join('\n')).not.toContain(MARKER)
    }
  })

  it('이름이 상속 속성인 오류도 속성 테스트의 알 수 없는 이름 생성기에 포함된다', () => {
    const sampled = fc.sample(unknownName, { numRuns: 2000, seed: 1 })
    for (const name of PROTOTYPE_NAMES) expect(sampled, name).toContain(name)
  })
})

describe('Property 8: name getter가 예외를 던지는 경우', () => {
  it('mapBedrockError는 예외를 던지지 않고 UnknownError와 같게 500 INTERNAL, BedrockFailures로 처리한다', () => {
    fc.assert(
      fc.property(hostileError, retryAfter, (make, seconds) => {
        expect(() => mapBedrockError(make(), seconds)).not.toThrow()
        const result = mapBedrockError(make(), seconds)
        const baseline = mapBedrockError({ name: 'UnknownError' }, seconds)
        expect(result).toEqual(baseline)
        expect(result.status).toBe(500)
        expect(result.body).toEqual({ error: { code: 'INTERNAL' } })
        expect(result.headers).toEqual({})
        expect(result.metric).toBe('BedrockFailures')
        expect(JSON.stringify(result)).not.toContain(MARKER)
      }),
      { numRuns: 200 },
    )
  })
})

describe('Property 8: mapBedrockError', () => {
  it('표에 있는 모든 오류 이름은 정해진 상태, 코드, 지표로 변환된다', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...KNOWN_NAMES),
        retryAfter,
        fc.boolean(),
        (name, seconds, extra) => {
          const expected = expectedFor(name)
          const result = mapBedrockError(sensitiveError(name, extra), seconds)

          expect(result.status).toBe(expected.status)
          expect(result.body).toEqual({ error: { code: expected.code } })
          expect(result.metric).toBe(expected.metric)
          expect(JSON.stringify(result)).not.toContain(MARKER)
        },
      ),
      { numRuns: 300 },
    )
  })

  it('Retry-After는 429에서만, 설정값과 같은 양의 정수 문자열로 붙는다', () => {
    fc.assert(
      fc.property(
        fc.oneof(fc.constantFrom(...KNOWN_NAMES), unknownName),
        retryAfter,
        (name, seconds) => {
          const result = mapBedrockError(sensitiveError(name, false), seconds)
          if (result.status === 429) {
            expect(name).toBe('ThrottlingException')
            expect(result.headers).toEqual({ 'Retry-After': String(seconds) })
            expect(result.headers['Retry-After']).toMatch(/^[1-9][0-9]*$/)
            expect(Number(result.headers['Retry-After'])).toBe(seconds)
            expect(Number(result.headers['Retry-After'])).toBeGreaterThanOrEqual(1)
            expect(Number(result.headers['Retry-After'])).toBeLessThanOrEqual(MAX_RETRY_AFTER_SECONDS)
          } else {
            expect(result.headers).toEqual({})
          }
        },
      ),
      { numRuns: 300 },
    )
  })

  it('표에 없는 이름은 500 INTERNAL이고 Retry-After가 없다(이름이 비슷해도 같다)', () => {
    fc.assert(
      fc.property(unknownName, retryAfter, fc.boolean(), (name, seconds, extra) => {
        const result = mapBedrockError(sensitiveError(name, extra), seconds)
        expect(result.status).toBe(500)
        expect(result.body).toEqual({ error: { code: 'INTERNAL' } })
        expect(result.metric).toBe('BedrockFailures')
        expect(result.headers).toEqual({})
        expect(JSON.stringify(result)).not.toContain(MARKER)
      }),
      { numRuns: 300 },
    )
  })

  it('오류가 아닌 값, 이름이 없는 객체, 이름이 문자열이 아닌 객체는 예외 없이 500 INTERNAL이다', () => {
    fc.assert(
      fc.property(odd, retryAfter, (value, seconds) => {
        expect(() => mapBedrockError(value, seconds)).not.toThrow()
        const result = mapBedrockError(value, seconds)
        expect(result.status).toBe(500)
        expect(result.body).toEqual({ error: { code: 'INTERNAL' } })
        expect(result.headers).toEqual({})
        expect(result.metric).toBe('BedrockFailures')
        expect(JSON.stringify(result)).not.toContain(MARKER)
      }),
      { numRuns: 300 },
    )
  })

  it('message, stack, cause 같은 이름 외 속성은 읽지 않는다', () => {
    fc.assert(
      fc.property(fc.constantFrom(...KNOWN_NAMES, 'Other'), retryAfter, (name, seconds) => {
        let touched = false
        const guarded = {
          name,
          get message(): string {
            touched = true
            return MARKER
          },
          get stack(): string {
            touched = true
            return MARKER
          },
          get cause(): unknown {
            touched = true
            return MARKER
          },
        }
        mapBedrockError(guarded, seconds)
        expect(touched).toBe(false)
      }),
      { numRuns: 100 },
    )
  })

  it('결과 객체의 모양은 항상 status, body, headers, metric뿐이다', () => {
    fc.assert(
      fc.property(fc.oneof(odd, fc.constantFrom(...KNOWN_NAMES).map((n) => sensitiveError(n, true))), retryAfter, (v, s) => {
        const result = mapBedrockError(v, s)
        expect(Object.keys(result).sort()).toEqual(['body', 'headers', 'metric', 'status'])
        expect(Object.keys(result.body)).toEqual(['error'])
        expect(Object.keys(result.body.error)).toEqual(['code'])
      }),
      { numRuns: 200 },
    )
  })
})

// ---------------------------------------------------------------------------
// 핸들러 응답
// ---------------------------------------------------------------------------

const event = {
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ achievements: 'a', regrets: 'r', goals: 'g' }),
  requestContext: { requestId: 'req-1' },
}

function run(thrown: unknown, retryAfterSeconds: number) {
  let calls = 0
  const logs: string[] = []
  const metrics: Parameters<Logger['metrics']>[0][] = []
  const config: ModelConfig = {
    modelId: 'amazon.nova-lite-v1:0',
    maxOutputTokens: 2000,
    temperature: 0.4,
    bedrockTimeoutMs: 22000,
    retryAfterSeconds,
  }
  const handler = createHandler({
    bedrock: {
      async converse() {
        calls += 1
        throw thrown
      },
    },
    config,
    logger: {
      request: (e) => logs.push(JSON.stringify(e)),
      metrics: (m) => {
        metrics.push(m)
        logs.push(JSON.stringify(m))
      },
    },
    now: () => 0,
  })
  return { handler, calls: () => calls, logs, metrics }
}

describe('Property 8: 핸들러 응답', () => {
  it('모든 Bedrock 실패 종류와 RETRY_AFTER_SECONDS(1~120)에서 표의 상태, 코드, Retry-After 규격을 지킨다', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.oneof(
          fc.constantFrom(...KNOWN_NAMES).map((name) => ({ name, thrown: sensitiveError(name, true) })),
          unknownName.map((name) => ({ name, thrown: sensitiveError(name, true) })),
          odd.map((thrown) => ({ name: '', thrown })),
        ),
        retryAfter,
        async ({ name, thrown }, seconds) => {
          const expected = expectedFor(name)
          const { handler, calls, logs, metrics } = run(thrown, seconds)

          const response = await handler(event)

          expect(calls()).toBe(1)
          expect(response.statusCode).toBe(expected.status)
          expect(JSON.parse(response.body)).toEqual({ error: { code: expected.code } })

          if (response.statusCode === 429) {
            expect(response.headers['Retry-After']).toBe(String(seconds))
          } else {
            expect(response.headers['Retry-After']).toBeUndefined()
          }
          // 429가 아닌 응답에는 Retry-After와 그 밖의 추가 헤더가 없다.
          expect(Object.keys(response.headers).sort()).toEqual(
            response.statusCode === 429
              ? ['Cache-Control', 'Content-Type', 'Retry-After']
              : ['Cache-Control', 'Content-Type'],
          )

          // 지표: 호출 1건과 실패 종류별 1건
          expect(metrics).toEqual([
            { invocations: 1 },
            expected.metric === 'BedrockThrottles' ? { throttles: 1 } : { failures: 1 },
          ])

          // 응답 본문, 헤더, 로그에 입력, 모델 응답, 오류 메시지가 없다.
          expect(response.body).not.toContain(MARKER)
          expect(JSON.stringify(response.headers)).not.toContain(MARKER)
          expect(logs.join('\n')).not.toContain(MARKER)
        },
      ),
      { numRuns: 400 },
    )
  })

  it('이름을 읽다가 예외가 나는 적대적 오류도 500 INTERNAL이고 호출 1회와 실패 1회가 기록되며 Retry-After가 없다', async () => {
    await fc.assert(
      fc.asyncProperty(retryAfter, hostileError, async (seconds, make) => {
        const { handler, logs, metrics } = run(make(), seconds)
        const response = await handler(event)

        expect(response.statusCode).toBe(500)
        expect(JSON.parse(response.body)).toEqual({ error: { code: 'INTERNAL' } })
        expect(response.headers['Retry-After']).toBeUndefined()
        expect(Object.keys(response.headers).sort()).toEqual(['Cache-Control', 'Content-Type'])
        expect(metrics).toEqual([{ invocations: 1 }, { failures: 1 }])
        expect(response.body).not.toContain(MARKER)
        expect(JSON.stringify(response.headers)).not.toContain(MARKER)
        expect(logs.join('\n')).not.toContain(MARKER)
      }),
      { numRuns: 200 },
    )
  })
})
