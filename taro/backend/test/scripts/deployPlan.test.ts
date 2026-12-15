import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import fc from 'fast-check'
import { afterEach, describe, expect, it } from 'vitest'
import { foundationModelArn, isFoundationModelId } from '../../shared/modelId'
import { evaluateModelVerification } from '../../shared/modelVerification'
import {
  EVIDENCE_KEYS,
  EVIDENCE_MAX_AGE_MS,
  SMOKE_MAX_TOKENS,
  buildEvidence,
  buildSmokeRequest,
  checkEvidence,
  createFileEvidenceStore,
  decideSmoke,
  endRun,
  parseEvidence,
  readEvidence,
  readTemplateModelIdDefault,
  resolveModelId,
  smokeResultFor,
  startRun,
  toAvailabilityInput,
  toMetadataInput,
  writeEvidence,
} from '../../scripts/lib/deployPlan'
import type { EvidenceStore, SmokeDecision, VerificationEvidence } from '../../scripts/lib/deployPlan'

const BACKEND_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const templateText = readFileSync(join(BACKEND_DIR, 'template.yaml'), 'utf8')

const SECRET = 'SECRET-VALUE-9921'
const MODEL = 'amazon.nova-lite-v1:0'
const OTHER_MODEL = 'anthropic.claude-3-haiku-20240307-v1:0'
const ACCOUNT = '123456789012'
const RUN_ID = '3f2b8c1e-5d4a-4b7e-9c1d-0a1b2c3d4e5f'
const NOW = Date.parse('2026-03-01T12:00:00.000Z')

function memoryStore(initial: string | null = null) {
  let content = initial
  const calls: string[] = []
  const store: EvidenceStore = {
    read: () => content,
    write: (text) => {
      calls.push('write')
      content = text
    },
    remove: () => {
      calls.push('remove')
      content = null
    },
  }
  return { store, calls, get content() { return content } }
}

// ---------------------------------------------------------------------------
// 모델 ID 단일 출처
// ---------------------------------------------------------------------------

describe('resolveModelId (템플릿 기본값이 단일 출처)', () => {
  it('실제 템플릿에서 기본값을 읽고 환경 변수가 없으면 그 값을 쓴다', () => {
    const fromTemplate = readTemplateModelIdDefault(templateText)
    expect(fromTemplate).toBe('amazon.nova-lite-v1:0')

    const result = resolveModelId({ env: {}, templateText })
    expect(result).toEqual({
      ok: true,
      model: { modelId: fromTemplate, modelArn: foundationModelArn(fromTemplate as string), source: 'template' },
    })
  })

  it('ARCANA_MODEL_ID가 있으면 그 값이 우선하고 같은 ID에서 ARN을 만든다', () => {
    const result = resolveModelId({ env: { ARCANA_MODEL_ID: ` ${OTHER_MODEL} ` }, templateText })
    expect(result).toMatchObject({ ok: true, model: { modelId: OTHER_MODEL, source: 'env' } })
    if (result.ok) {
      expect(result.model.modelArn).toBe(`arn:aws:bedrock:us-east-1::foundation-model/${OTHER_MODEL}`)
    }
  })

  it('결정된 모델 객체는 변경할 수 없다', () => {
    const result = resolveModelId({ env: {}, templateText })
    expect(result.ok && Object.isFrozen(result.model)).toBe(true)
  })

  it.each([
    '',
    'us.amazon.nova-lite-v1:0',
    'global.anthropic.claude-sonnet-4-v1:0',
    'arn:aws:bedrock:us-east-1::foundation-model/amazon.nova-lite-v1:0',
    'a/b.c',
    `${SECRET}`,
  ])('환경 변수 값 %j가 형식에 맞지 않으면 실패하고 값을 출력하지 않는다', (bad) => {
    const result = resolveModelId({ env: { ARCANA_MODEL_ID: bad }, templateText })
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.failure.code).toBe('MODEL_ID_INVALID')
      expect(JSON.stringify(result)).not.toContain(SECRET)
    }
  })

  it('템플릿에 기본값이 없거나 형식이 틀리면 실패한다', () => {
    expect(resolveModelId({ env: {}, templateText: 'Parameters: {}' })).toMatchObject({
      ok: false,
      failure: { code: 'MODEL_ID_UNRESOLVED' },
    })
    expect(resolveModelId({ env: {}, templateText: 'not: [valid' })).toMatchObject({ ok: false })
    expect(
      resolveModelId({ env: {}, templateText: "Parameters:\n  ModelId:\n    Default: 'us.amazon.nova-lite-v1:0'\n" }),
    ).toMatchObject({ ok: false, failure: { code: 'MODEL_ID_INVALID' } })
  })

  it('배포 스크립트 코드에 모델 ID 문자열을 하드코딩하지 않는다', () => {
    const modelIdLiteral = /\b(amazon|anthropic|meta|mistral|cohere|ai21|deepseek)\.[a-z0-9][a-z0-9.-]*(:[0-9]+)?/
    for (const file of ['scripts/lib/deployPlan.ts', 'scripts/predeploy.ts']) {
      const source = readFileSync(join(BACKEND_DIR, file), 'utf8')
      const code = source
        .split(/\r?\n/)
        .filter((line) => !line.trim().startsWith('*') && !line.trim().startsWith('//') && !line.trim().startsWith('/*'))
        .join('\n')
      expect(code, file).not.toMatch(modelIdLiteral)
    }
  })

  it('어떤 입력에서도 성공한 모델 ID는 isFoundationModelId를 통과한다', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 40 }), (id) => {
        const result = resolveModelId({ env: { ARCANA_MODEL_ID: id }, templateText })
        expect(result.ok).toBe(isFoundationModelId(id.trim()))
        if (result.ok) expect(isFoundationModelId(result.model.modelId)).toBe(true)
      }),
      { numRuns: 300 },
    )
  })
})

