/**
 * Feature: arcana-aws-backend, Property 4: 모델 ID 판정은 직접 호출 Foundation Model ID만 허용하고 권한 ARN은 같은 ID에서 만들어진다
 *
 * **Validates: Requirements 7.3, 7.4, 9.5, 9.6, 9.7, 9.11**
 */
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { MODEL_ID_ALLOWED_PATTERN, foundationModelArn, isFoundationModelId } from '../../shared/modelId'

const RUNS = { numRuns: 200 }

const REGION_PREFIXES = ['us', 'us-gov', 'eu', 'apac', 'jp', 'au', 'ca', 'global']

const alnum = 'abcdefghijklmnopqrstuvwxyz0123456789'.split('')
const word = fc
  .tuple(
    fc.constantFrom(...alnum),
    fc.array(fc.constantFrom(...alnum, '-'), { maxLength: 12 }),
  )
  .map(([head, tail]) => head + tail.join(''))

const provider = word.filter((p) => !REGION_PREFIXES.includes(p))

const validId = fc
  .tuple(
    provider,
    word,
    fc.integer({ min: 1, max: 9 }),
    fc.option(fc.integer({ min: 0, max: 99 }), { nil: undefined }),
  )
  .map(([p, name, v, m]) => `${p}.${name}-v${v}${m === undefined ? '' : `:${m}`}`)

const prefixed = fc
  .tuple(fc.constantFrom(...REGION_PREFIXES), validId)
  .map(([prefix, id]) => `${prefix}.${id}`)

const arnLike = fc
  .tuple(validId, fc.string({ maxLength: 20 }))
  .map(([id, extra]) => `arn:aws:bedrock:us-east-1::foundation-model/${id}${extra}`)

const withSlash = fc
  .tuple(validId, fc.nat({ max: 40 }))
  .map(([id, at]) => `${id.slice(0, at)}/${id.slice(at)}`)

const malformed = fc.oneof(
  fc.constant(''),
  fc.constant(':'),
  fc.constant('.'),
  word.filter((w) => !w.includes('.')), // 점 없음
  validId.map((id) => id.toUpperCase()), // 대문자
  validId.map((id) => ` ${id}`), // 앞 공백
  validId.map((id) => `${id} `), // 뒤 공백
  validId.map((id) => `${id}:`), // 빈 버전
  validId.map((id) => `${id}:x`), // 숫자 아님
  validId.map((id) => `${id}:1:2`), // 콜론 중복
  validId.map((id) => `.${id}`), // 빈 provider
  validId.map((id) => id.replace('.', '.:')), // 이름이 콜론으로 시작
)

const rejected = fc.oneof(prefixed, arnLike, withSlash, malformed)

describe('Property 4: 모델 ID 판정과 ARN', () => {
  it('접두사 없는 provider.model-name-vN:M 형식만 허용한다', () => {
    fc.assert(
      fc.property(validId, (id) => {
        expect(isFoundationModelId(id)).toBe(true)
        expect(new RegExp(MODEL_ID_ALLOWED_PATTERN).test(id)).toBe(true)
      }),
      RUNS,
    )
  })

  it('리전 접두사, arn:, /, 형식 오류는 모두 거부한다', () => {
    fc.assert(
      fc.property(rejected, (id) => {
        expect(isFoundationModelId(id)).toBe(false)
      }),
      RUNS,
    )
  })

  it('허용된 ID의 ARN은 정확한 형식이고 다른 리전이나 inference-profile이 없다', () => {
    fc.assert(
      fc.property(validId, (id) => {
        const arn = foundationModelArn(id)
        expect(arn).toBe(`arn:aws:bedrock:us-east-1::foundation-model/${id}`)
        const head = arn.slice(0, arn.length - id.length)
        expect(head).toBe('arn:aws:bedrock:us-east-1::foundation-model/')
        expect(head).not.toContain('inference-profile')
        expect(head.match(/[a-z]{2}(-[a-z]+)+-\d/g)).toEqual(['us-east-1'])
      }),
      RUNS,
    )
  })

  it('거부된 ID는 ARN을 만들 때 예외를 던진다', () => {
    fc.assert(
      fc.property(rejected, (id) => {
        expect(() => foundationModelArn(id)).toThrow()
      }),
      RUNS,
    )
  })

  it('임의 문자열에서 isFoundationModelId와 MODEL_ID_ALLOWED_PATTERN 정규식 검사 결과가 일치한다', () => {
    const allowedPattern = new RegExp(MODEL_ID_ALLOWED_PATTERN)
    fc.assert(
      fc.property(fc.string(), (id) => {
        expect(isFoundationModelId(id)).toBe(allowedPattern.test(id))
      }),
      RUNS,
    )
  })
})
