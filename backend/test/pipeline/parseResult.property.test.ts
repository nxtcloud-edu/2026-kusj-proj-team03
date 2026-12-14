/**
 * Property 7: 결과 파싱은 왕복하고 형식이 틀린 출력은 거부한다
 *
 * **Validates: Requirements 3.2, 3.4, 3.6**
 */
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { ReportResult } from '../../shared/apiContract'
import { countCodePoints } from '../../shared/reportRequest'
import type { ModelConfig } from '../../src/config/modelConfig'
import { createHandler } from '../../src/handlers/createHandler'
import { parseReportResult, serializeReportResult } from '../../src/pipeline/parseResult'

const MARKER = 'ZQMODELOUT8842'

// ---------------------------------------------------------------------------
// 생성기
// ---------------------------------------------------------------------------

// 코드 포인트 하나인 문자. 서러게이트 쌍, 결합 문자, 제어 문자, JSON 특수 문자를 포함한다.
const SPECIAL = ['😀', '가', '\u0301', '\n', '\t', '"', '\\', '{', '}', '[', ']', '<', '>', '&', ' ', '\u0000', '\u2028']
const codePoint: fc.Arbitrary<string> = fc.oneof(
  { weight: 3, arbitrary: fc.constantFrom(...SPECIAL) },
  { weight: 2, arbitrary: fc.integer({ min: 0x20, max: 0x7e }).map((n) => String.fromCharCode(n)) },
  {
    weight: 2,
    arbitrary: fc
      .integer({ min: 0, max: 0x10ffff })
      .filter((n) => n < 0xd800 || n > 0xdfff)
      .map((n) => String.fromCodePoint(n)),
  },
)

/** 코드 포인트가 정확히 n개인 문자열. */
const exactly = (n: number): fc.Arbitrary<string> =>
  fc.array(codePoint, { minLength: n, maxLength: n }).map((cs) => cs.join(''))

/** 1~max 코드 포인트. 경계(1, max)를 자주 뽑는다. */
const bounded = (max: number): fc.Arbitrary<string> =>
  fc.oneof(fc.constantFrom(1, max), fc.integer({ min: 1, max })).chain(exactly)

const list2 = (max: number) => fc.tuple(bounded(max), bounded(max)).map((t) => [...t])

const goal = fc.record({
  title: bounded(30),
  reason: bounded(100),
  tasks: list2(60),
})

const validResult: fc.Arbitrary<ReportResult> = fc.record({
  analysis: fc.record({
    summary: bounded(200),
    achievements: list2(60),
    lessons: list2(60),
  }),
  goals: fc.tuple(goal, goal, goal).map((g) => [...g]),
})

// 중괄호가 없는 설명문(앞뒤에 붙는 문장)
const prose = fc.string({ maxLength: 60 }).map((s) => s.replace(/[{}]/g, ''))

type Wrapper = (json: string) => string
const wrapper: fc.Arbitrary<Wrapper> = fc.oneof(
  fc.constant<Wrapper>((j) => j),
  fc.constant<Wrapper>((j) => `\`\`\`json\n${j}\n\`\`\``),
  fc.constant<Wrapper>((j) => `\`\`\`\n${j}\n\`\`\``),
  fc.constant<Wrapper>((j) => `  \n${j}\n  `),
  fc.tuple(prose, prose).map<Wrapper>(([a, b]) => (j) => `${a}\n${j}\n${b}`),
  fc.tuple(prose, prose).map<Wrapper>(([a, b]) => (j) => `${a}\`\`\`json\n${j}\n\`\`\`${b}`),
)

// ---------------------------------------------------------------------------
// 스키마를 어기는 변형
// ---------------------------------------------------------------------------

type Json = Record<string, unknown>
type Mutation = { label: string; apply: (o: Json) => void }

const analysisOf = (o: Json) => o.analysis as Json
const goalsOf = (o: Json) => o.goals as Json[]

