/**
 * Property 5: 템플릿의 모델 ID 패턴과 코드의 판정은 일치한다
 *
 * `template.yaml`의 `ModelId` 파라미터 `AllowedPattern`을 실제 파일에서 읽어 정규식을 만들고,
 * `isFoundationModelId`와 같은 판정을 내는지 생성된 후보 문자열로 비교한다.
 * 정규식을 이 파일에 복사하지 않는다.
 *
 * **Validates: Requirements 9.8**
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import fc from 'fast-check'
import { parseDocument } from 'yaml'
import { describe, expect, it } from 'vitest'
import { MODEL_ID_ALLOWED_PATTERN, isFoundationModelId } from '../shared/modelId'

const TEMPLATE_PATH = join(dirname(fileURLToPath(import.meta.url)), '..', 'template.yaml')

// CloudFormation 단축 태그(!Ref 등)는 이 값을 읽는 데 필요 없으므로 경고만 끄고 파싱한다.
const doc = parseDocument(readFileSync(TEMPLATE_PATH, 'utf8'), { logLevel: 'silent' })
const allowedPattern = doc.getIn(['Parameters', 'ModelId', 'AllowedPattern'])

// CloudFormation은 AllowedPattern을 전체 문자열에 적용한다. 패턴이 ^와 $를 가지므로 test()와 같다.
const templateRegex = new RegExp(allowedPattern as string)
const matchesTemplate = (id: string) => templateRegex.test(id)

// ---------------------------------------------------------------------------
// 후보 생성기
// ---------------------------------------------------------------------------

const REGION_PREFIXES = ['us', 'us-gov', 'eu', 'apac', 'jp', 'au', 'ca', 'global']

const alnum = [...'abcdefghijklmnopqrstuvwxyz0123456789']
const word = fc
  .tuple(fc.constantFrom(...alnum), fc.array(fc.constantFrom(...alnum, '-'), { maxLength: 12 }))
  .map(([head, tail]) => head + tail.join(''))
const provider = word.filter((w) => !REGION_PREFIXES.includes(w))

/** 정상 Foundation Model ID: provider.model-name-vN[:M] */
const validId = fc
  .tuple(
    provider,
    word,
    fc.integer({ min: 1, max: 9 }),
    fc.option(fc.integer({ min: 0, max: 99 }), { nil: undefined }),
  )
  .map(([p, name, v, m]) => `${p}.${name}-v${v}${m === undefined ? '' : `:${m}`}`)

// 모델 ID 안에 점이 더 있는 정상 형태(예: meta.llama3.2-1b-instruct-v1:0)
const validIdWithDots = fc
  .tuple(provider, word, word, fc.integer({ min: 0, max: 9 }))
  .map(([p, a, b, m]) => `${p}.${a}.${b}-v1:${m}`)

const REAL_WORLD_IDS = [
  'amazon.nova-lite-v1:0',
  'amazon.nova-micro-v1:0',
  'anthropic.claude-3-haiku-20240307-v1:0',
  'meta.llama3-8b-instruct-v1:0',
  'mistral.mistral-7b-instruct-v0:2',
  'cohere.command-r-v1:0',
]

type Candidate = { kind: string; id: string; expected?: boolean }

const accepted: fc.Arbitrary<Candidate> = fc.oneof(
  validId.map((id) => ({ kind: 'valid', id, expected: true })),
  validIdWithDots.map((id) => ({ kind: 'valid-with-dots', id, expected: true })),
  fc.constantFrom(...REAL_WORLD_IDS).map((id) => ({ kind: 'real-world', id, expected: true })),
)

// 지역 접두사 조합(추론 프로필 ID 형태)
const prefixed: fc.Arbitrary<Candidate> = fc
  .tuple(fc.constantFrom(...REGION_PREFIXES), fc.oneof(validId, fc.constantFrom(...REAL_WORLD_IDS)))
  .map(([prefix, id]) => ({ kind: 'region-prefix', id: `${prefix}.${id}`, expected: false }))

const arns: fc.Arbitrary<Candidate> = fc
  .tuple(
    validId,
    fc.constantFrom(
      'arn:aws:bedrock:us-east-1::foundation-model/',
      'arn:aws:bedrock:us-west-2::foundation-model/',
      'arn:aws:bedrock:us-east-1:123456789012:inference-profile/',
      'arn:aws:bedrock:us-east-1:123456789012:application-inference-profile/',
      'arn:aws-us-gov:bedrock:us-gov-west-1::foundation-model/',
      'arn:',
    ),
  )
  .map(([id, head]) => ({ kind: 'arn', id: `${head}${id}`, expected: false }))

// 추론 프로필 ID: 지역 접두사 또는 슬래시가 들어간 형태
const inferenceProfiles: fc.Arbitrary<Candidate> = fc
  .tuple(fc.constantFrom('us', 'global', 'eu', 'apac'), fc.constantFrom(...REAL_WORLD_IDS))
  .chain(([prefix, id]) =>
    fc.constantFrom(
      `${prefix}.${id}`,
      `inference-profile/${prefix}.${id}`,
      `${prefix}.${id}/profile`,
      `profile/${id}`,
    ),
  )
  .map((id) => ({ kind: 'inference-profile', id, expected: false }))

const withSlash: fc.Arbitrary<Candidate> = fc
  .tuple(validId, fc.nat({ max: 40 }))
  .map(([id, at]) => ({ kind: 'slash', id: `${id.slice(0, at)}/${id.slice(at)}`, expected: false }))