// ---------------------------------------------------------------------------
// 검증 판정 규칙 (응답 정규화 + 기존 판정 함수)
// ---------------------------------------------------------------------------

const goodMetadataResponse = {
  modelDetails: {
    inferenceTypesSupported: ['ON_DEMAND'],
    outputModalities: ['TEXT'],
    modelLifecycle: { status: 'ACTIVE' },
  },
}
const goodAvailabilityResponse = {
  regionAvailability: 'AVAILABLE',
  authorizationStatus: 'AUTHORIZED',
  entitlementAvailability: 'AVAILABLE',
  agreementAvailability: { status: 'AVAILABLE' },
}

function verify(metadata: unknown, availability: unknown, smoke: 'passed' | 'failed' | 'skipped' = 'passed') {
  return evaluateModelVerification({
    modelId: MODEL,
    metadata: toMetadataInput(metadata),
    availability: toAvailabilityInput(availability),
    smoke,
  })
}

describe('모델 검증 규칙 (응답 정규화와 판정)', () => {
  it('모든 조건을 만족하면 통과한다', () => {
    expect(verify(goodMetadataResponse, goodAvailabilityResponse)).toEqual({ ok: true, failures: [] })
  })

  it('ON_DEMAND, TEXT, ACTIVE 중 하나라도 어긋나면 해당 이유로 실패한다', () => {
    const md = (patch: Record<string, unknown>) => ({
      modelDetails: { ...goodMetadataResponse.modelDetails, ...patch },
    })
    expect(verify(md({ inferenceTypesSupported: ['INFERENCE_PROFILE'] }), goodAvailabilityResponse).failures).toEqual([
      'NOT_ON_DEMAND',
    ])
    expect(verify(md({ outputModalities: ['IMAGE'] }), goodAvailabilityResponse).failures).toEqual(['NO_TEXT_OUTPUT'])
    expect(verify(md({ modelLifecycle: { status: 'LEGACY' } }), goodAvailabilityResponse).failures).toEqual([
      'LIFECYCLE_NOT_ACTIVE',
    ])
  })

  it('가용성 네 항목 중 하나라도 AVAILABLE/AUTHORIZED가 아니면 실패한다', () => {
    const av = (patch: Record<string, unknown>) => ({ ...goodAvailabilityResponse, ...patch })
    expect(verify(goodMetadataResponse, av({ regionAvailability: 'NOT_AVAILABLE' })).failures).toEqual([
      'REGION_UNAVAILABLE',
    ])
    expect(verify(goodMetadataResponse, av({ authorizationStatus: 'NOT_AUTHORIZED' })).failures).toEqual(['NOT_AUTHORIZED'])
    expect(verify(goodMetadataResponse, av({ entitlementAvailability: 'NOT_AVAILABLE' })).failures).toEqual([
      'ENTITLEMENT_UNAVAILABLE',
    ])
    expect(verify(goodMetadataResponse, av({ agreementAvailability: { status: 'PENDING' } })).failures).toEqual([
      'AGREEMENT_UNAVAILABLE',
    ])
  })

  it('agreementAvailability.errorMessage가 있으면 상태가 AVAILABLE이어도 실패하고 메시지를 옮기지 않는다', () => {
    const response = { ...goodAvailabilityResponse, agreementAvailability: { status: 'AVAILABLE', errorMessage: SECRET } }
    const input = toAvailabilityInput(response)
    expect(JSON.stringify(input)).not.toContain(SECRET)
    expect(verify(goodMetadataResponse, response).failures).toEqual(['AGREEMENT_UNAVAILABLE'])
  })

  it('문서에 없는 새 상태 값은 실패한다', () => {
    expect(
      verify(goodMetadataResponse, { ...goodAvailabilityResponse, regionAvailability: 'SOMETHING_NEW' }).failures,
    ).toEqual(['REGION_UNAVAILABLE'])
    expect(
      verify(goodMetadataResponse, { ...goodAvailabilityResponse, authorizationStatus: 'authorized' }).failures,
    ).toEqual(['NOT_AUTHORIZED'])
  })

  it('응답 필드가 누락되었거나 형식이 틀리면 CHECK_CALL_FAILED로 실패한다', () => {
    const brokenMetadata: unknown[] = [
      null,
      undefined,
      'text',
      {},
      { modelDetails: null },
      { modelDetails: {} },
      { modelDetails: { ...goodMetadataResponse.modelDetails, inferenceTypesSupported: undefined } },
      { modelDetails: { ...goodMetadataResponse.modelDetails, outputModalities: 'TEXT' } },
      { modelDetails: { ...goodMetadataResponse.modelDetails, modelLifecycle: undefined } },
      { modelDetails: { ...goodMetadataResponse.modelDetails, modelLifecycle: {} } },
      { modelDetails: { ...goodMetadataResponse.modelDetails, inferenceTypesSupported: ['ON_DEMAND', 5] } },
    ]
    for (const response of brokenMetadata) {
      expect(verify(response, goodAvailabilityResponse).failures, JSON.stringify(response)).toContain('CHECK_CALL_FAILED')
    }

    const brokenAvailability: unknown[] = [
      null,
      {},
      { ...goodAvailabilityResponse, regionAvailability: undefined },
      { ...goodAvailabilityResponse, authorizationStatus: 5 },
      { ...goodAvailabilityResponse, entitlementAvailability: null },
      { ...goodAvailabilityResponse, agreementAvailability: undefined },
      { ...goodAvailabilityResponse, agreementAvailability: {} },
      { ...goodAvailabilityResponse, agreementAvailability: 'AVAILABLE' },
    ]
    for (const response of brokenAvailability) {
      expect(verify(goodMetadataResponse, response).failures, JSON.stringify(response)).toContain('CHECK_CALL_FAILED')
    }
  })

  it('임의의 응답 값에서 예외 없이 판정하고 통과는 좋은 응답일 때만 나온다', () => {
    fc.assert(
      fc.property(fc.anything(), fc.anything(), (metadata, availability) => {
        const result = verify(metadata, availability)
        if (result.ok) {
          expect(toMetadataInput(metadata)?.lifecycleStatus).toBe('ACTIVE')
          expect(toAvailabilityInput(availability)).toMatchObject({
            region: 'AVAILABLE',
            authorization: 'AUTHORIZED',
            entitlement: 'AVAILABLE',
            agreement: 'AVAILABLE',
          })
        }
      }),
      { numRuns: 300 },
    )
  })

  it('스모크가 실패하면 메타데이터와 가용성이 좋아도 실패한다', () => {
    expect(verify(goodMetadataResponse, goodAvailabilityResponse, 'failed').failures).toEqual(['SMOKE_FAILED'])
  })
})

