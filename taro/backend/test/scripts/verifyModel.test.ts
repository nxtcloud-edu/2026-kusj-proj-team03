import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import fc from 'fast-check'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  EVIDENCE_KEYS,
  buildSmokeRequest,
  checkEvidence,
  createFileEvidenceStore,
  decideSmoke,
  parseEvidence,
  readEvidence,
} from '../../scripts/lib/deployPlan'
import type { EvidenceStore } from '../../scripts/lib/deployPlan'
import { parseVerifyArgs, runModelVerification, safeErrorName } from '../../scripts/verifyModel'
import type { VerifyModelDeps, VerifyModelInput, VerifyModelPorts } from '../../scripts/verifyModel'

const BACKEND_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const templateText = readFileSync(join(BACKEND_DIR, 'template.yaml'), 'utf8')

const SECRET = 'SECRET-VALUE-7712'
const ACCOUNT = '123456789012'
const OTHER_MODEL = 'anthropic.claude-3-haiku-20240307-v1:0'
const RUN_ID = '3f2b8c1e-5d4a-4b7e-9c1d-0a1b2c3d4e5f'
const NOW = Date.parse('2026-03-01T12:00:00.000Z')

// 템플릿의 기본 모델 ID(단일 출처)를 읽는다.
const DEFAULT_MODEL = (/Default: '(amazon\.[^']+)'/.exec(templateText) as RegExpExecArray)[1]

const goodMetadata = {
  modelDetails: {
    modelId: DEFAULT_MODEL,
    inferenceTypesSupported: ['ON_DEMAND'],
    outputModalities: ['TEXT'],
    modelLifecycle: { status: 'ACTIVE' },
  },
}
const goodAvailability = {
  modelId: DEFAULT_MODEL,
  regionAvailability: 'AVAILABLE',
  authorizationStatus: 'AUTHORIZED',
  entitlementAvailability: 'AVAILABLE',
  agreementAvailability: { status: 'AVAILABLE' },
}

function sdkError(name: string): Error {
  const error = new Error(`raw message ${SECRET}`)
  error.name = name
  return Object.assign(error, { $response: { body: SECRET }, $metadata: { requestId: SECRET } })
}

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

type Overrides = Partial<{
  metadata: () => Promise<unknown>
  availability: () => Promise<unknown>
  smoke: () => Promise<void>
  account: () => Promise<string>
}>

function setup(overrides: Overrides = {}, storeInitial: string | null = null) {
  const calls: string[] = []
  const smokeRequests: unknown[] = []
  const ports: VerifyModelPorts = {
    getFoundationModel: async (modelId) => {
      calls.push(`metadata:${modelId}`)
      return (overrides.metadata ?? (async () => goodMetadata))()
    },
    getFoundationModelAvailability: async (modelId) => {
      calls.push(`availability:${modelId}`)
      return (overrides.availability ?? (async () => goodAvailability))()
    },
    converseSmoke: async (request) => {
      calls.push('smoke')
      smokeRequests.push(request)
      return (overrides.smoke ?? (async () => undefined))()
    },
    getCallerAccountId: async () => {
      calls.push('account')
      return (overrides.account ?? (async () => ACCOUNT))()
    },
  }
  const createPorts = vi.fn(() => ports)
  const memory = memoryStore(storeInitial)
  const deps: VerifyModelDeps = { createPorts, store: memory.store, newRunId: () => RUN_ID }
  return { deps, calls, smokeRequests, createPorts, memory }
}

const input = (patch: Partial<VerifyModelInput> = {}): VerifyModelInput => ({
  env: {},
  templateText,
  skipSmoke: false,
  deployedModelId: null,
  now: () => NOW,
  ...patch,
})

// ---------------------------------------------------------------------------
// 성공 경로와 증거
// ---------------------------------------------------------------------------

