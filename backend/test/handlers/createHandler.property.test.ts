/**
 * Property 2: 위반 입력은 Bedrock을 호출하지 않고 입력을 되풀이하지 않는다
 *
 * **Validates: Requirements 4.4, 4.13, 4.15**
 */
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { REPORT_LIMITS } from '../../shared/reportLimits'
import type { ModelConfig } from '../../src/config/modelConfig'
import type { BedrockPort, HandlerEvent } from '../../src/handlers/createHandler'
import { createHandler } from '../../src/handlers/createHandler'
import type { Logger } from '../../src/log/logger'

const MARKER = 'ZQXMARK7731'
const NAMES = ['achievements', 'regrets', 'goals'] as const

const config: ModelConfig = {
  modelId: 'amazon.nova-lite-v1:0',
  maxOutputTokens: 1234,
  temperature: 0.3,
  bedrockTimeoutMs: 17000,
  retryAfterSeconds: 7,
}

type Case = { name: string; event: HandlerEvent; status: number }

const jsonHeaders = { 'content-type': 'application/json' }

function event(body: string, headers: Record<string, string> = jsonHeaders): HandlerEvent {
  return { headers, body, isBase64Encoded: false, requestContext: { requestId: 'req-1' } }
}

// 마커를 포함한 문자열을 정확히 length 글자(코드 포인트)로 만든다.
function withMarker(length: number, filler: string): string {
  return MARKER + filler.repeat(length).slice(0, length - MARKER.length)
}

const filler = fc.constantFrom('가', 'a', '나', 'b', ' x')
const okLength = fc.integer({ min: 20, max: 400 })

const validFields = fc.record({
  achievements: fc.constant('성과 입력'),
  regrets: fc.constant('아쉬움 입력'),
  goals: fc.constant('목표 입력'),
})

const fieldTooLong: fc.Arbitrary<Case> = fc
  .record({
    target: fc.constantFrom(...NAMES),
    over: fc.integer({ min: 1, max: 300 }),
    fill: filler,
    base: validFields,
  })
  .map(({ target, over, fill, base }) => {
    const body = { ...base, [target]: withMarker(REPORT_LIMITS.fieldMax + over, fill) }
    return { name: `field-too-long:${target}`, event: event(JSON.stringify(body)), status: 400 }
  })

const totalExceeded: fc.Arbitrary<Case> = fc
  .record({ extra: fc.integer({ min: 1, max: 90 }), fill: filler })
  .map(({ extra, fill }) => {
    // 각 필드는 600자 이하이면서 합계가 1500을 넘는다.
    const each = REPORT_LIMITS.totalMax / 3 + extra
    const body = {
      achievements: withMarker(each, fill),
      regrets: withMarker(each, fill),
      goals: withMarker(each, fill),
    }
    return { name: 'total-exceeded', event: event(JSON.stringify(body)), status: 400 }
  })

const missingField: fc.Arbitrary<Case> = fc
  .record({ missing: fc.subarray([...NAMES], { minLength: 1 }), len: okLength, fill: filler })
  .map(({ missing, len, fill }) => {
    const body: Record<string, string> = {}
    for (const n of NAMES) if (!missing.includes(n)) body[n] = withMarker(len, fill)
    return { name: 'missing-field', event: event(JSON.stringify(body)), status: 400 }
  })

const extraField: fc.Arbitrary<Case> = fc
  .record({ len: okLength, fill: filler, key: fc.constantFrom('extra', 'role', 'prompt') })
  .map(({ len, fill, key }) => {
    const body = {
      achievements: withMarker(len, fill),
      regrets: withMarker(len, fill),
      goals: withMarker(len, fill),
      [`${key}${MARKER}`]: withMarker(len, fill),
    }
    return { name: 'extra-field', event: event(JSON.stringify(body)), status: 400 }
  })

const invalidJson: fc.Arbitrary<Case> = fc
  .constantFrom('{"achievements":"', '[', '{', 'not json ', '{"goals": }')
  .chain((prefix) =>
    fc.string({ maxLength: 50 }).map((tail) => ({
      name: 'invalid-json',
      event: event(`${prefix}${MARKER}${tail.replace(/["{}[\]]/g, '')}`),
      status: 400,
    })),
  )

const bodyTooLarge: fc.Arbitrary<Case> = fc
  .record({ over: fc.integer({ min: 1, max: 4000 }), asJson: fc.boolean() })
  .map(({ over, asJson }) => {
    const pad = 'a'.repeat(REPORT_LIMITS.bodyMaxBytes + over)
    const text = asJson ? JSON.stringify({ achievements: `${MARKER}${pad}` }) : `${MARKER}${pad}`
    return { name: 'body-too-large', event: event(text), status: 413 }
  })

const wrongContentType: fc.Arbitrary<Case> = fc
  .record({
    contentType: fc.constantFrom(
      'text/plain',
      'application/x-www-form-urlencoded',
      'application/xml',
      'multipart/form-data',
      'application/jsonx',
    ),
    len: okLength,
    fill: filler,
    withHeader: fc.boolean(),
  })
  .map(({ contentType, len, fill, withHeader }) => {
    const body = {
      achievements: withMarker(len, fill),
      regrets: withMarker(len, fill),
      goals: withMarker(len, fill),
    }
    return {
      name: 'wrong-content-type',
      event: event(JSON.stringify(body), withHeader ? { 'Content-Type': contentType } : {}),
      status: 415,
    }
  })

const violationCase = fc.oneof(
  fieldTooLong,
  totalExceeded,
  missingField,
  extraField,
  invalidJson,
  bodyTooLarge,
  wrongContentType,
)

describe('Property 2: 위반 입력은 Bedrock을 호출하지 않고 입력을 되풀이하지 않는다', () => {
  it('상태 코드가 맞고, Bedrock 호출이 0회이며, 응답에 입력 마커가 없다', async () => {
    await fc.assert(
      fc.asyncProperty(violationCase, async (c) => {
        let calls = 0
        const bedrock: BedrockPort = {
          async converse() {
            calls += 1
            return { text: '', stopReason: 'end_turn' }
          },
        }
        const logs: string[] = []
        const logger: Logger = {
          request: (e) => logs.push(JSON.stringify(e)),
          metrics: (m) => logs.push(JSON.stringify(m)),
        }
        const handler = createHandler({ bedrock, config, logger, now: () => 0 })

        const res = await handler(c.event)

        expect(res.statusCode).toBe(c.status)
        expect(calls).toBe(0)
        expect(res.body).not.toContain(MARKER)
        expect(JSON.stringify(res.headers)).not.toContain(MARKER)
        expect(logs.join('\n')).not.toContain(MARKER)
      }),
      { numRuns: 200 },
    )
  })
})