// ---------------------------------------------------------------------------
// 스모크 규칙
// ---------------------------------------------------------------------------

describe('decideSmoke', () => {
  it('첫 배포(스택 없음)는 스모크가 필수이고 --skip-smoke를 거부한다', () => {
    for (const deployed of [null, undefined, '', '   ']) {
      const run = decideSmoke(deployed, MODEL, false)
      expect(run).toEqual({ ok: true, runSmoke: true, skipped: false, required: true, reason: 'first_deploy' })

      const skip = decideSmoke(deployed, MODEL, true)
      expect(skip.ok).toBe(false)
      expect(skip.runSmoke).toBe(true)
      expect(skip.skipped).toBe(false)
      expect(skip.failure?.code).toBe('SKIP_SMOKE_REJECTED_FIRST_DEPLOY')
    }
  })

  it('모델 변경은 스모크가 필수이고 --skip-smoke를 거부한다', () => {
    expect(decideSmoke(OTHER_MODEL, MODEL, false)).toEqual({
      ok: true,
      runSmoke: true,
      skipped: false,
      required: true,
      reason: 'model_changed',
    })
    const skip = decideSmoke(OTHER_MODEL, MODEL, true)
    expect(skip.ok).toBe(false)
    expect(skip.runSmoke).toBe(true)
    expect(skip.failure?.code).toBe('SKIP_SMOKE_REJECTED_MODEL_CHANGED')
  })

  it('같은 모델 재배포는 기본으로 스모크를 실행하고 --skip-smoke가 명시될 때만 생략한다', () => {
    expect(decideSmoke(MODEL, MODEL, false)).toEqual({
      ok: true,
      runSmoke: true,
      skipped: false,
      required: false,
      reason: 'same_model',
    })
    expect(decideSmoke(MODEL, MODEL, true)).toEqual({
      ok: true,
      runSmoke: false,
      skipped: true,
      required: false,
      reason: 'same_model',
    })
  })

  it('세 상황과 스킵 플래그의 모든 조합을 나열한다', () => {
    const table: [string | null, boolean, { ok: boolean; runSmoke: boolean; skipped: boolean }][] = [
      [null, false, { ok: true, runSmoke: true, skipped: false }],
      [null, true, { ok: false, runSmoke: true, skipped: false }],
      [OTHER_MODEL, false, { ok: true, runSmoke: true, skipped: false }],
      [OTHER_MODEL, true, { ok: false, runSmoke: true, skipped: false }],
      [MODEL, false, { ok: true, runSmoke: true, skipped: false }],
      [MODEL, true, { ok: true, runSmoke: false, skipped: true }],
    ]
    for (const [deployed, flag, expected] of table) {
      expect(decideSmoke(deployed, MODEL, flag), `${deployed}/${flag}`).toMatchObject(expected)
    }
  })

  it('스모크가 필수인 실행은 어떤 입력에서도 생략되지 않는다', () => {
    fc.assert(
      fc.property(
        fc.option(fc.constantFrom(MODEL, OTHER_MODEL, '', '  '), { nil: undefined }),
        fc.constantFrom(MODEL, OTHER_MODEL),
        fc.boolean(),
        (deployed, requested, flag) => {
          const d = decideSmoke(deployed, requested, flag)
          if (d.required) {
            expect(d.skipped).toBe(false)
            expect(d.runSmoke).toBe(true)
          }
          // 생략은 같은 모델이고 플래그가 있을 때만 일어난다.
          expect(d.skipped).toBe(d.reason === 'same_model' && flag)
          expect(d.ok).toBe(!(d.required && flag))
        },
      ),
      { numRuns: 200 },
    )
  })

  it('--skip-smoke는 스모크에만 영향을 준다: 메타데이터와 가용성 판정은 그대로 실패한다', () => {
    const decision = decideSmoke(MODEL, MODEL, true)
    expect(decision.skipped).toBe(true)
    const result = evaluateModelVerification({
      modelId: MODEL,
      metadata: toMetadataInput({
        modelDetails: { ...goodMetadataResponse.modelDetails, modelLifecycle: { status: 'LEGACY' } },
      }),
      availability: toAvailabilityInput({ ...goodAvailabilityResponse, authorizationStatus: 'NOT_AUTHORIZED' }),
      smoke: smokeResultFor(decision, null),
    })
    expect(result.ok).toBe(false)
    expect(result.failures).toEqual(expect.arrayContaining(['LIFECYCLE_NOT_ACTIVE', 'NOT_AUTHORIZED']))
    expect(result.failures).not.toContain('SMOKE_FAILED')
  })

  it('smokeResultFor는 필수 스모크를 skipped로 만들지 않고 결과가 없으면 failed다', () => {
    expect(smokeResultFor(decideSmoke(MODEL, MODEL, true), null)).toBe('skipped')
    expect(smokeResultFor(decideSmoke(MODEL, MODEL, false), 'passed')).toBe('passed')
    expect(smokeResultFor(decideSmoke(MODEL, MODEL, false), 'failed')).toBe('failed')
    expect(smokeResultFor(decideSmoke(MODEL, MODEL, false), null)).toBe('failed')
    expect(smokeResultFor(decideSmoke(null, MODEL, false), null)).toBe('failed')
    // 거부된 결정(첫 배포 + skip)은 skipped가 될 수 없다.
    expect(smokeResultFor(decideSmoke(null, MODEL, true), null)).toBe('failed')
    expect(smokeResultFor(decideSmoke(OTHER_MODEL, MODEL, true), 'passed')).toBe('passed')
  })

  it('스모크 요청은 출력 토큰 5로 제한하고 사용자 입력을 담지 않는다', () => {
    const request = buildSmokeRequest(MODEL)
    expect(SMOKE_MAX_TOKENS).toBe(5)
    expect(request.inferenceConfig).toEqual({ maxTokens: 5 })
    expect(request.modelId).toBe(MODEL)
    expect(request.messages).toHaveLength(1)
    expect(JSON.stringify(request)).not.toMatch(/achievements|regrets|goals/)
  })
})