describe('runModelVerification: 정상 응답', () => {
  it('첫 배포: 네 호출을 모두 하고 스모크는 maxTokens 5로 보내며 통과 증거를 쓴다', async () => {
    const { deps, calls, smokeRequests, memory } = setup()
    const result = await runModelVerification(input(), deps)

    expect(result).toMatchObject({ ok: true, exitCode: 0, smoke: 'passed', failures: [], evidenceWritten: true })
    expect(result.modelId).toBe(DEFAULT_MODEL)
    expect(calls).toEqual(['account', `metadata:${DEFAULT_MODEL}`, `availability:${DEFAULT_MODEL}`, 'smoke'])
    expect(smokeRequests).toEqual([buildSmokeRequest(DEFAULT_MODEL)])
    expect((smokeRequests[0] as { inferenceConfig: unknown }).inferenceConfig).toEqual({ maxTokens: 5 })

    const evidence = readEvidence(memory.store)
    expect(evidence).toEqual({
      version: 1,
      runId: RUN_ID,
      modelId: DEFAULT_MODEL,
      region: 'us-east-1',
      accountId: ACCOUNT,
      metadataPassed: true,
      availabilityPassed: true,
      smokeResult: 'passed',
      timestamp: '2026-03-01T12:00:00.000Z',
    })
    expect(Object.keys(JSON.parse(memory.content as string))).toEqual([...EVIDENCE_KEYS])
  })

  it('증거는 배포 직전 확인(checkEvidence)을 통과한다', async () => {
    const { deps, memory } = setup()
    await runModelVerification(input(), deps)
    const check = checkEvidence(readEvidence(memory.store), {
      runId: RUN_ID,
      modelId: DEFAULT_MODEL,
      accountId: ACCOUNT,
      smoke: decideSmoke(null, DEFAULT_MODEL, false),
      now: NOW + 60_000,
    })
    expect(check).toEqual({ ok: true, reasons: [] })
  })

  it('모델 ID는 템플릿 기본값에서 오고, ARCANA_MODEL_ID가 있으면 그 값을 쓴다', async () => {
    const fromEnv = setup()
    const result = await runModelVerification(input({ env: { ARCANA_MODEL_ID: OTHER_MODEL } }), fromEnv.deps)
    expect(result.modelId).toBe(OTHER_MODEL)
    expect(fromEnv.calls).toContain(`metadata:${OTHER_MODEL}`)
    expect(readEvidence(fromEnv.memory.store)?.modelId).toBe(OTHER_MODEL)
  })

  it('외부에서 받은 runId를 증거에 쓴다', async () => {
    const other = '9a9a9a9a-1111-4222-8333-444444444444'
    const { deps, memory } = setup()
    const result = await runModelVerification(input({ runId: other }), deps)
    expect(result.runId).toBe(other)
    expect(readEvidence(memory.store)?.runId).toBe(other)
  })

  it('runId를 주지 않으면 새로 발급한다', async () => {
    const { deps } = setup()
    expect((await runModelVerification(input(), deps)).runId).toBe(RUN_ID)
  })
})

describe('이전 증거 제거', () => {
  const stale = JSON.stringify({ stale: true })

  it('실행을 시작할 때 이전 증거를 지운다', async () => {
    const { deps, memory } = setup({}, stale)
    await runModelVerification(input(), deps)
    expect(memory.calls[0]).toBe('remove')
    expect(memory.content).not.toContain('stale')
  })

  it('실패한 실행은 이전 성공 증거를 남기지 않는다(모델 ID 오류, 스킵 거부, 검증 실패)', async () => {
    const goodEvidence = JSON.stringify({ any: 'previous' })
    const cases: [string, VerifyModelInput, Overrides][] = [
      ['model id', input({ env: { ARCANA_MODEL_ID: 'us.amazon.nova-lite-v1:0' } }), {}],
      ['skip rejected', input({ skipSmoke: true }), {}],
      ['availability', input(), { availability: async () => ({ ...goodAvailability, authorizationStatus: 'NOT_AUTHORIZED' }) }],
    ]
    for (const [label, runInput, overrides] of cases) {
      const { deps, memory } = setup(overrides, goodEvidence)
      const result = await runModelVerification(runInput, deps)
      expect(result.ok, label).toBe(false)
      expect(memory.content, label).toBeNull()
      expect(result.evidenceWritten, label).toBe(false)
    }
  })
})

// ---------------------------------------------------------------------------
// 메타데이터와 가용성 검증
// ---------------------------------------------------------------------------