// 잘못된 구분자와 형식 오류
const malformed: fc.Arbitrary<Candidate> = fc
  .oneof(
    fc.constantFrom('', ':', '.', '..', '-', 'a', 'a.', '.a', 'a:0', 'nodots'),
    word.filter((w) => !w.includes('.')),
    validId.map((id) => id.replace('.', '_')),
    validId.map((id) => id.replace('.', '-')),
    validId.map((id) => id.replace('.', '..')),
    validId.map((id) => id.replace('.', ':')),
    validId.map((id) => id.toUpperCase()),
    validId.map((id) => ` ${id}`),
    validId.map((id) => `${id} `),
    validId.map((id) => `${id}\n`),
    validId.map((id) => `\n${id}`),
    validId.map((id) => `${id}:`),
    validId.map((id) => `${id}:x`),
    validId.map((id) => `${id}:1:2`),
    validId.map((id) => `.${id}`),
    validId.map((id) => `-${id}`),
    validId.map((id) => id.replace('.', '.:')),
    // 접두사와 비슷하지만 접두사가 아닌 이름(허용 쪽 경계)
    fc.constantFrom('usa', 'us-east', 'euro', 'global-x', 'canada', 'apacx', 'jpn', 'aux').map((p) => `${p}.model-v1:0`),
    // 접두사 뒤에 점이 없는 형태
    fc.constantFrom(...REGION_PREFIXES).map((p) => `${p}-amazon.nova-lite-v1:0`),
  )
  .map((id) => ({ kind: 'malformed', id }))

// 정상 ID에 문자 하나를 넣거나 지우거나 바꾼 값(경계 탐색)
const mutated: fc.Arbitrary<Candidate> = fc
  .tuple(
    fc.oneof(validId, fc.constantFrom(...REAL_WORLD_IDS)),
    fc.nat({ max: 60 }),
    fc.constantFrom('insert', 'delete', 'replace'),
    fc.constantFrom('.', ':', '/', '-', '_', ' ', 'A', '\n', '\u0000', '가', '😀', '%', '*', 'a', '0'),
  )
  .map(([id, at, op, ch]) => {
    const i = at % (id.length + 1)
    const out =
      op === 'insert' ? id.slice(0, i) + ch + id.slice(i) : op === 'delete' ? id.slice(0, i) + id.slice(i + 1) : id.slice(0, i) + ch + id.slice(i + 1)
    return { kind: 'mutated', id: out }
  })

const arbitrary: fc.Arbitrary<Candidate> = fc.oneof(
  fc.string({ maxLength: 40 }).map((id) => ({ kind: 'random', id })),
  fc.string({ unit: 'binary', maxLength: 30 }).map((id) => ({ kind: 'random-binary', id })),
  fc.stringMatching(/^[a-z0-9.:\-/_A-Z ]{0,30}$/).map((id) => ({ kind: 'random-charset', id })),
)

const candidate: fc.Arbitrary<Candidate> = fc.oneof(
  { weight: 3, arbitrary: accepted },
  { weight: 2, arbitrary: prefixed },
  { weight: 2, arbitrary: arns },
  { weight: 1, arbitrary: inferenceProfiles },
  { weight: 1, arbitrary: withSlash },
  { weight: 3, arbitrary: malformed },
  { weight: 3, arbitrary: mutated },
  { weight: 3, arbitrary: arbitrary },
)

// ---------------------------------------------------------------------------
// 속성
// ---------------------------------------------------------------------------

describe('Property 5: 템플릿 AllowedPattern과 isFoundationModelId', () => {
  it('템플릿에서 AllowedPattern을 문자열로 읽었다', () => {
    expect(typeof allowedPattern).toBe('string')
    expect((allowedPattern as string).length).toBeGreaterThan(0)
    expect(doc.errors).toHaveLength(0)
  })

  it('템플릿의 패턴은 코드가 내보내는 MODEL_ID_ALLOWED_PATTERN과 같은 문자열이다', () => {
    expect(allowedPattern).toBe(MODEL_ID_ALLOWED_PATTERN)
  })

  it('모든 후보 문자열에서 템플릿 정규식과 isFoundationModelId의 판정이 같다', () => {
    fc.assert(
      fc.property(candidate, ({ kind, id, expected }) => {
        const byTemplate = matchesTemplate(id)
        const byCode = isFoundationModelId(id)
        expect(byTemplate, `${kind}: ${JSON.stringify(id)}`).toBe(byCode)
        // 종류가 정해진 후보는 기대 판정도 맞아야 한다(둘 다 같은 방향으로 틀리는 경우를 막는다).
        if (expected !== undefined) expect(byCode, `${kind}: ${JSON.stringify(id)}`).toBe(expected)
      }),
      { numRuns: 1000 },
    )
  })

  it('정상 ID는 양쪽 모두 허용하고, 접두사, ARN, 추론 프로필, 슬래시는 양쪽 모두 거부한다', () => {
    fc.assert(
      fc.property(
        fc.oneof(accepted, prefixed, arns, inferenceProfiles, withSlash),
        ({ id, expected }) => {
          expect(matchesTemplate(id)).toBe(expected)
          expect(isFoundationModelId(id)).toBe(expected)
        },
      ),
      { numRuns: 500 },
    )
  })

  it('임의 유니코드 문자열에서도 판정이 같다', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 60 }), (id) => {
        expect(matchesTemplate(id)).toBe(isFoundationModelId(id))
      }),
      { numRuns: 300 },
    )
  })
})