// ---------------------------------------------------------------------------
// 검증 증거
// ---------------------------------------------------------------------------

const evidenceOf = (patch: Partial<VerificationEvidence> = {}): VerificationEvidence => ({
  ...buildEvidence({ runId: RUN_ID, modelId: MODEL, accountId: ACCOUNT, smokeResult: 'passed', now: NOW }),
  ...patch,
})

const runDecision = decideSmoke(null, MODEL, false)
const skipDecision = decideSmoke(MODEL, MODEL, true)
const expectation = (patch: Record<string, unknown> = {}) => ({
  runId: RUN_ID,
  modelId: MODEL,
  accountId: ACCOUNT,
  smoke: runDecision,
  now: NOW + 60_000,
  ...patch,
})

describe('검증 증거: 생성과 저장', () => {
  it('요구한 항목만 담는다(runId, modelId, region, accountId, smokeResult, timestamp와 단계 통과 여부)', () => {
    const evidence = evidenceOf()
    expect(Object.keys(evidence).sort()).toEqual([...EVIDENCE_KEYS].sort())
    expect(evidence).toEqual({
      version: 1,
      runId: RUN_ID,
      modelId: MODEL,
      region: 'us-east-1',
      accountId: ACCOUNT,
      metadataPassed: true,
      availabilityPassed: true,
      smokeResult: 'passed',
      timestamp: '2026-03-01T12:00:00.000Z',
    })
  })

  it('startRun은 매번 새 runId를 만들고 이전 증거 파일을 먼저 삭제한다', () => {
    const memory = memoryStore(JSON.stringify(evidenceOf()))
    const first = startRun(memory.store)
    const second = startRun(memory.store)
    expect(first).not.toBe(second)
    expect(first).toMatch(/^[0-9a-f-]{36}$/)
    expect(memory.calls).toEqual(['remove', 'remove'])
    expect(memory.content).toBeNull()
  })

  it('startRun이 만든 runId가 아닌 증거는 같은 모델과 계정이어도 거부된다(이전 증거 재사용 금지)', () => {
    const old = evidenceOf({ runId: '11111111-2222-4333-8444-555555555555' })
    const memory = memoryStore(JSON.stringify(old))
    const runId = startRun(memory.store, () => RUN_ID)
    expect(runId).toBe(RUN_ID)
    // 삭제되어 읽히지 않는다.
    expect(readEvidence(memory.store)).toBeNull()
    // 설령 남아 있었더라도 runId가 달라 거부된다.
    expect(checkEvidence(old, expectation()).reasons).toContain('RUN_ID_MISMATCH')
  })

  it('writeEvidence는 고정된 키 순서의 JSON으로 저장하고 readEvidence가 같은 값을 읽는다', () => {
    const memory = memoryStore()
    const evidence = evidenceOf({ smokeResult: 'skipped' })
    writeEvidence(memory.store, evidence)
    expect(Object.keys(JSON.parse(memory.content as string))).toEqual([...EVIDENCE_KEYS])
    expect(readEvidence(memory.store)).toEqual(evidence)
  })

  it('endRun은 증거를 삭제하고 삭제 실패를 예외 없이 알린다', () => {
    const memory = memoryStore(JSON.stringify(evidenceOf()))
    expect(endRun(memory.store)).toBe(true)
    expect(memory.content).toBeNull()
    expect(
      endRun({
        read: () => null,
        write: () => undefined,
        remove: () => {
          throw new Error(SECRET)
        },
      }),
    ).toBe(false)
  })

  it('증거 파일에 자격 증명, 입력 원문, 오류 메시지가 들어가지 않는다', () => {
    const memory = memoryStore()
    writeEvidence(memory.store, evidenceOf())
    const text = memory.content as string
    expect(text).not.toMatch(/AKIA|secret|token|password|credential|session|achievements|regrets|goals|arn:/i)
  })

  describe('실제 임시 폴더를 쓰는 파일 저장소', () => {
    const dirs: string[] = []
    afterEach(() => {
      for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
    })

    it('쓰기, 읽기, 삭제가 동작하고 없는 파일은 null이다', () => {
      const dir = mkdtempSync(join(tmpdir(), 'arcana-evidence-'))
      dirs.push(dir)
      const path = join(dir, '.aws-sam', 'model-verification.json')
      const store = createFileEvidenceStore(path)

      expect(readEvidence(store)).toBeNull()
      writeEvidence(store, evidenceOf())
      expect(existsSync(path)).toBe(true)
      expect(readEvidence(store)).toEqual(evidenceOf())

      const runId = startRun(store, () => RUN_ID)
      expect(runId).toBe(RUN_ID)
      expect(existsSync(path)).toBe(false)
      expect(endRun(store)).toBe(true)
    })
  })
})

