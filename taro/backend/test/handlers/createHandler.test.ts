import { describe, expect, it } from 'vitest'
import type { ReportResult } from '../../shared/apiContract'
import type { ModelConfig } from '../../src/config/modelConfig'
import type { BedrockPort, HandlerEvent } from '../../src/handlers/createHandler'
import { createHandler } from '../../src/handlers/createHandler'
import type { Logger } from '../../src/log/logger'

const config: ModelConfig = {
  modelId: 'amazon.nova-lite-v1:0',
  maxOutputTokens: 1234,
  temperature: 0.3,
  bedrockTimeoutMs: 17000,
  retryAfterSeconds: 7,
}

const validResult: ReportResult = {
  analysis: { summary: '요약입니다', achievements: ['성과1', '성과2'], lessons: ['교훈1', '교훈2'] },
  goals: [1, 2, 3].map((i) => ({
    title: `목표${i}`,
    reason: `이유${i}`,
    tasks: [`과제${i}-1`, `과제${i}-2`],
  })),
}

type ConverseReq = Parameters<BedrockPort['converse']>[0]

type ModelOutput = { text: string; stopReason: string }
type Behavior = { output: ModelOutput } | { throws: unknown }

const okOutput: ModelOutput = { text: JSON.stringify(validResult), stopReason: 'end_turn' }

/** Bedrock mock은 테스트별로 성공 응답 또는 예외를 돌려주고, logger는 호출 인자를 모은다. */
function setupWith(behavior: Behavior) {
  const calls: ConverseReq[] = []
  const requestLogs: Parameters<Logger['request']>[0][] = []
  const metricLogs: Parameters<Logger['metrics']>[0][] = []
  const bedrock: BedrockPort = {
    async converse(req) {
      calls.push(req)
      if ('throws' in behavior) throw behavior.throws
      return behavior.output
    },
  }
  const logger: Logger = {
    request(event) {
      requestLogs.push(event)
    },
    metrics(counts) {
      metricLogs.push(counts)
    },
  }
  const handler = createHandler({ bedrock, config, logger, now: () => 0 })
  return { handler, calls, requestLogs, metricLogs }
}

function setup(output: ModelOutput = okOutput) {
  return setupWith({ output })
}

function namedError(name: string, message = 'boom'): Error {
  const error = new Error(message)
  error.name = name
  return error
}

/** metrics 호출이 여러 번이므로 항목별로 합산한다. */
function sumMetrics(logs: Parameters<Logger['metrics']>[0][]) {
  const total = { invocations: 0, failures: 0, throttles: 0 }
  for (const log of logs) {
    total.invocations += log.invocations ?? 0
    total.failures += log.failures ?? 0
    total.throttles += log.throttles ?? 0
  }
  return total
}

const payload = { achievements: '성과', regrets: '아쉬움', goals: '목표' }

const eventOf = (body: string | null | undefined, contentType = 'application/json'): HandlerEvent => ({
  headers: { 'content-type': contentType },
  body,
})

/** 유효한 JSON 뒤에 공백을 붙여 UTF-8 바이트 수를 정확히 맞춘다. */
function bodyOfBytes(bytes: number): string {
  const base = JSON.stringify(payload)
  const size = Buffer.byteLength(base, 'utf8')
  return base + ' '.repeat(bytes - size)
}