describe('메타데이터 검증 (fail closed)', () => {
  const md = (patch: Record<string, unknown>) => ({ modelDetails: { ...goodMetadata.modelDetails, ...patch } })

  it.each([
    ['ON_DEMAND 없음', md({ inferenceTypesSupported: ['INFERENCE_PROFILE'] }), 'NOT_ON_DEMAND'],
    ['TEXT 출력 없음', md({ outputModalities: ['IMAGE'] }), 'NO_TEXT_OUTPUT'],
    ['LEGACY', md({ modelLifecycle: { status: 'LEGACY' } }), 'LIFECYCLE_NOT_ACTIVE'],
    ['알 수 없는 상태', md({ modelLifecycle: { status: 'RETIRING_SOON' } }), 'LIFECYCLE_NOT_ACTIVE'],
  ])('%s이면 실패하고 증거를 남기지 않는다', async (_label, response, code) => {
    const { deps, calls, memory } = setup({ metadata: async () => response })
    const result = await runModelVerification(input(), deps)
    expect(result.failures).toEqual([code])
    expect(result.exitCode).toBe(1)
    expect(memory.content).toBeNull()
    // 단계 1이 실패해도 단계 2는 호출해 이유를 모두 모은다. 스모크는 호출하지 않는다.
    expect(calls).toContain(`availability:${DEFAULT_MODEL}`)
    expect(calls).not.toContain('smoke')
    expect(result.smoke).toBe('not_run')
  })

  it.each([
    ['null', null],
    ['빈 객체', {}],
    ['modelDetails 없음', { modelDetails: null }],
    ['inferenceTypesSupported 누락', md({ inferenceTypesSupported: undefined })],
    ['outputModalities 누락', md({ outputModalities: undefined })],
    ['outputModalities 형식 오류', md({ outputModalities: 'TEXT' })],
    ['modelLifecycle 누락', md({ modelLifecycle: undefined })],
    ['modelLifecycle.status 누락', md({ modelLifecycle: {} })],
    ['배열에 숫자', md({ inferenceTypesSupported: ['ON_DEMAND', 1] })],
  ])('응답이 %s이면 CHECK_CALL_FAILED로 실패한다', async (_label, response) => {
    const { deps, memory } = setup({ metadata: async () => response })
    const result = await runModelVerification(input(), deps)
    expect(result.failures).toEqual(['CHECK_CALL_FAILED'])
    expect(result.ok).toBe(false)
    expect(memory.content).toBeNull()
  })
})

describe('가용성 검증 (fail closed)', () => {
  const av = (patch: Record<string, unknown>) => ({ ...goodAvailability, ...patch })

  it.each([
    ['regionAvailability', av({ regionAvailability: 'NOT_AVAILABLE' }), 'REGION_UNAVAILABLE'],
    ['authorizationStatus', av({ authorizationStatus: 'NOT_AUTHORIZED' }), 'NOT_AUTHORIZED'],
    ['entitlementAvailability', av({ entitlementAvailability: 'NOT_AVAILABLE' }), 'ENTITLEMENT_UNAVAILABLE'],
    ['agreement가 AVAILABLE이 아님', av({ agreementAvailability: { status: 'NOT_AVAILABLE' } }), 'AGREEMENT_UNAVAILABLE'],
    ['알 수 없는 새 상태', av({ regionAvailability: 'SOMETHING_NEW' }), 'REGION_UNAVAILABLE'],
    ['대소문자가 다른 값', av({ authorizationStatus: 'authorized' }), 'NOT_AUTHORIZED'],
  ])('%s 이상이면 실패한다', async (_label, response, code) => {
    const { deps, calls, memory } = setup({ availability: async () => response })
    const result = await runModelVerification(input(), deps)
    expect(result.failures).toEqual([code])
    expect(memory.content).toBeNull()
    expect(calls).not.toContain('smoke')
  })

  it('agreement에 errorMessage가 있으면 상태가 AVAILABLE이어도 실패하고 메시지를 출력하지 않는다', async () => {
    const response = av({ agreementAvailability: { status: 'AVAILABLE', errorMessage: SECRET } })
    const { deps, memory } = setup({ availability: async () => response })
    const result = await runModelVerification(input(), deps)
    expect(result.failures).toEqual(['AGREEMENT_UNAVAILABLE'])
    expect(JSON.stringify(result)).not.toContain(SECRET)
    expect(memory.content).toBeNull()
  })

  it.each([
    ['null', null],
    ['빈 객체', {}],
    ['regionAvailability 누락', av({ regionAvailability: undefined })],
    ['authorizationStatus 누락', av({ authorizationStatus: undefined })],
    ['entitlementAvailability 누락', av({ entitlementAvailability: undefined })],
    ['agreementAvailability 누락', av({ agreementAvailability: undefined })],
    ['agreementAvailability.status 누락', av({ agreementAvailability: {} })],
    ['agreementAvailability 문자열', av({ agreementAvailability: 'AVAILABLE' })],
    ['authorizationStatus 숫자', av({ authorizationStatus: 1 })],
  ])('응답이 %s이면 CHECK_CALL_FAILED로 실패한다', async (_label, response) => {
    const { deps, memory } = setup({ availability: async () => response })
    const result = await runModelVerification(input(), deps)
    expect(result.failures).toEqual(['CHECK_CALL_FAILED'])
    expect(memory.content).toBeNull()
  })

  it('메타데이터와 가용성이 동시에 실패하면 이유를 모두 모은다', async () => {
    const { deps } = setup({
      metadata: async () => ({ modelDetails: { ...goodMetadata.modelDetails, modelLifecycle: { status: 'LEGACY' } } }),
      availability: async () => av({ authorizationStatus: 'NOT_AUTHORIZED', entitlementAvailability: 'NOT_AVAILABLE' }),
    })
    const result = await runModelVerification(input(), deps)
    expect(result.failures.sort()).toEqual(['ENTITLEMENT_UNAVAILABLE', 'LIFECYCLE_NOT_ACTIVE', 'NOT_AUTHORIZED'])
    expect(result.messages).toHaveLength(3)
  })

  it('임의 응답에서도 통과는 정상 응답일 때만 나오고 예외를 던지지 않는다', async () => {
    await fc.assert(
      fc.asyncProperty(fc.anything(), fc.anything(), async (metadata, availability) => {
        const { deps, memory } = setup({ metadata: async () => metadata, availability: async () => availability })
        const result = await runModelVerification(input(), deps)
        if (result.ok) {
          expect(metadata).toMatchObject({ modelDetails: { modelLifecycle: { status: 'ACTIVE' } } })
          expect(availability).toMatchObject({ authorizationStatus: 'AUTHORIZED' })
          expect(memory.content).not.toBeNull()
        } else {
          expect(memory.content).toBeNull()
        }
      }),
      { numRuns: 200 },
    )
  })
})