describe('검증 증거: 형식 검사', () => {
  it('유효한 증거를 해석한다', () => {
    expect(parseEvidence(evidenceOf())).toEqual(evidenceOf())
  })

  it.each([
    ['null', null],
    ['문자열', 'x'],
    ['배열', []],
    ['빈 객체', {}],
    ['추가 키', { ...evidenceOf(), extra: SECRET }],
    ['version 다름', { ...evidenceOf(), version: 2 }],
    ['runId 형식', { ...evidenceOf(), runId: 'not-a-uuid' }],
    ['runId 숫자', { ...evidenceOf(), runId: 5 }],
    ['modelId 접두사', { ...evidenceOf(), modelId: 'us.amazon.nova-lite-v1:0' }],
    ['modelId ARN', { ...evidenceOf(), modelId: 'arn:aws:bedrock:us-east-1::foundation-model/x.y' }],
    ['region 빈 값', { ...evidenceOf(), region: '' }],
    ['accountId 11자리', { ...evidenceOf(), accountId: '12345678901' }],
    ['accountId 글자', { ...evidenceOf(), accountId: '12345678901a' }],
    ['metadataPassed 문자열', { ...evidenceOf(), metadataPassed: 'true' }],
    ['availabilityPassed 숫자', { ...evidenceOf(), availabilityPassed: 1 }],
    ['smokeResult failed', { ...evidenceOf(), smokeResult: 'failed' }],
    ['smokeResult 알 수 없음', { ...evidenceOf(), smokeResult: 'maybe' }],
    ['timestamp 형식', { ...evidenceOf(), timestamp: '2026-03-01 12:00:00' }],
    ['timestamp 시간대 없음', { ...evidenceOf(), timestamp: '2026-03-01T12:00:00' }],
    ['timestamp 존재하지 않는 날짜', { ...evidenceOf(), timestamp: '2026-13-45T99:99:99Z' }],
  ])('%s은(는) 거부한다', (_label, value) => {
    expect(parseEvidence(value)).toBeNull()
    expect(checkEvidence(value, expectation())).toEqual({
      ok: false,
      reasons: [value === null ? 'EVIDENCE_MISSING' : 'EVIDENCE_MALFORMED'],
    })
  })

  it('파일이 없거나 JSON이 아니면 읽기 결과가 null이다', () => {
    expect(readEvidence(memoryStore(null).store)).toBeNull()
    expect(readEvidence(memoryStore('{not json').store)).toBeNull()
    expect(readEvidence(memoryStore('[]').store)).toBeNull()
  })

  it('임의 JSON 값은 증거로 통과하지 못하거나 통과해도 모든 필드가 유효하다', () => {
    fc.assert(
      fc.property(fc.anything(), (value) => {
        const parsed = parseEvidence(value)
        if (parsed !== null) {
          expect(Object.keys(parsed)).toHaveLength(EVIDENCE_KEYS.length)
          expect(parsed.accountId).toMatch(/^[0-9]{12}$/)
          expect(isFoundationModelId(parsed.modelId)).toBe(true)
        }
      }),
      { numRuns: 300 },
    )
  })
})