const STRING_FIELDS: { label: string; max: number; set: (o: Json, v: string) => void }[] = [
  { label: 'summary', max: 200, set: (o, v) => (analysisOf(o).summary = v) },
  { label: 'achievements[0]', max: 60, set: (o, v) => ((analysisOf(o).achievements as string[])[0] = v) },
  { label: 'achievements[1]', max: 60, set: (o, v) => ((analysisOf(o).achievements as string[])[1] = v) },
  { label: 'lessons[0]', max: 60, set: (o, v) => ((analysisOf(o).lessons as string[])[0] = v) },
  { label: 'lessons[1]', max: 60, set: (o, v) => ((analysisOf(o).lessons as string[])[1] = v) },
  ...[0, 1, 2].flatMap((i) => [
    { label: `goals[${i}].title`, max: 30, set: (o: Json, v: string) => (goalsOf(o)[i].title = v) },
    { label: `goals[${i}].reason`, max: 100, set: (o: Json, v: string) => (goalsOf(o)[i].reason = v) },
    ...[0, 1].map((j) => ({
      label: `goals[${i}].tasks[${j}]`,
      max: 60,
      set: (o: Json, v: string) => ((goalsOf(o)[i].tasks as string[])[j] = v),
    })),
  ]),
]

const tooLong = fc
  .tuple(fc.constantFrom(...STRING_FIELDS), fc.integer({ min: 1, max: 40 }), fc.constantFrom('가', '😀', 'a'))
  .map<Mutation>(([f, over, ch]) => ({
    label: `too long: ${f.label}`,
    apply: (o) => f.set(o, ch.repeat(f.max + over)),
  }))

const emptyString = fc.constantFrom(...STRING_FIELDS).map<Mutation>((f) => ({
  label: `empty: ${f.label}`,
  apply: (o) => f.set(o, ''),
}))

const LISTS: { label: string; expected: number; get: (o: Json) => unknown[] }[] = [
  { label: 'achievements', expected: 2, get: (o) => analysisOf(o).achievements as unknown[] },
  { label: 'lessons', expected: 2, get: (o) => analysisOf(o).lessons as unknown[] },
  { label: 'goals', expected: 3, get: (o) => goalsOf(o) },
  ...[0, 1, 2].map((i) => ({ label: `goals[${i}].tasks`, expected: 2, get: (o: Json) => goalsOf(o)[i].tasks as unknown[] })),
]

const wrongCount = fc
  .tuple(fc.constantFrom(...LISTS), fc.integer({ min: 0, max: 6 }))
  .filter(([l, n]) => n !== l.expected)
  .map<Mutation>(([l, n]) => ({
    label: `wrong count: ${l.label}=${n}`,
    apply: (o) => {
      const list = l.get(o)
      const last = list[list.length - 1]
      while (list.length > n) list.pop()
      while (list.length < n) list.push(structuredClone(last))
    },
  }))

const EXTRA_KEYS = ['extra', 'role', '__proto__', 'constructor', 'toString', '']
const extraKey = fc
  .tuple(fc.constantFrom('top', 'analysis', 'goal0', 'goal1', 'goal2'), fc.constantFrom(...EXTRA_KEYS))
  .map<Mutation>(([level, key]) => ({
    label: `extra key '${key}' at ${level}`,
    apply: (o) => {
      const target =
        level === 'top' ? o : level === 'analysis' ? analysisOf(o) : goalsOf(o)[Number(level.slice(4))]
      // __proto__는 대입이 아니라 own property로 정의해야 JSON에 실린다.
      Object.defineProperty(target, key, { value: 'x', enumerable: true, configurable: true, writable: true })
    },
  }))

const MISSING: { label: string; remove: (o: Json) => void }[] = [
  { label: 'analysis', remove: (o) => delete o.analysis },
  { label: 'goals', remove: (o) => delete o.goals },
  { label: 'summary', remove: (o) => delete analysisOf(o).summary },
  { label: 'achievements', remove: (o) => delete analysisOf(o).achievements },
  { label: 'lessons', remove: (o) => delete analysisOf(o).lessons },
  ...[0, 1, 2].flatMap((i) =>
    (['title', 'reason', 'tasks'] as const).map((key) => ({
      label: `goals[${i}].${key}`,
      remove: (o: Json) => delete goalsOf(o)[i][key],
    })),
  ),
]
const missingKey = fc.constantFrom(...MISSING).map<Mutation>((m) => ({
  label: `missing: ${m.label}`,
  apply: m.remove,
}))