describe('호출 실패', () => {
  it('AccessDeniedException은 검증 권한 부족으로 실패하고 오류 이름만 출력한다', async () => {
    const { deps, memory } = setup({
      metadata: async () => {
        throw sdkError('AccessDeniedException')
      },
      availability: async () => {
        throw sdkError('AccessDeniedException')
      },
    })
    const result = await runModelVerification(input(), deps)
    expect(result.ok).toBe(false)
    expect(result.failures).toEqual(['CHECK_CALL_FAILED'])
    expect(result.callErrors).toEqual([
      { step: 'metadata', errorName: 'AccessDeniedException' },
      { step: 'availability', errorName: 'AccessDeniedException' },
    ])
    expect(result.messages.some((m) => m.includes('검증 권한 부족'))).toBe(true)
    expect(JSON.stringify(result)).not.toContain(SECRET)
    expect(memory.content).toBeNull()
  })

  it.each(['ThrottlingException', 'ResourceNotFoundException', 'ValidationException', 'InternalServerException', 'TimeoutError'])(
    '%s는 통과로 처리하지 않는다',
    async (name) => {
      const { deps, memory } = setup({
        availability: async () => {
          throw sdkError(name)
        },
      })
      const result = await runModelVerification(input(), deps)
      expect(result.failures).toEqual(['CHECK_CALL_FAILED'])
      expect(result.callErrors).toEqual([{ step: 'availability', errorName: name }])
      expect(memory.content).toBeNull()
    },
  )

  it('오류가 이름 없는 값이나 이상한 객체여도 UnknownError로 안전하게 처리한다', async () => {
    for (const thrown of [SECRET, null, undefined, 5, { message: SECRET }, { name: SECRET + ' with spaces' }, { name: 5 }]) {
      const { deps } = setup({
        metadata: async () => {
          throw thrown
        },
      })
      const result = await runModelVerification(input(), deps)
      expect(result.callErrors[0]).toEqual({ step: 'metadata', errorName: 'UnknownError' })
      expect(JSON.stringify(result)).not.toContain(SECRET)
    }
    const hostile = new Proxy({}, { get() { throw new Error(SECRET) } })
    expect(safeErrorName(hostile)).toBe('UnknownError')
  })
})

// ---------------------------------------------------------------------------
// 계정 ID
// ---------------------------------------------------------------------------