describe('검증 증거: 배포 직전 확인', () => {
  it('runId, 모델, 리전, 계정이 모두 일치하고 30분 이내이며 스모크를 통과했으면 허용한다', () => {
    expect(checkEvidence(evidenceOf(), expectation())).toEqual({ ok: true, reasons: [] })
  })

  it('거부 사유를 하나씩 확인한다', () => {
    expect(checkEvidence(evidenceOf({ runId: '11111111-2222-4333-8444-555555555555' }), expectation()).reasons).toEqual([
      'RUN_ID_MISMATCH',
    ])
    expect(checkEvidence(evidenceOf({ modelId: OTHER_MODEL }), expectation()).reasons).toEqual(['MODEL_ID_MISMATCH'])
    expect(checkEvidence(evidenceOf({ region: 'us-west-2' }), expectation()).reasons).toEqual(['REGION_MISMATCH'])
    expect(checkEvidence(evidenceOf({ region: 'ap-northeast-2' }), expectation()).reasons).toEqual(['REGION_MISMATCH'])
    expect(checkEvidence(evidenceOf({ accountId: '999999999999' }), expectation()).reasons).toEqual(['ACCOUNT_MISMATCH'])
    expect(checkEvidence(evidenceOf({ metadataPassed: false }), expectation()).reasons).toEqual(['CHECKS_NOT_PASSED'])
    expect(checkEvidence(evidenceOf({ availabilityPassed: false }), expectation()).reasons).toEqual(['CHECKS_NOT_PASSED'])
  })

  it('기대 리전이 us-east-1이 아니면 증거 리전이 맞아도 거부한다', () => {
    expect(checkEvidence(evidenceOf(), expectation({ region: 'eu-west-1' })).reasons).toEqual(['REGION_MISMATCH'])
  })

  it('만료 경계: 30분 정각은 허용하고 1밀리초 지나면 거부한다', () => {
    const edge = expectation({ now: NOW + EVIDENCE_MAX_AGE_MS })
    expect(checkEvidence(evidenceOf(), edge).ok).toBe(true)
    const over = expectation({ now: NOW + EVIDENCE_MAX_AGE_MS + 1 })
    expect(checkEvidence(evidenceOf(), over)).toEqual({ ok: false, reasons: ['EVIDENCE_EXPIRED'] })
  })

  it('미래 시각 증거는 시계 오차 1분까지만 허용한다', () => {
    expect(checkEvidence(evidenceOf(), expectation({ now: NOW - 60_000 })).ok).toBe(true)
    expect(checkEvidence(evidenceOf(), expectation({ now: NOW - 60_001 })).reasons).toEqual(['EVIDENCE_FROM_FUTURE'])
  })

  it('여러 문제가 겹치면 이유를 모두 돌려주고 값은 출력하지 않는다', () => {
    const result = checkEvidence(
      evidenceOf({ modelId: OTHER_MODEL, accountId: '999999999999', region: 'us-west-2' }),
      expectation({ now: NOW + EVIDENCE_MAX_AGE_MS + 1 }),
    )
    expect(result.ok).toBe(false)
    expect(result.reasons.sort()).toEqual(['ACCOUNT_MISMATCH', 'EVIDENCE_EXPIRED', 'MODEL_ID_MISMATCH', 'REGION_MISMATCH'].sort())
    expect(JSON.stringify(result)).not.toMatch(/\d{12}|us-west-2|anthropic/)
  })

  it('스모크가 필수인 실행(첫 배포, 모델 변경)은 skipped 증거를 거부한다', () => {
    for (const decision of [decideSmoke(null, MODEL, false), decideSmoke(OTHER_MODEL, MODEL, false)]) {
      expect(checkEvidence(evidenceOf({ smokeResult: 'skipped' }), expectation({ smoke: decision })).reasons).toEqual([
        'SMOKE_NOT_EXECUTED',
      ])
      expect(checkEvidence(evidenceOf({ smokeResult: 'passed' }), expectation({ smoke: decision })).ok).toBe(true)
    }
  })

  it('스모크를 기본 실행하는 동일 모델 재배포도 passed 증거만 받는다', () => {
    const decision = decideSmoke(MODEL, MODEL, false)
    expect(checkEvidence(evidenceOf({ smokeResult: 'skipped' }), expectation({ smoke: decision })).reasons).toEqual([
      'SMOKE_NOT_EXECUTED',
    ])
  })

  it('--skip-smoke가 허용된 재배포는 skipped 증거를 받고 passed 증거는 결정과 어긋나 거부한다', () => {
    expect(checkEvidence(evidenceOf({ smokeResult: 'skipped' }), expectation({ smoke: skipDecision })).ok).toBe(true)
    expect(checkEvidence(evidenceOf({ smokeResult: 'passed' }), expectation({ smoke: skipDecision })).reasons).toEqual([
      'SMOKE_NOT_EXECUTED',
    ])
  })

  it('거부된 스모크 결정(첫 배포에 --skip-smoke)으로는 어떤 증거도 통과하지 못한다', () => {
    const rejected = decideSmoke(null, MODEL, true)
    for (const smokeResult of ['passed', 'skipped'] as const) {
      const result = checkEvidence(evidenceOf({ smokeResult }), expectation({ smoke: rejected }))
      expect(result.ok).toBe(false)
      expect(result.reasons).toContain('SMOKE_SKIP_NOT_ALLOWED')
    }
  })

  it('속성: 모든 필드가 일치해도 한 필드만 바꾸면 항상 거부된다', () => {
    const mutations: [string, (e: VerificationEvidence) => Partial<VerificationEvidence>][] = [
      ['runId', () => ({ runId: '9a9a9a9a-1111-4222-8333-444444444444' })],
      ['modelId', () => ({ modelId: OTHER_MODEL })],
      ['region', (e) => ({ region: e.region === 'us-east-1' ? 'us-west-2' : 'us-east-1x' })],
      ['accountId', () => ({ accountId: '000000000000' })],
    ]
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: EVIDENCE_MAX_AGE_MS }),
        fc.constantFrom(...mutations),
        (age, [, mutate]) => {
          const base = evidenceOf()
          const at = expectation({ now: NOW + age })
          expect(checkEvidence(base, at).ok).toBe(true)
          expect(checkEvidence({ ...base, ...mutate(base) }, at).ok).toBe(false)
        },
      ),
      { numRuns: 200 },
    )
  })

  it('속성: 생성 후 30분을 넘기면 어떤 시각에서도 만료로 거부한다', () => {
    fc.assert(
      fc.property(fc.integer({ min: EVIDENCE_MAX_AGE_MS + 1, max: 7 * 24 * 60 * 60 * 1000 }), (age) => {
        const result = checkEvidence(evidenceOf(), expectation({ now: NOW + age }))
        expect(result.ok).toBe(false)
        expect(result.reasons).toContain('EVIDENCE_EXPIRED')
      }),
      { numRuns: 200 },
    )
  })

  it('속성: 30분 이내의 일치하는 증거는 항상 허용한다', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: EVIDENCE_MAX_AGE_MS }),
        fc.constantFrom<[SmokeDecision, 'passed' | 'skipped']>(
          [decideSmoke(null, MODEL, false), 'passed'],
          [decideSmoke(OTHER_MODEL, MODEL, false), 'passed'],
          [decideSmoke(MODEL, MODEL, false), 'passed'],
          [decideSmoke(MODEL, MODEL, true), 'skipped'],
        ),
        (age, [decision, smokeResult]) => {
          const result = checkEvidence(evidenceOf({ smokeResult }), expectation({ smoke: decision, now: NOW + age }))
          expect(result).toEqual({ ok: true, reasons: [] })
        },
      ),
      { numRuns: 200 },
    )
  })
})