const WRONG_VALUES: unknown[] = [5, 0, null, true, false, [], {}, [1, 2], { a: 1 }]
const WRONG_TYPE_TARGETS: { label: string; set: (o: Json, v: unknown) => void }[] = [
  ...STRING_FIELDS.map((f) => ({ label: f.label, set: f.set as (o: Json, v: unknown) => void })),
  { label: 'analysis', set: (o, v) => (o.analysis = v) },
  { label: 'goals', set: (o, v) => (o.goals = v) },
  { label: 'achievements', set: (o, v) => (analysisOf(o).achievements = v) },
  { label: 'lessons', set: (o, v) => (analysisOf(o).lessons = v) },
  { label: 'goals[1]', set: (o, v) => (goalsOf(o)[1] = v as Json) },
  { label: 'goals[2].tasks', set: (o, v) => (goalsOf(o)[2].tasks = v) },
]
const wrongType = fc
  .tuple(fc.constantFrom(...WRONG_TYPE_TARGETS), fc.constantFrom(...WRONG_VALUES))
  .map<Mutation>(([t, v]) => ({
    label: `wrong type: ${t.label}=${JSON.stringify(v)}`,
    apply: (o) => t.set(o, structuredClone(v)),
  }))

const mutation: fc.Arbitrary<Mutation> = fc.oneof(tooLong, emptyString, wrongCount, extraKey, missingKey, wrongType)

/** 변형 전에 표식을 넣는다. 표식이 든 필드가 변형으로 사라지지 않으면 응답 누출을 확인할 수 있다. */
function marked(result: ReportResult): Json {
  const o = structuredClone(result) as unknown as Json
  analysisOf(o).summary = `${MARKER} ${(analysisOf(o).summary as string).slice(0, 20)}`.slice(0, 40)
  goalsOf(o)[2].reason = MARKER
  return o
}

const invalidOutput: fc.Arbitrary<{ text: string; label: string }> = fc
  .tuple(validResult, mutation, wrapper)
  .map(([result, m, wrap]) => {
    const o = marked(result)
    m.apply(o)
    return { text: wrap(JSON.stringify(o)), label: m.label }
  })

// ---------------------------------------------------------------------------
// 파서 속성
// ---------------------------------------------------------------------------

describe('Property 7: parseReportResult 왕복', () => {
  it('유효한 ReportResult는 직렬화 후 파싱하면 원래 값과 같다(경계 길이, 코드 포인트 포함)', () => {
    fc.assert(
      fc.property(validResult, (result) => {
        const text = serializeReportResult(result)
        const parsed = parseReportResult(text)
        expect(parsed).toEqual(result)
        // 두 번째 왕복도 같은 문자열을 낸다(안정적이다).
        expect(serializeReportResult(parsed as ReportResult)).toBe(text)
      }),
      { numRuns: 500 },
    )
  })

  it('생성한 문자열은 필드별 길이 상한을 코드 포인트로 지킨다(생성기 자체 확인)', () => {
    fc.assert(
      fc.property(validResult, (r) => {
        expect(countCodePoints(r.analysis.summary)).toBeLessThanOrEqual(200)
        for (const s of [...r.analysis.achievements, ...r.analysis.lessons]) {
          expect(countCodePoints(s)).toBeGreaterThanOrEqual(1)
          expect(countCodePoints(s)).toBeLessThanOrEqual(60)
        }
        for (const g of r.goals) {
          expect(countCodePoints(g.title)).toBeLessThanOrEqual(30)
          expect(countCodePoints(g.reason)).toBeLessThanOrEqual(100)
        }
      }),
      { numRuns: 100 },
    )
  })

  it('순수 JSON, 들여쓴 JSON, 코드 펜스, 앞뒤 설명문으로 감싸도 같은 값을 돌려준다', () => {
    fc.assert(
      fc.property(validResult, wrapper, fc.constantFrom(undefined, 2, '\t'), (result, wrap, indent) => {
        const text = wrap(JSON.stringify(result, null, indent))
        expect(parseReportResult(text)).toEqual(result)
      }),
      { numRuns: 400 },
    )
  })

  it('각 필드의 상한과 상한 + 1 경계를 코드 포인트로 판정한다', () => {
    fc.assert(
      fc.property(
        validResult,
        fc.constantFrom(...STRING_FIELDS),
        fc.constantFrom('가', '😀', 'a', '\u0301'),
        (result, field, ch) => {
          const atMax = structuredClone(result) as unknown as Json
          field.set(atMax, ch.repeat(field.max))
          expect(parseReportResult(JSON.stringify(atMax))).toEqual(atMax)

          const over = structuredClone(result) as unknown as Json
          field.set(over, ch.repeat(field.max + 1))
          expect(parseReportResult(JSON.stringify(over))).toBeNull()
        },
      ),
      { numRuns: 300 },
    )
  })
})