describe('계정 ID', () => {
  it('STS 호출이 실패하면 ACCOUNT_UNKNOWN으로 실패하고 증거를 남기지 않는다', async () => {
    const { deps, memory } = setup({
      account: async () => {
        throw sdkError('ExpiredToken')
      },
    })
    const result = await runModelVerification(input(), deps)
    expect(result.failures).toEqual(['ACCOUNT_UNKNOWN'])
    expect(result.callErrors).toEqual([{ step: 'account', errorName: 'ExpiredToken' }])
    expect(result.evidenceWritten).toBe(false)
    expect(memory.content).toBeNull()
  })

  it.each(['', '123', '12345678901', '1234567890123', 'abcdefghijkl', ' 123456789012', `${SECRET}`])(
    '계정 ID %j는 형식이 맞지 않아 실패한다',
    async (bad) => {
      const { deps, memory } = setup({ account: async () => bad })
      const result = await runModelVerification(input(), deps)
      expect(result.failures).toEqual(['ACCOUNT_UNKNOWN'])
      expect(memory.content).toBeNull()
      expect(JSON.stringify(result)).not.toContain(SECRET)
    },
  )

  it('계정 ID를 알 수 없어도 나머지 검증 이유는 함께 보고한다', async () => {
    const { deps } = setup({
      account: async () => '',
      availability: async () => ({ ...goodAvailability, authorizationStatus: 'NOT_AUTHORIZED' }),
    })
    const result = await runModelVerification(input(), deps)
    expect(result.failures.sort()).toEqual(['ACCOUNT_UNKNOWN', 'NOT_AUTHORIZED'])
  })
})

// ---------------------------------------------------------------------------
// 스모크 규칙
// ---------------------------------------------------------------------------