describe('createHandler', () => {
  it('returns 200 with the parsed result and calls Bedrock once', async () => {
    const { handler, calls } = setup()
    const res = await handler(eventOf(JSON.stringify(payload)))
    expect(res.statusCode).toBe(200)
    expect(JSON.parse(res.body)).toEqual(validResult)
    expect(calls).toHaveLength(1)
  })

  it('sets Content-Type and Cache-Control on success and error responses', async () => {
    const { handler } = setup()
    for (const event of [eventOf(JSON.stringify(payload)), eventOf('x', 'text/plain'), eventOf(null)]) {
      const res = await handler(event)
      expect(res.headers['Content-Type']).toBe('application/json')
      expect(res.headers['Cache-Control']).toBe('no-store')
    }
  })

  describe('body size', () => {
    it('accepts a body of exactly 16384 bytes', async () => {
      const { handler } = setup()
      const body = bodyOfBytes(16384)
      expect(Buffer.byteLength(body, 'utf8')).toBe(16384)
      expect((await handler(eventOf(body))).statusCode).toBe(200)
    })

    it('rejects a body of 16385 bytes with 413 and does not call Bedrock', async () => {
      const { handler, calls } = setup()
      const body = bodyOfBytes(16385)
      expect(Buffer.byteLength(body, 'utf8')).toBe(16385)
      const res = await handler(eventOf(body))
      expect(res.statusCode).toBe(413)
      expect(JSON.parse(res.body).error.code).toBe('PAYLOAD_TOO_LARGE')
      expect(calls).toHaveLength(0)
    })

    it('measures bytes, not characters, for multibyte bodies', async () => {
      const { handler } = setup()
      // 한글 3바이트: 5462자 = 16386바이트
      const res = await handler(eventOf('가'.repeat(5462)))
      expect(res.statusCode).toBe(413)
    })
  })

  describe('Content-Type', () => {
    it.each([
      'application/json',
      'application/json; charset=utf-8',
      'Application/JSON',
      'APPLICATION/JSON; Charset=UTF-8',
    ])('accepts %s', async (value) => {
      const { handler } = setup()
      expect((await handler(eventOf(JSON.stringify(payload), value))).statusCode).toBe(200)
    })

    it('accepts a header name in any case', async () => {
      const { handler } = setup()
      const res = await handler({ headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      expect(res.statusCode).toBe(200)
    })

    it.each(['text/plain', 'application/xml', 'application/jsonp', 'multipart/form-data'])(
      'rejects %s with 415',
      async (value) => {
        const { handler, calls } = setup()
        const res = await handler(eventOf(JSON.stringify(payload), value))
        expect(res.statusCode).toBe(415)
        expect(JSON.parse(res.body).error.code).toBe('UNSUPPORTED_MEDIA_TYPE')
        expect(calls).toHaveLength(0)
      },
    )

    it('rejects a missing Content-Type with 415', async () => {
      const { handler } = setup()
      const res = await handler({ headers: {}, body: JSON.stringify(payload) })
      expect(res.statusCode).toBe(415)
      expect((await handler({ headers: null, body: JSON.stringify(payload) })).statusCode).toBe(415)
    })
  })

  describe('invalid bodies', () => {
    it.each([
      ['undefined', undefined],
      ['null', null],
      ['empty string', ''],
    ])('returns 400 INVALID_JSON for a missing body (%s)', async (_label, body) => {
      const { handler } = setup()
      const res = await handler(eventOf(body))
      expect(res.statusCode).toBe(400)
      expect(JSON.parse(res.body).error.code).toBe('INVALID_JSON')
    })

    it('returns 400 INVALID_JSON for a non-JSON body', async () => {
      const { handler, calls } = setup()
      const res = await handler(eventOf('not json {'))
      expect(res.statusCode).toBe(400)
      expect(JSON.parse(res.body).error.code).toBe('INVALID_JSON')
      expect(calls).toHaveLength(0)
    })
  })

  it('passes maxTokens, temperature, timeoutMs and modelId exactly as configured', async () => {
    const { handler, calls } = setup()
    await handler(eventOf(JSON.stringify(payload)))
    expect(calls[0].maxTokens).toBe(config.maxOutputTokens)
    expect(calls[0].temperature).toBe(config.temperature)
    expect(calls[0].timeoutMs).toBe(config.bedrockTimeoutMs)
    expect(calls[0].modelId).toBe(config.modelId)
  })

  it('builds a prompt with JSON and Korean output instructions and the user input', async () => {
    const { handler, calls } = setup()
    await handler(eventOf(JSON.stringify(payload)))
    expect(calls[0].system).toContain('JSON')
    expect(calls[0].system).toContain('한국어')
    expect(calls[0].userText).toContain('성과')
    expect(calls[0].userText).toContain('아쉬움')
    expect(calls[0].userText).toContain('목표')
  })

  it('returns 502 MODEL_OUTPUT_INVALID when stopReason is max_tokens', async () => {
    const { handler } = setup({ text: JSON.stringify(validResult), stopReason: 'max_tokens' })
    const res = await handler(eventOf(JSON.stringify(payload)))
    expect(res.statusCode).toBe(502)
    expect(JSON.parse(res.body).error.code).toBe('MODEL_OUTPUT_INVALID')
  })

  describe('request validation', () => {
    it('returns 400 VALIDATION_FAILED with required violations for missing fields and does not call Bedrock', async () => {
      const { handler, calls } = setup()
      const res = await handler(eventOf(JSON.stringify({ achievements: '성과' })))
      expect(res.statusCode).toBe(400)
      const body = JSON.parse(res.body)
      expect(body.error.code).toBe('VALIDATION_FAILED')
      expect(body.error.violations).toEqual([
        { field: 'regrets', rule: 'required' },
        { field: 'goals', rule: 'required' },
      ])
      expect(calls).toHaveLength(0)
    })

    it('returns 400 VALIDATION_FAILED with too_long for a field over 600 characters', async () => {
      const { handler, calls } = setup()
      const res = await handler(eventOf(JSON.stringify({ ...payload, regrets: '가'.repeat(601) })))
      expect(res.statusCode).toBe(400)
      const body = JSON.parse(res.body)
      expect(body.error.code).toBe('VALIDATION_FAILED')
      expect(body.error.violations).toEqual([{ field: 'regrets', rule: 'too_long' }])
      expect(calls).toHaveLength(0)
    })

    it('returns 400 VALIDATION_FAILED with total_too_long when the sum exceeds 1500 characters', async () => {
      const { handler, calls } = setup()
      const res = await handler(
        eventOf(
          JSON.stringify({
            achievements: 'a'.repeat(600),
            regrets: 'b'.repeat(600),
            goals: 'c'.repeat(301),
          }),
        ),
      )
      expect(res.statusCode).toBe(400)
      const body = JSON.parse(res.body)
      expect(body.error.code).toBe('VALIDATION_FAILED')
      expect(body.error.violations).toEqual([{ field: '_total', rule: 'total_too_long' }])
      expect(calls).toHaveLength(0)
    })

    it('returns 400 VALIDATION_FAILED for a blank field', async () => {
      const { handler, calls } = setup()
      const res = await handler(eventOf(JSON.stringify({ ...payload, goals: '   ' })))
      expect(res.statusCode).toBe(400)
      expect(JSON.parse(res.body).error.violations).toEqual([{ field: 'goals', rule: 'required' }])
      expect(calls).toHaveLength(0)
    })

    it('keeps INVALID_JSON distinct from VALIDATION_FAILED and does not call Bedrock for a missing body', async () => {
      const { handler, calls } = setup()
      for (const body of [undefined, null, '']) {
        const res = await handler(eventOf(body))
        expect(res.statusCode).toBe(400)
        expect(JSON.parse(res.body).error.code).toBe('INVALID_JSON')
      }
      expect(calls).toHaveLength(0)
    })
  })

  describe('Bedrock error mapping', () => {
    it('maps ThrottlingException to 429 MODEL_THROTTLED with the configured Retry-After', async () => {
      const { handler, calls } = setupWith({ throws: namedError('ThrottlingException') })
      const res = await handler(eventOf(JSON.stringify(payload)))
      expect(res.statusCode).toBe(429)
      expect(JSON.parse(res.body)).toEqual({ error: { code: 'MODEL_THROTTLED' } })
      expect(res.headers['Retry-After']).toBe(String(config.retryAfterSeconds))
      expect(calls).toHaveLength(1)
    })

    it('maps ServiceUnavailableException to 503 MODEL_UNAVAILABLE without Retry-After', async () => {
      const { handler } = setupWith({ throws: namedError('ServiceUnavailableException') })
      const res = await handler(eventOf(JSON.stringify(payload)))
      expect(res.statusCode).toBe(503)
      expect(JSON.parse(res.body)).toEqual({ error: { code: 'MODEL_UNAVAILABLE' } })
      expect(res.headers['Retry-After']).toBeUndefined()
    })

    it.each([
      ['AccessDeniedException', namedError('AccessDeniedException')],
      ['an unknown named error', namedError('SomethingElse')],
      ['a thrown string', 'plain string failure'],
      ['a thrown null', null],
    ])('maps %s to 500 INTERNAL', async (_label, thrown) => {
      const { handler } = setupWith({ throws: thrown })
      const res = await handler(eventOf(JSON.stringify(payload)))
      expect(res.statusCode).toBe(500)
      expect(JSON.parse(res.body)).toEqual({ error: { code: 'INTERNAL' } })
      expect(res.headers['Retry-After']).toBeUndefined()
    })

    it('does not expose error message or stack in the response', async () => {
      const error = namedError('AccessDeniedException', 'LEAK_MESSAGE_MARKER')
      error.stack = 'LEAK_STACK_MARKER at somewhere'
      const { handler } = setupWith({ throws: error })
      const res = await handler(eventOf(JSON.stringify(payload)))
      const serialized = JSON.stringify(res)
      expect(serialized).not.toContain('LEAK_MESSAGE_MARKER')
      expect(serialized).not.toContain('LEAK_STACK_MARKER')
      expect(serialized).not.toContain('AccessDeniedException')
    })
  })

  describe('model output parsing', () => {
    it('returns 502 MODEL_OUTPUT_INVALID for text that is not JSON', async () => {
      const { handler } = setup({ text: 'this is not json', stopReason: 'end_turn' })
      const res = await handler(eventOf(JSON.stringify(payload)))
      expect(res.statusCode).toBe(502)
      expect(JSON.parse(res.body)).toEqual({ error: { code: 'MODEL_OUTPUT_INVALID' } })
    })

    it('returns 502 MODEL_OUTPUT_INVALID for malformed JSON', async () => {
      const { handler } = setup({ text: '{"analysis": {', stopReason: 'end_turn' })
      const res = await handler(eventOf(JSON.stringify(payload)))
      expect(res.statusCode).toBe(502)
      expect(JSON.parse(res.body).error.code).toBe('MODEL_OUTPUT_INVALID')
    })

    it('returns 502 MODEL_OUTPUT_INVALID for JSON that does not match the ReportResult schema', async () => {
      const wrongShape = [
        JSON.stringify({ hello: 'world' }),
        JSON.stringify({ ...validResult, goals: validResult.goals.slice(0, 2) }),
        JSON.stringify({ ...validResult, extra: 1 }),
        JSON.stringify({ analysis: { ...validResult.analysis, summary: 1 }, goals: validResult.goals }),
        '[]',
      ]
      for (const text of wrongShape) {
        const { handler } = setup({ text, stopReason: 'end_turn' })
        const res = await handler(eventOf(JSON.stringify(payload)))
        expect(res.statusCode).toBe(502)
        expect(JSON.parse(res.body).error.code).toBe('MODEL_OUTPUT_INVALID')
      }
    })
  })

  describe('log safety', () => {
    const INPUT = 'MARK_INPUT_7f3a'
    const MODEL = 'MARK_MODEL_9c1d'
    const MESSAGE = 'MARK_MESSAGE_2b8e'
    const STACK = 'MARK_STACK_5e4f'
    const markers = [INPUT, MODEL, MESSAGE, STACK]
    const markedPayload = {
      achievements: `성과 ${INPUT}`,
      regrets: `아쉬움 ${INPUT}`,
      goals: `목표 ${INPUT}`,
    }

    function leaks(requestLogs: unknown[], metricLogs: unknown[]): string[] {
      const serialized = JSON.stringify({ requestLogs, metricLogs })
      return markers.filter((m) => serialized.includes(m))
    }

    function markedError(name: string): Error {
      const error = namedError(name, `${MESSAGE} ${INPUT} ${MODEL}`)
      error.stack = `Error: ${MESSAGE}\n    at ${STACK}`
      return error
    }

    const markedResult = {
      ...validResult,
      analysis: { ...validResult.analysis, summary: `요약 ${MODEL}` },
    }

    const scenarios: Array<[string, Behavior]> = [
      ['success', { output: { text: JSON.stringify(markedResult), stopReason: 'end_turn' } }],
      ['invalid model output', { output: { text: `not json ${MODEL}`, stopReason: 'end_turn' } }],
      ['max_tokens', { output: { text: `${MODEL}`, stopReason: 'max_tokens' } }],
      ['throttling', { throws: markedError('ThrottlingException') }],
      ['service unavailable', { throws: markedError('ServiceUnavailableException') }],
      ['generic error', { throws: markedError('AccessDeniedException') }],
    ]

    it.each(scenarios)('keeps sensitive markers out of logger calls: %s', async (_label, behavior) => {
      const { handler, calls, requestLogs, metricLogs } = setupWith(behavior)
      await handler(eventOf(JSON.stringify(markedPayload)))
      // 마커가 실제로 프롬프트에 들어갔는지 먼저 확인해 테스트가 헛돌지 않게 한다.
      expect(calls).toHaveLength(1)
      expect(calls[0].userText).toContain(INPUT)
      expect(requestLogs).toHaveLength(1)
      expect(leaks(requestLogs, metricLogs)).toEqual([])
      expect(JSON.stringify(calls[0].system + calls[0].userText)).not.toContain(MESSAGE)
    })

    it('does not log the generated prompt text', async () => {
      const { handler, calls, requestLogs, metricLogs } = setupWith({ output: okOutput })
      await handler(eventOf(JSON.stringify(markedPayload)))
      const serialized = JSON.stringify({ requestLogs, metricLogs })
      expect(serialized).not.toContain(calls[0].system)
      expect(serialized).not.toContain(calls[0].userText)
    })

    it('does not log the model response text', async () => {
      const { handler, requestLogs, metricLogs } = setupWith({
        output: { text: JSON.stringify(markedResult), stopReason: 'end_turn' },
      })
      await handler(eventOf(JSON.stringify(markedPayload)))
      expect(JSON.stringify({ requestLogs, metricLogs })).not.toContain(MODEL)
    })

    it('keeps markers out of logs for validation and parse failures', async () => {
      const bad = setup()
      await bad.handler(eventOf(JSON.stringify({ achievements: INPUT })))
      expect(leaks(bad.requestLogs, bad.metricLogs)).toEqual([])
      const notJson = setup()
      await notJson.handler(eventOf(`{ ${INPUT}`))
      expect(leaks(notJson.requestLogs, notJson.metricLogs)).toEqual([])
    })

    it('logs only safe request fields on a Bedrock error', async () => {
      const { handler, requestLogs } = setupWith({ throws: markedError('ThrottlingException') })
      await handler({ ...eventOf(JSON.stringify(markedPayload)), requestContext: { requestId: 'req-1' } })
      expect(requestLogs).toHaveLength(1)
      const log = requestLogs[0]
      expect(log.requestId).toBe('req-1')
      expect(log.status).toBe(429)
      expect(log.errorCode).toBe('MODEL_THROTTLED')
      const allowed = ['requestId', 'route', 'status', 'durationMs', 'errorCode', 'errorName', 'inputChars']
      for (const key of Object.keys(log)) expect(allowed).toContain(key)
    })
  })

  describe('EMF metrics', () => {
    it('records no Bedrock invocation when input validation fails', async () => {
      const { handler, metricLogs } = setup()
      for (const event of [
        eventOf(JSON.stringify({ achievements: '성과' })),
        eventOf('not json {'),
        eventOf('x', 'text/plain'),
        eventOf(JSON.stringify(payload) + ' '.repeat(20000)),
      ]) {
        await handler(event)
      }
      expect(sumMetrics(metricLogs)).toEqual({ invocations: 0, failures: 0, throttles: 0 })
    })

    it('records invocations 1 and nothing else on a successful call', async () => {
      const { handler, metricLogs } = setup()
      await handler(eventOf(JSON.stringify(payload)))
      expect(sumMetrics(metricLogs)).toEqual({ invocations: 1, failures: 0, throttles: 0 })
      expect(metricLogs[0]).toEqual({ invocations: 1 })
    })

    it('records invocations 1 and throttles 1 on ThrottlingException', async () => {
      const { handler, metricLogs } = setupWith({ throws: namedError('ThrottlingException') })
      await handler(eventOf(JSON.stringify(payload)))
      expect(sumMetrics(metricLogs)).toEqual({ invocations: 1, failures: 0, throttles: 1 })
    })

    it.each([
      ['ServiceUnavailableException', namedError('ServiceUnavailableException')],
      ['AccessDeniedException', namedError('AccessDeniedException')],
      ['an unknown error', namedError('Unknown')],
    ])('records invocations 1 and failures 1 on %s', async (_label, thrown) => {
      const { handler, metricLogs } = setupWith({ throws: thrown })
      await handler(eventOf(JSON.stringify(payload)))
      expect(sumMetrics(metricLogs)).toEqual({ invocations: 1, failures: 1, throttles: 0 })
    })

    it('counts one invocation per request across repeated calls', async () => {
      const { handler, metricLogs } = setup()
      await handler(eventOf(JSON.stringify(payload)))
      await handler(eventOf(JSON.stringify(payload)))
      expect(sumMetrics(metricLogs).invocations).toBe(2)
    })
  })

  describe('error response headers', () => {
    const cases: Array<[number, string, () => Promise<HandlerResponseLike>]> = [
      [400, 'INVALID_JSON', () => setup().handler(eventOf('not json {'))],
      [400, 'VALIDATION_FAILED', () => setup().handler(eventOf(JSON.stringify({ achievements: '성과' })))],
      [413, 'PAYLOAD_TOO_LARGE', () => setup().handler(eventOf(bodyOfBytes(16385)))],
      [415, 'UNSUPPORTED_MEDIA_TYPE', () => setup().handler(eventOf('x', 'text/plain'))],
      [
        429,
        'MODEL_THROTTLED',
        () => setupWith({ throws: namedError('ThrottlingException') }).handler(eventOf(JSON.stringify(payload))),
      ],
      [
        500,
        'INTERNAL',
        () => setupWith({ throws: namedError('AccessDeniedException') }).handler(eventOf(JSON.stringify(payload))),
      ],
      [
        502,
        'MODEL_OUTPUT_INVALID',
        () => setup({ text: 'nope', stopReason: 'end_turn' }).handler(eventOf(JSON.stringify(payload))),
      ],
      [
        503,
        'MODEL_UNAVAILABLE',
        () =>
          setupWith({ throws: namedError('ServiceUnavailableException') }).handler(eventOf(JSON.stringify(payload))),
      ],
    ]

    it.each(cases)('keeps Content-Type and Cache-Control on %i %s', async (status, code, run) => {
      const res = await run()
      expect(res.statusCode).toBe(status)
      expect(JSON.parse(res.body).error.code).toBe(code)
      expect(res.headers['Content-Type']).toBe('application/json')
      expect(res.headers['Cache-Control']).toBe('no-store')
    })

    it('keeps Content-Type and Cache-Control together with Retry-After on 429', async () => {
      const { handler } = setupWith({ throws: namedError('ThrottlingException') })
      const res = await handler(eventOf(JSON.stringify(payload)))
      expect(res.statusCode).toBe(429)
      expect(res.headers['Content-Type']).toBe('application/json')
      expect(res.headers['Cache-Control']).toBe('no-store')
      expect(res.headers['Retry-After']).toBe(String(config.retryAfterSeconds))
    })

    it('does not add Retry-After to non-429 errors', async () => {
      for (const [status, , run] of cases) {
        if (status === 429) continue
        expect((await run()).headers['Retry-After']).toBeUndefined()
      }
    })
  })

  it('returns 500 INTERNAL with headers when an unexpected exception escapes the pipeline', async () => {
    const { handler, requestLogs } = setup()
    // body가 getter에서 예외를 던지는 비정상 이벤트로 process 바깥 예외를 만든다.
    const event = {
      headers: { 'content-type': 'application/json' },
      get body(): string {
        throw namedError('WeirdError', 'MARK_THROWN_MESSAGE')
      },
    } as HandlerEvent
    const res = await handler(event)
    expect(res.statusCode).toBe(500)
    expect(JSON.parse(res.body)).toEqual({ error: { code: 'INTERNAL' } })
    expect(res.headers['Content-Type']).toBe('application/json')
    expect(res.headers['Cache-Control']).toBe('no-store')
    expect(requestLogs[0].errorName).toBe('WeirdError')
    expect(JSON.stringify(requestLogs)).not.toContain('MARK_THROWN_MESSAGE')
  })
})

type HandlerResponseLike = Awaited<ReturnType<ReturnType<typeof createHandler>>>
