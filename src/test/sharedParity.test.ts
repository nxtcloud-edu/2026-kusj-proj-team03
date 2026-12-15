import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createHandler, createParityBackend } from '../../backend/test/helpers/parityBackend'
import { REPORT_LIMITS } from '../../backend/shared/reportLimits'
import { submitReport } from '../api/reportClient'

// Requirements 4.14, 4.15, 4.16: 프론트엔드 submitReport와 Lambda createHandler가
// 같은 입력에 같은 판정과 같은 violations를 낸다.

const BASE = 'https://api.example.test'
const { fieldMax, totalMax } = REPORT_LIMITS

const validResult = {
  analysis: { summary: 's', achievements: ['a', 'b'], lessons: ['c', 'd'] },
  goals: [1, 2, 3].map((i) => ({ title: `t${i}`, reason: `r${i}`, tasks: ['x', 'y'] })),
}

const fetchMock = vi.fn()

beforeEach(() => {
  fetchMock.mockReset()
  fetchMock.mockImplementation(async () =>
    new Response(JSON.stringify(validResult), { status: 200, headers: { 'Content-Type': 'application/json' } }),
  )
  vi.stubGlobal('fetch', fetchMock)
  vi.stubEnv('VITE_API_BASE_URL', BASE)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

const ga = (n: number) => '가'.repeat(n)
const emoji = (n: number) => '😀'.repeat(n)
// 결합 문자: 'e' + U+0301은 코드 포인트 2개
const combining = (n: number) => 'e\u0301'.repeat(n)

/** 합계가 total이 되도록 앞 두 필드를 fieldMax로 채운다. */
function withTotal(total: number) {
  return { achievements: ga(fieldMax), regrets: ga(fieldMax), goals: ga(total - fieldMax * 2) }
}

const base = { achievements: 'a', regrets: 'r', goals: 'g' }

// JSON으로 직렬화해도 모양이 바뀌지 않는 입력만 쓴다(Lambda는 JSON 본문을 받는다).
const CASES: Record<string, unknown> = {
  'valid short': base,
  'valid with surrounding spaces': { achievements: '  a  ', regrets: ' r ', goals: ' g ' },
  'valid with newlines': { achievements: 'a\nb', regrets: 'r\r\nr', goals: 'g\n' },
  'empty object': {},
  'field at max (600)': { ...base, achievements: ga(fieldMax) },
  'field over max (601)': { ...base, achievements: ga(fieldMax + 1) },
  'regrets over max': { ...base, regrets: ga(fieldMax + 1) },
  'goals over max': { ...base, goals: ga(fieldMax + 1) },
  'total at max (1500)': withTotal(totalMax),
  'total over max (1501)': withTotal(totalMax + 1),
  'whitespace only': { ...base, regrets: '   \t\n ' },
  'empty string': { ...base, goals: '' },
  'missing field': { achievements: 'a', regrets: 'r' },
  'all fields missing but extra': { other: 'x' },
  'extra field': { ...base, extra: 'x' },
  'extra field and missing field': { achievements: 'a', regrets: 'r', extra: 'x' },
  'number field': { ...base, achievements: 1 },
  'null field': { ...base, goals: null },
  'array field': { ...base, regrets: ['r'] },
  'object field': { ...base, regrets: { a: 1 } },
  'boolean field': { ...base, goals: true },
  'root null': null,
  'root array': [base],
  'root string': 'text',
  'root number': 5,
  'emoji at max (600 code points)': { ...base, achievements: emoji(fieldMax) },
  'emoji over max (601 code points)': { ...base, achievements: emoji(fieldMax + 1) },
  'emoji total at max': {
    achievements: emoji(fieldMax),
    regrets: emoji(fieldMax),
    goals: emoji(totalMax - fieldMax * 2),
  },
  'emoji total over max': {
    achievements: emoji(fieldMax),
    regrets: emoji(fieldMax),
    goals: emoji(totalMax - fieldMax * 2 + 1),
  },
  'combining marks at max (300 pairs = 600)': { ...base, achievements: combining(fieldMax / 2) },
  'combining marks over max': { ...base, achievements: combining(fieldMax / 2 + 1) },
  'multiple violations': { achievements: ga(fieldMax + 1), regrets: ' ', goals: 5, extra: 1 },
}

function toEvent(body: string) {
  return { headers: { 'content-type': 'application/json' }, body }
}

describe('submitReport and createHandler share one validation', () => {
  it('can import createHandler in the frontend test environment (no cloud SDK needed)', () => {
    expect(typeof createHandler).toBe('function')
  })

  it.each(Object.keys(CASES))('%s: same verdict and same violations', async (name) => {
    const input = CASES[name]
    const backend = createParityBackend()

    const front = await submitReport(input)
    const response = await backend.handler(toEvent(JSON.stringify(input)))

    if (front.kind === 'invalid') {
      // 프론트엔드가 거부하면 요청은 나가지 않고, Lambda도 같은 violations로 400을 낸다.
      expect(fetchMock).not.toHaveBeenCalled()
      expect(response.statusCode).toBe(400)
      expect(backend.modelCalls()).toBe(0)
      const body = JSON.parse(response.body)
      expect(body.error.code).toBe('VALIDATION_FAILED')
      expect(body.error.violations).toEqual(front.violations)
      expect(front.violations.length).toBeGreaterThan(0)
    } else {
      // 프론트엔드가 통과시킨 입력은 Lambda도 통과시킨다.
      expect(front.kind).toBe('ok')
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(response.statusCode).toBe(200)
      expect(backend.modelCalls()).toBe(1)
    }
  })

  it('forwards to Lambda exactly the body the frontend sent, and Lambda accepts it', async () => {
    const backend = createParityBackend()
    const input = { achievements: emoji(10), regrets: combining(5), goals: '목표\n두 줄' }

    await submitReport(input)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    const response = await backend.handler(toEvent(init.body as string))

    expect(response.statusCode).toBe(200)
    expect(backend.modelCalls()).toBe(1)
  })

  it('has both sides accept and reject at the same boundaries (600/601, 1500/1501)', async () => {
    const outcomes: Record<string, [string, number]> = {}
    for (const name of [
      'field at max (600)',
      'field over max (601)',
      'total at max (1500)',
      'total over max (1501)',
    ]) {
      const front = await submitReport(CASES[name])
      const response = await createParityBackend().handler(toEvent(JSON.stringify(CASES[name])))
      outcomes[name] = [front.kind, response.statusCode]
    }
    expect(outcomes).toEqual({
      'field at max (600)': ['ok', 200],
      'field over max (601)': ['invalid', 400],
      'total at max (1500)': ['ok', 200],
      'total over max (1501)': ['invalid', 400],
    })
  })

  it('does not echo input text in either side result', async () => {
    const marker = 'UNIQUE-MARKER-31337'
    const input = { achievements: ga(fieldMax + 1) + marker, regrets: ' ', goals: 'g', extra: marker }
    const front = await submitReport(input)
    const response = await createParityBackend().handler(toEvent(JSON.stringify(input)))
    expect(JSON.stringify(front)).not.toContain(marker)
    expect(response.body).not.toContain(marker)
  })
})