describe('Property 7: 스키마를 어기는 출력은 null', () => {
  it('길이 초과, 빈 문자열, 개수 불일치, 추가·누락 키, 잘못된 타입은 항상 null이고 예외를 던지지 않는다', () => {
    fc.assert(
      fc.property(invalidOutput, ({ text }) => {
        expect(() => parseReportResult(text)).not.toThrow()
        expect(parseReportResult(text)).toBeNull()
      }),
      { numRuns: 1000 },
    )
  })

  it('잘린 JSON(앞부분만)은 null이다', () => {
    fc.assert(
      fc.property(validResult, fc.double({ min: 0, max: 1, noNaN: true }), (result, ratio) => {
        const text = JSON.stringify(result)
        const cut = Math.min(text.length - 1, Math.floor(ratio * text.length))
        expect(parseReportResult(text.slice(0, cut))).toBeNull()
      }),
      { numRuns: 300 },
    )
  })

  it('임의의 문자열에서 예외를 던지지 않고, 값을 돌려주면 스키마를 지킨 값이다', () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.string({ maxLength: 200 }),
          fc.string({ unit: 'binary', maxLength: 100 }),
          fc.json().map((j) => `{"analysis":${j},"goals":${j}}`),
          fc.constantFrom('', '{', '}', '}{', '{}', '[]', '{"analysis":{}}', 'null', '```json\n```'),
        ),
        (text) => {
          expect(() => parseReportResult(text)).not.toThrow()
          const parsed = parseReportResult(text)
          if (parsed !== null) {
            expect(parseReportResult(serializeReportResult(parsed))).toEqual(parsed)
          }
        },
      ),
      { numRuns: 500 },
    )
  })

  it('문자열이 아닌 입력은 null이다', () => {
    fc.assert(
      fc.property(fc.anything().filter((v) => typeof v !== 'string'), (value) => {
        expect(parseReportResult(value as never)).toBeNull()
      }),
      { numRuns: 100 },
    )
  })
})

// ---------------------------------------------------------------------------
// 핸들러: 형식이 틀린 모델 출력은 502 MODEL_OUTPUT_INVALID, 본문에 모델 출력이 없다
// ---------------------------------------------------------------------------

const config: ModelConfig = {
  modelId: 'amazon.nova-lite-v1:0',
  maxOutputTokens: 2000,
  temperature: 0.4,
  bedrockTimeoutMs: 22000,
  retryAfterSeconds: 7,
}

const requestEvent = {
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ achievements: 'a', regrets: 'r', goals: 'g' }),
  requestContext: { requestId: 'req-1' },
}

function handlerReturning(text: string) {
  let calls = 0
  const logs: string[] = []
  const handler = createHandler({
    bedrock: {
      async converse() {
        calls += 1
        return { text, stopReason: 'end_turn' }
      },
    },
    config,
    logger: {
      request: (e) => logs.push(JSON.stringify(e)),
      metrics: (m) => logs.push(JSON.stringify(m)),
    },
    now: () => 0,
  })
  return { handler, calls: () => calls, logs }
}

describe('Property 7: 핸들러와 모델 출력', () => {
  it('형식이 틀린 모델 출력은 502 MODEL_OUTPUT_INVALID이고 본문과 로그에 모델 출력이 없다', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.oneof(
          invalidOutput.map((o) => o.text),
          fc.constantFrom('', 'not json', '{', '[]', 'null').map((s) => `${s}${MARKER}`),
          fc.string({ maxLength: 80 }).map((s) => `${MARKER}${s.replace(/[{}]/g, '')}`),
        ),
        async (text) => {
          const { handler, calls, logs } = handlerReturning(text)
          const response = await handler(requestEvent)

          expect(response.statusCode).toBe(502)
          expect(JSON.parse(response.body)).toEqual({ error: { code: 'MODEL_OUTPUT_INVALID' } })
          expect(response.body).not.toContain(MARKER)
          expect(JSON.stringify(response.headers)).not.toContain(MARKER)
          expect(response.headers['Retry-After']).toBeUndefined()
          expect(logs.join('\n')).not.toContain(MARKER)
          expect(calls()).toBe(1)
        },
      ),
      { numRuns: 300 },
    )
  })

  it('유효한 모델 출력은 어떤 감싸기든 200과 원래 결과를 돌려준다', async () => {
    await fc.assert(
      fc.asyncProperty(validResult, wrapper, async (result, wrap) => {
        const { handler } = handlerReturning(wrap(JSON.stringify(result)))
        const response = await handler(requestEvent)
        expect(response.statusCode).toBe(200)
        expect(JSON.parse(response.body)).toEqual(result)
      }),
      { numRuns: 200 },
    )
  })
})
