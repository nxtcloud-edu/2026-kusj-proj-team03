/**
 * 회원 봉투 검사(복사본)가 공개 핸들러와 같은 상태 코드와 오류 코드를 내는지 확인한다.
 *
 * Requirements: 15, 17
 */
import { describe, expect, it } from 'vitest'
import { REPORT_LIMITS } from '../../shared/reportLimits'
import type { ModelConfig } from '../../src/config/modelConfig'
import type { BedrockPort, HandlerEvent } from '../../src/handlers/createHandler'
import { createHandler } from '../../src/handlers/createHandler'
import { parseJsonEnvelope } from '../../src/member/http/envelope'

const config: ModelConfig = {
  modelId: 'amazon.nova-lite-v1:0',
  maxOutputTokens: 100,
  temperature: 0.3,
  bedrockTimeoutMs: 1000,
  retryAfterSeconds: 1,
}

const bedrock: BedrockPort = {
  async converse() {
    return { text: 'not json', stopReason: 'end_turn' }
  },
}

const publicHandler = createHandler({
  bedrock,
  config,
  logger: { request() {}, metrics() {} },
  now: () => 0,
})

const JSON_HEADERS = { 'content-type': 'application/json' }
const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64')

const cases: [string, HandlerEvent][] = [
  ['헤더 없음', { headers: null, body: '{}' }],
  ['헤더 객체 비어 있음', { headers: {}, body: '{}' }],
  ['text/plain', { headers: { 'content-type': 'text/plain' }, body: '{}' }],
  ['Content-Type 값이 undefined', { headers: { 'content-type': undefined }, body: '{}' }],
  ['대소문자 섞인 헤더 이름과 charset', { headers: { 'Content-Type': 'Application/JSON; charset=utf-8' }, body: '{}' }],
  ['본문 null', { headers: JSON_HEADERS, body: null }],
  ['본문 undefined', { headers: JSON_HEADERS }],
  ['본문 빈 문자열', { headers: JSON_HEADERS, body: '' }],
  ['깨진 JSON', { headers: JSON_HEADERS, body: '{"a":' }],
  ['JSON 아님', { headers: JSON_HEADERS, body: 'hello' }],
  ['빈 객체', { headers: JSON_HEADERS, body: '{}' }],
  ['배열', { headers: JSON_HEADERS, body: '[]' }],
  ['한글 본문', { headers: JSON_HEADERS, body: '{"a":"가나다"}' }],
  ['base64 정상 JSON', { headers: JSON_HEADERS, body: b64('{"a":1}'), isBase64Encoded: true }],
  ['base64 깨진 JSON', { headers: JSON_HEADERS, body: b64('{"a":'), isBase64Encoded: true }],
  ['base64 아닌 문자열', { headers: JSON_HEADERS, body: '!!!', isBase64Encoded: true }],
  [
    '크기 한도 정확히',
    { headers: JSON_HEADERS, body: `{"a":"${'a'.repeat(REPORT_LIMITS.bodyMaxBytes - 8)}"}` },
  ],
  [
    '크기 한도 1바이트 초과',
    { headers: JSON_HEADERS, body: `{"a":"${'a'.repeat(REPORT_LIMITS.bodyMaxBytes - 7)}"}` },
  ],
  [
    '멀티바이트로 한도 초과 (글자 수는 한도 이하)',
    { headers: JSON_HEADERS, body: `{"a":"${'가'.repeat(Math.ceil(REPORT_LIMITS.bodyMaxBytes / 3))}"}` },
  ],
  [
    'base64 디코딩 후 한도 초과',
    { headers: JSON_HEADERS, body: b64(`{"a":"${'a'.repeat(REPORT_LIMITS.bodyMaxBytes)}"}`), isBase64Encoded: true },
  ],
  [
    '크기 초과와 Content-Type 오류 동시',
    { headers: { 'content-type': 'text/plain' }, body: 'a'.repeat(REPORT_LIMITS.bodyMaxBytes + 1) },
  ],
]

/** 공개 핸들러가 봉투 단계에서 낼 수 있는 오류 코드 */
const ENVELOPE_CODES = new Set(['UNSUPPORTED_MEDIA_TYPE', 'INVALID_JSON', 'PAYLOAD_TOO_LARGE'])

async function publicEnvelopeOutcome(event: HandlerEvent) {
  const res = await publicHandler(event)
  const code = (JSON.parse(res.body) as { error?: { code?: string } }).error?.code
  // 봉투를 통과하면 공개 핸들러는 스키마 검증 이후 단계로 넘어간다.
  const passed = !(code && ENVELOPE_CODES.has(code))
  return { passed, status: res.statusCode, code, headers: res.headers }
}

describe('회원 요청 봉투 동등성 (Requirements 15, 17)', () => {
  it.each(cases)('%s', async (_name, event) => {
    const expected = await publicEnvelopeOutcome(event)
    const actual = parseJsonEnvelope(event)

    if (expected.passed) {
      expect(actual.ok).toBe(true)
      return
    }
    expect(actual.ok).toBe(false)
    if (actual.ok) return
    expect(actual.response.statusCode).toBe(expected.status)
    expect(JSON.parse(actual.response.body)).toEqual({ error: { code: expected.code } })
    expect(actual.response.headers).toEqual(expected.headers)
  })

  it('통과한 본문은 JSON.parse 결과와 같다', () => {
    const r = parseJsonEnvelope({ headers: JSON_HEADERS, body: b64('{"a":"가"}'), isBase64Encoded: true })
    expect(r).toEqual({ ok: true, value: { a: '가' } })
  })

  it('케이스가 통과와 세 오류 코드를 모두 포함한다', async () => {
    const seen = new Set<string>()
    for (const [, event] of cases) {
      const o = await publicEnvelopeOutcome(event)
      seen.add(o.passed ? 'PASS' : String(o.code))
    }
    expect([...seen].sort()).toEqual(['INVALID_JSON', 'PASS', 'PAYLOAD_TOO_LARGE', 'UNSUPPORTED_MEDIA_TYPE'])
  })
})