describe('스모크 규칙', () => {
  it('스모크 호출이 실패하면 SMOKE_FAILED이고 증거를 남기지 않는다', async () => {
    const { deps, calls, memory } = setup(
      {
        smoke: async () => {
          throw sdkError('ThrottlingException')
        },
      },
      JSON.stringify({ previous: true }),
    )
    const result = await runModelVerification(input(), deps)
    expect(calls).toContain('smoke')
    expect(result).toMatchObject({ ok: false, smoke: 'failed', failures: ['SMOKE_FAILED'], evidenceWritten: false })
    expect(result.callErrors).toEqual([{ step: 'smoke', errorName: 'ThrottlingException' }])
    expect(memory.content).toBeNull()
    expect(JSON.stringify(result)).not.toContain(SECRET)
  })

  it('첫 배포(deployedModelId 없음)는 스모크가 필수이고 --skip-smoke를 거부하며 AWS를 호출하지 않는다', async () => {
    for (const deployed of [null, undefined, '']) {
      const { deps, calls, createPorts, memory } = setup({}, 'previous')
      const result = await runModelVerification(input({ skipSmoke: true, deployedModelId: deployed }), deps)
      expect(result.failures).toEqual(['SKIP_SMOKE_REJECTED_FIRST_DEPLOY'])
      expect(result.exitCode).toBe(1)
      expect(createPorts).not.toHaveBeenCalled()
      expect(calls).toEqual([])
      expect(memory.content).toBeNull()
    }
  })

  it('모델 ID가 바뀌면 스모크가 필수이고 --skip-smoke를 거부한다', async () => {
    const rejected = setup()
    const result = await runModelVerification(input({ skipSmoke: true, deployedModelId: OTHER_MODEL }), rejected.deps)
    expect(result.failures).toEqual(['SKIP_SMOKE_REJECTED_MODEL_CHANGED'])
    expect(rejected.createPorts).not.toHaveBeenCalled()

    const run = setup()
    const ran = await runModelVerification(input({ skipSmoke: false, deployedModelId: OTHER_MODEL }), run.deps)
    expect(ran.ok).toBe(true)
    expect(run.calls).toContain('smoke')
    expect(readEvidence(run.memory.store)?.smokeResult).toBe('passed')
  })

  it('같은 모델 재배포는 기본으로 스모크를 실행한다', async () => {
    const { deps, calls, memory } = setup()
    const result = await runModelVerification(input({ deployedModelId: DEFAULT_MODEL }), deps)
    expect(result).toMatchObject({ ok: true, smoke: 'passed' })
    expect(calls).toContain('smoke')
    expect(readEvidence(memory.store)?.smokeResult).toBe('passed')
  })

  it('같은 모델에서 --skip-smoke를 명시하면 스모크만 생략하고 메타데이터·가용성은 여전히 호출한다', async () => {
    const { deps, calls, memory } = setup()
    const result = await runModelVerification(input({ deployedModelId: DEFAULT_MODEL, skipSmoke: true }), deps)
    expect(result).toMatchObject({ ok: true, smoke: 'skipped', evidenceWritten: true })
    expect(calls).toEqual(['account', `metadata:${DEFAULT_MODEL}`, `availability:${DEFAULT_MODEL}`])
    expect(calls).not.toContain('smoke')
    expect(readEvidence(memory.store)?.smokeResult).toBe('skipped')
  })

  it('스모크를 생략해도 메타데이터나 가용성이 실패하면 통과하지 않는다', async () => {
    const { deps, calls, memory } = setup({
      availability: async () => ({ ...goodAvailability, authorizationStatus: 'NOT_AUTHORIZED' }),
    })
    const result = await runModelVerification(input({ deployedModelId: DEFAULT_MODEL, skipSmoke: true }), deps)
    expect(result.failures).toEqual(['NOT_AUTHORIZED'])
    expect(calls).toContain(`availability:${DEFAULT_MODEL}`)
    expect(memory.content).toBeNull()
  })

  it('다른 입력(환경 변수 등)으로는 스모크 생략을 우회할 수 없다', async () => {
    const env = { ARCANA_SKIP_SMOKE: '1', SKIP_SMOKE: 'true', ARCANA_MODEL_ID: DEFAULT_MODEL, npm_config_skip_smoke: 'true' }
    const { deps, calls } = setup()
    const result = await runModelVerification(input({ env, deployedModelId: DEFAULT_MODEL, skipSmoke: false }), deps)
    expect(result.smoke).toBe('passed')
    expect(calls).toContain('smoke')
  })

  it('생략 증거는 생략이 허용된 실행의 배포 직전 확인만 통과한다', async () => {
    const { deps, memory } = setup()
    await runModelVerification(input({ deployedModelId: DEFAULT_MODEL, skipSmoke: true }), deps)
    const evidence = readEvidence(memory.store)
    const expected = (smoke: ReturnType<typeof decideSmoke>) => ({
      runId: RUN_ID,
      modelId: DEFAULT_MODEL,
      accountId: ACCOUNT,
      smoke,
      now: NOW,
    })
    expect(checkEvidence(evidence, expected(decideSmoke(DEFAULT_MODEL, DEFAULT_MODEL, true))).ok).toBe(true)
    expect(checkEvidence(evidence, expected(decideSmoke(null, DEFAULT_MODEL, false))).ok).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// 모델 ID 오류와 SDK 클라이언트 생성
// ---------------------------------------------------------------------------

describe('모델 ID 오류', () => {
  it.each([
    '',
    'us.amazon.nova-lite-v1:0',
    'global.anthropic.claude-sonnet-4-v1:0',
    'arn:aws:bedrock:us-east-1::foundation-model/amazon.nova-lite-v1:0',
    'a/b.c',
    SECRET,
  ])('ARCANA_MODEL_ID %j가 유효하지 않으면 클라이언트를 만들거나 호출하지 않는다', async (bad) => {
    const { deps, calls, createPorts, memory } = setup()
    const result = await runModelVerification(input({ env: { ARCANA_MODEL_ID: bad } }), deps)
    expect(result).toMatchObject({ ok: false, exitCode: 1, failures: ['MODEL_ID_INVALID'], modelId: null })
    expect(createPorts).not.toHaveBeenCalled()
    expect(calls).toEqual([])
    expect(memory.content).toBeNull()
    expect(JSON.stringify(result)).not.toContain(SECRET)
  })

  it('템플릿에서 기본값을 읽지 못하면 실패하고 두 번째 기본값을 만들지 않는다', async () => {
    const { deps, createPorts } = setup()
    const result = await runModelVerification(input({ templateText: 'Parameters: {}' }), deps)
    expect(result.failures).toEqual(['MODEL_ID_UNRESOLVED'])
    expect(createPorts).not.toHaveBeenCalled()
  })

  it('클라이언트 생성 자체가 실패하면 PORTS_UNAVAILABLE로 실패하고 증거를 남기지 않는다', async () => {
    const { deps, memory } = setup()
    const failing: VerifyModelDeps = {
      ...deps,
      createPorts: () => {
        throw sdkError('CredentialsProviderError')
      },
    }
    const result = await runModelVerification(input(), failing)
    expect(result.failures).toEqual(['PORTS_UNAVAILABLE'])
    expect(result.callErrors).toEqual([{ step: 'ports', errorName: 'CredentialsProviderError' }])
    expect(JSON.stringify(result)).not.toContain(SECRET)
    expect(memory.content).toBeNull()
  })

  it('모델 ID를 스크립트에 하드코딩하지 않는다', () => {
    // `import.meta.url`의 `meta.url`은 모델 ID가 아니다.
    const literal = /(?<!import\.)\b(amazon|anthropic|meta|mistral|cohere|ai21|deepseek)\.[a-z0-9][a-z0-9.-]*(:[0-9]+)?/
    for (const file of ['scripts/verifyModel.ts', 'scripts/lib/commandRunner.ts']) {
      const code = readFileSync(join(BACKEND_DIR, file), 'utf8')
        .split(/\r?\n/)
        .filter((line) => !/^\s*(\*|\/\/|\/\*)/.test(line))
        .join('\n')
      expect(code, file).not.toMatch(literal)
    }
  })
})

// ---------------------------------------------------------------------------
// 인자
// ---------------------------------------------------------------------------

describe('parseVerifyArgs', () => {
  it('인자가 없으면 스모크를 생략하지 않는다', () => {
    expect(parseVerifyArgs([])).toEqual({ ok: true, skipSmoke: false })
  })

  it('--skip-smoke를 명시하면 생략을 요청한다(허용 여부는 decideSmoke가 정한다)', () => {
    expect(parseVerifyArgs(['--skip-smoke'])).toEqual({ ok: true, skipSmoke: true })
  })

  it.each([
    ['--skip'],
    ['--skip-smoke=true'],
    ['--SKIP-SMOKE'],
    ['skip-smoke'],
    ['-s'],
    ['--model-id', 'x'],
    ['--deployed-model-id=amazon.nova-lite-v1:0'],
    ['--skip-smoke', '--extra'],
    ['--force'],
    [''],
  ])('예상하지 못한 인자 %j는 거부한다', (...args) => {
    const result = parseVerifyArgs(args)
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.message).not.toContain(SECRET)
  })

  it('임의 인자는 --skip-smoke 하나일 때만 받아들인다', () => {
    fc.assert(
      fc.property(fc.array(fc.string({ maxLength: 12 }), { maxLength: 4 }), (args) => {
        const result = parseVerifyArgs(args)
        const accepted = args.every((a) => a === '--skip-smoke')
        expect(result.ok).toBe(accepted)
        if (result.ok) expect(result.skipSmoke).toBe(args.length > 0)
      }),
      { numRuns: 200 },
    )
  })
})

// ---------------------------------------------------------------------------
// 증거 저장소(실제 임시 폴더)와 증거 내용
// ---------------------------------------------------------------------------

describe('실제 임시 폴더에 쓰는 증거', () => {
  const dirs: string[] = []
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  it('성공하면 .aws-sam 아래 증거 파일이 스키마에 맞게 생기고, 실패하면 파일이 없다', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'arcana-verify-model-'))
    dirs.push(dir)
    const path = join(dir, '.aws-sam', 'model-verification.json')
    const store = createFileEvidenceStore(path)

    const ok = setup()
    await runModelVerification(input(), { ...ok.deps, store })
    expect(existsSync(path)).toBe(true)
    const text = readFileSync(path, 'utf8')
    expect(parseEvidence(JSON.parse(text))).not.toBeNull()
    expect(text).not.toMatch(/AKIA|secret|token|password|credential|arn:|achievements|regrets|goals/i)

    const bad = setup({ availability: async () => ({ ...goodAvailability, regionAvailability: 'NOT_AVAILABLE' }) })
    const failed = await runModelVerification(input(), { ...bad.deps, store })
    expect(failed.ok).toBe(false)
    expect(existsSync(path)).toBe(false)
  })

  it('증거 파일 경로는 .aws-sam 안이고 Git에서 무시된다', () => {
    const gitignore = readFileSync(join(BACKEND_DIR, '..', '.gitignore'), 'utf8')
    expect(gitignore).toMatch(/^backend\/\.aws-sam\/?$/m)
  })
})
