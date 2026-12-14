import { readFileSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  buildParameterOverrides,
  buildSamEnv,
  createRealDeps,
  createSamRunner,
  deploy,
  findOnPath,
  isSafeOverrideValue,
  lookupDeployedModel,
  readStackName,
  resolveSamLauncher,
  samBuildArgs,
  samDeployArgs,
  samValidateArgs,
} from '../../scripts/deploy'
import type { DeployDeps, DeployOptions } from '../../scripts/deploy'
import { EVIDENCE_MAX_AGE_MS } from '../../scripts/lib/deployPlan'
import type { EvidenceStore } from '../../scripts/lib/deployPlan'
import type { CommandRunner } from '../../scripts/predeploy'

const BACKEND_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const templateText = readFileSync(join(BACKEND_DIR, 'template.yaml'), 'utf8')
const samconfigText = readFileSync(join(BACKEND_DIR, 'samconfig.toml'), 'utf8')

const SECRET = 'SECRET-VALUE-6620'
const ACCOUNT = '123456789012'
const OTHER_ACCOUNT = '999999999999'
const RUN_ID = '3f2b8c1e-5d4a-4b7e-9c1d-0a1b2c3d4e5f'
const NOW = Date.parse('2026-03-01T12:00:00.000Z')
const STACK = 'arcana-dev-backend'
const DEFAULT_MODEL = (/Default: '(amazon\.[^']+)'/.exec(templateText) as RegExpExecArray)[1]
const OTHER_MODEL = 'anthropic.claude-3-haiku-20240307-v1:0'
const ORIGINS = 'http://localhost:5173,https://feature-taro.d1abc23.amplifyapp.com'

const goodMetadata = {
  modelDetails: { inferenceTypesSupported: ['ON_DEMAND'], outputModalities: ['TEXT'], modelLifecycle: { status: 'ACTIVE' } },
}
const goodAvailability = {
  regionAvailability: 'AVAILABLE',
  authorizationStatus: 'AUTHORIZED',
  entitlementAvailability: 'AVAILABLE',
  agreementAvailability: { status: 'AVAILABLE' },
}

type StackScenario = 'absent' | { modelId: string } | 'denied' | 'network' | 'garbage' | 'emptyStacks' | 'noModelParam'

type Scenario = {
  env?: Record<string, string | undefined>
  branch?: string | null
  stack?: StackScenario
  logging?: unknown
  lambdaLimit?: { ConcurrentExecutions: number; UnreservedConcurrentExecutions: number }
  lambdaFails?: boolean
  validateOk?: boolean
  buildOk?: boolean
  verifyBuildOk?: boolean
  deployOk?: boolean
  availability?: unknown
  smokeFails?: boolean
  verifyAccount?: string
  recheckAccount?: string
  recheckFails?: boolean
  tamper?: (evidence: Record<string, unknown>) => void
  advanceMs?: number
  deleteEvidenceAtRecheck?: boolean
  storeRemoveThrows?: boolean
  template?: string | null
  samconfig?: string | null
  missingTool?: string
  options?: Partial<DeployOptions>
}

function harness(scenario: Scenario = {}) {
  const calls: string[] = []
  const logLines: string[] = []
  const samCalls: { args: string[]; env: Record<string, string>; cwd: string }[] = []
  const awsArgs: string[][] = []
  const seenModelIds: string[] = []
  const clock = { t: NOW }
  let content: string | null = null
  let evidenceDuringDeploy: boolean | null = null
  let evidenceTextAtDeploy: string | null = null

  const store: EvidenceStore = {
    read: () => content,
    write: (text) => {
      calls.push('evidence:write')
      content = text
    },
    remove: () => {
      calls.push('evidence:remove')
      if (scenario.storeRemoveThrows) throw new Error(SECRET)
      content = null
    },
  }

  const awsRunner: CommandRunner = async (_file, args) => {
    awsArgs.push(args)
    if (args[0] === 'bedrock') {
      calls.push('aws:bedrock')
      return { stdout: JSON.stringify(scenario.logging ?? {}) }
    }
    if (args[0] === 'lambda') {
      calls.push('aws:lambda')
      if (scenario.lambdaFails) throw new Error(SECRET)
      return {
        stdout: JSON.stringify({
          AccountLimit: scenario.lambdaLimit ?? { ConcurrentExecutions: 1000, UnreservedConcurrentExecutions: 1000 },
        }),
      }
    }
    if (args[0] === 'cloudformation') {
      calls.push('aws:cloudformation')
      const stack = scenario.stack ?? { modelId: DEFAULT_MODEL }
      if (stack === 'absent') throw Object.assign(new Error('COMMAND_FAILED'), { reason: 'DOES_NOT_EXIST' })
      if (stack === 'denied' || stack === 'network') throw Object.assign(new Error(`COMMAND_FAILED ${SECRET}`), { stderr: SECRET })
      if (stack === 'garbage') return { stdout: `not json ${SECRET}` }
      if (stack === 'emptyStacks') return { stdout: JSON.stringify({ Stacks: [] }) }
      if (stack === 'noModelParam') {
        return { stdout: JSON.stringify({ Stacks: [{ Parameters: [{ ParameterKey: 'EnvName', ParameterValue: 'dev' }] }] }) }
      }
      return {
        stdout: JSON.stringify({ Stacks: [{ Parameters: [{ ParameterKey: 'ModelId', ParameterValue: stack.modelId }] }] }),
      }
    }
    if (args[0] === 'sts') {
      calls.push('aws:sts')
      // 배포 직전 재조회 시점. 시계 이동, 증거 변조, 삭제를 여기서 시뮬레이션한다.
      clock.t += scenario.advanceMs ?? 0
      if (scenario.deleteEvidenceAtRecheck) content = null
      if (scenario.tamper && content !== null) {
        const parsed = JSON.parse(content) as Record<string, unknown>
        scenario.tamper(parsed)
        content = JSON.stringify(parsed)
      }
      if (scenario.recheckFails) throw new Error(SECRET)
      return { stdout: JSON.stringify({ Account: scenario.recheckAccount ?? ACCOUNT }) }
    }
    throw new Error('unexpected aws call')
  }

  const runSam: DeployDeps['runSam'] = async (args, options) => {
    calls.push(`sam:${args[0]}`)
    samCalls.push({ args, env: options.env, cwd: options.cwd })
    if (args[0] === 'deploy') {
      evidenceDuringDeploy = content !== null
      evidenceTextAtDeploy = content
      return { ok: scenario.deployOk ?? true }
    }
    if (args[0] === 'validate') return { ok: scenario.validateOk ?? true }
    return { ok: scenario.buildOk ?? true }
  }

  const env: Record<string, string | undefined> = {
    ARCANA_ALERT_EMAIL: 'team@example.com',
    ARCANA_ALLOWED_ORIGINS: ORIGINS,
    AWS_REGION: 'us-east-1',
    Path: 'C:\\existing\\bin;C:\\Windows',
    AWS_SECRET_ACCESS_KEY: SECRET,
    ...scenario.env,
  }

  const deps: DeployDeps = {
    backendDir: BACKEND_DIR,
    env,
    readText: (relativePath) => {
      if (relativePath === 'template.yaml') return scenario.template === undefined ? templateText : scenario.template
      if (relativePath === 'samconfig.toml') return scenario.samconfig === undefined ? samconfigText : scenario.samconfig
      return null
    },
    getBranch: () => {
      calls.push('getBranch')
      return scenario.branch === undefined ? 'feature/taro' : scenario.branch
    },
    fileExists: () => true,
    commandExists: (name) => name !== scenario.missingTool,
    awsRunner,
    runSam,
    verifyBuild: async () => {
      calls.push('verifyBuild')
      return { ok: scenario.verifyBuildOk ?? true }
    },
    createPorts: () => {
      calls.push('ports:created')
      return {
        getFoundationModel: async (modelId) => {
          calls.push('ports:metadata')
          seenModelIds.push(modelId)
          return goodMetadata
        },
        getFoundationModelAvailability: async () => {
          calls.push('ports:availability')
          return scenario.availability ?? goodAvailability
        },
        converseSmoke: async () => {
          calls.push('ports:smoke')
          if (scenario.smokeFails) throw new Error(SECRET)
        },
        getCallerAccountId: async () => {
          calls.push('ports:account')
          return scenario.verifyAccount ?? ACCOUNT
        },
      }
    },
    store,
    now: () => clock.t,
    newRunId: () => RUN_ID,
    log: (line) => logLines.push(line),
  }

  const run = (options: Partial<DeployOptions> = {}) =>
    deploy({ skipSmoke: false, ...scenario.options, ...options }, deps)

  return {
    deps,
    run,
    calls,
    logLines,
    samCalls,
    awsArgs,
    seenModelIds,
    store,
    get content() {
      return content
    },
    set content(value: string | null) {
      content = value
    },
    get evidenceDuringDeploy() {
      return evidenceDuringDeploy
    },
    get evidenceTextAtDeploy() {
      return evidenceTextAtDeploy
    },
  }
}

const FULL_SEQUENCE = [
  'evidence:remove', // 0 start-run
  'getBranch', // 1 local-checks
  'sam:validate', // 2
  'sam:build', // 3
  'verifyBuild', // 4 ReportFunction
  'verifyBuild', // 4 MeFunction (템플릿에 있는 회원 함수도 검증한다)
  'aws:bedrock', // 5 account-checks
  'aws:cloudformation', // 5 stack-lookup
  'evidence:remove', // 6 Model_Verification 시작
  'ports:created',
  'ports:account',
  'ports:metadata',
  'ports:availability',
  'ports:smoke',
  'evidence:write',
  'aws:sts', // 7 배포 직전 계정 재조회
  'sam:deploy', // 8
  'evidence:remove', // 9 end-run
]

const awsCalls = (calls: string[]) => calls.filter((c) => c.startsWith('aws:') || c.startsWith('ports:'))
const noDeploy = (calls: string[]) => expect(calls).not.toContain('sam:deploy')

// ---------------------------------------------------------------------------
// 정상 흐름과 순서
// ---------------------------------------------------------------------------

describe('deploy: 정상 흐름', () => {
  it('고정된 순서로 실행하고 sam deploy 뒤에 증거를 정리한다', async () => {
    const h = harness({ stack: { modelId: DEFAULT_MODEL } })
    const result = await h.run()

    expect(result).toMatchObject({ ok: true, exitCode: 0, failedStep: null, deployAttempted: true })
    expect(h.calls).toEqual(FULL_SEQUENCE)
    expect(result.steps).toEqual([
      'start-run',
      'local-checks',
      'resolve-model',
      'sam-validate',
      'sam-build',
      'verify-build',
      'account-checks',
      'stack-lookup',
      'model-verification',
      'recheck-account',
      'check-evidence',
      'sam-deploy',
      'end-run',
    ])
    // 계정 재조회와 증거 확인은 sam deploy 바로 앞이다.
    expect(result.steps.slice(-4)).toEqual(['recheck-account', 'check-evidence', 'sam-deploy', 'end-run'])
    expect(h.content).toBeNull()
  })

  it('sam deploy가 실행되는 동안에는 증거가 남아 있고, 끝난 뒤에만 지운다', async () => {
    const h = harness()
    await h.run()
    expect(h.evidenceDuringDeploy).toBe(true)
    expect(h.calls.lastIndexOf('evidence:remove')).toBeGreaterThan(h.calls.indexOf('sam:deploy'))
    expect(h.calls[h.calls.length - 1]).toBe('evidence:remove')
  })

  it('모든 AWS CLI 호출은 us-east-1을 쓴다', async () => {
    const h = harness({ options: { reportReservedConcurrency: '5' } })
    await h.run()
    expect(h.awsArgs.length).toBeGreaterThanOrEqual(4)
    for (const args of h.awsArgs) {
      expect(args[args.indexOf('--region') + 1], args.join(' ')).toBe('us-east-1')
    }
  })

  it('모델 ID는 한 번 정해져 검증, 증거, 배포 파라미터에 같은 값으로 쓰인다', async () => {
    for (const env of [{}, { ARCANA_MODEL_ID: OTHER_MODEL }]) {
      const expected = env.ARCANA_MODEL_ID ?? DEFAULT_MODEL
      const h = harness({ env, stack: { modelId: expected } })
      await h.run()
      expect(h.seenModelIds).toEqual([expected])
      const deployArgs = h.samCalls.find((c) => c.args[0] === 'deploy')?.args ?? []
      expect(deployArgs.slice(deployArgs.indexOf('--parameter-overrides') + 1)).toContain(
        `ParameterKey=ModelId,ParameterValue=${expected}`,
      )
      expect(h.calls).toContain('evidence:write')
    }
  })

  it('실행 중 로그와 결과에는 고정 문구만 있고 비밀 값이 없다', async () => {
    const h = harness({ stack: 'denied' })
    const result = await h.run()
    expect(result.ok).toBe(false)
    const everything = JSON.stringify({ result, logs: h.logLines })
    expect(everything).not.toContain(SECRET)
    expect(everything).not.toContain('team@example.com')
  })
})

// ---------------------------------------------------------------------------
// 로컬 검사와 중단
// ---------------------------------------------------------------------------

describe('deploy: 로컬 검사 실패는 AWS와 SAM을 부르지 않는다', () => {
  const cases: [string, Scenario, string][] = [
    ['잘못된 브랜치', { branch: 'main' }, 'BRANCH_NOT_ALLOWED'],
    ['브랜치를 알 수 없음', { branch: null }, 'BRANCH_UNKNOWN'],
    ['다른 리전 변수', { env: { AWS_REGION: 'ap-northeast-2' } }, 'REGION_NOT_ALLOWED'],
    ['와일드카드 출처', { env: { ARCANA_ALLOWED_ORIGINS: '*' } }, 'ORIGIN_WILDCARD'],
    ['경보 이메일 없음', { env: { ARCANA_ALERT_EMAIL: undefined } }, 'ALERT_EMAIL_MISSING'],
    ['유효하지 않은 모델 ID', { env: { ARCANA_MODEL_ID: 'us.amazon.nova-lite-v1:0' } }, 'MODEL_ID_INVALID'],
    ['필수 도구 없음', { missingTool: 'sam' }, 'TOOL_MISSING'],
  ]

  it.each(cases)('%s', async (_label, scenario, code) => {
    const h = harness(scenario)
    const result = await h.run()
    expect(result.ok).toBe(false)
    expect(result.failedStep).toBe('local-checks')
    expect(result.failureCodes).toContain(code)
    expect(result.deployAttempted).toBe(false)
    // AWS, SAM, 검증, 포트 호출이 없다. 증거 삭제(시작과 마지막 정리)만 있다.
    expect(h.calls.filter((c) => !c.startsWith('evidence:') && c !== 'getBranch')).toEqual([])
    expect(result.steps).toEqual(['start-run', 'local-checks', 'end-run'])
  })

  it('템플릿 기본 모델 ID가 형식에 맞지 않으면 resolve-model에서 중단한다', async () => {
    const bad = templateText.replace(DEFAULT_MODEL, 'us.amazon.nova-lite-v1:0')
    const h = harness({ template: bad })
    const result = await h.run()
    expect(result.failedStep).toBe('resolve-model')
    expect(result.failureCodes).toContain('MODEL_ID_INVALID')
    expect(h.calls.filter((c) => c.startsWith('sam:') || c.startsWith('aws:') || c.startsWith('ports:'))).toEqual([])
  })

  it('template.yaml이나 samconfig.toml의 스택 이름을 읽지 못하면 중단한다', async () => {
    for (const scenario of [{ template: null }, { samconfig: null }, { samconfig: 'version = 0.1' }]) {
      const h = harness(scenario)
      const result = await h.run()
      expect(result.ok).toBe(false)
      expect(result.failedStep).toBe('local-checks')
      expect(h.calls.filter((c) => c.startsWith('sam:') || c.startsWith('aws:'))).toEqual([])
    }
  })

  it('파라미터 값에 따옴표 같은 문자가 있으면 SAM을 부르지 않는다', async () => {
    const h = harness({ env: { ARCANA_ALERT_EMAIL: 'a"b@example.com' } })
    const result = await h.run()
    expect(result.failureCodes).toContain('PARAMETER_VALUE_UNSAFE')
    expect(h.calls.filter((c) => c.startsWith('sam:') || c.startsWith('aws:'))).toEqual([])
  })

  it('이전 증거를 지우지 못하면 아무것도 시작하지 않는다', async () => {
    const h = harness({ storeRemoveThrows: true })
    const result = await h.run()
    expect(result.failureCodes).toEqual(['EVIDENCE_RESET_FAILED'])
    expect(h.calls).toEqual(['evidence:remove'])
    expect(result.steps).toEqual(['start-run'])
    expect(JSON.stringify(result)).not.toContain(SECRET)
  })
})

describe('deploy: 빌드 검증 실패는 AWS 호출과 배포를 막는다', () => {
  it('sam validate 실패: build, verifyBuild, AWS가 모두 0건', async () => {
    const h = harness({ validateOk: false })
    const result = await h.run()
    expect(result.failedStep).toBe('sam-validate')
    expect(h.calls).toEqual(['evidence:remove', 'getBranch', 'sam:validate', 'evidence:remove'])
  })

  it('sam build 실패: verifyBuild와 AWS가 0건', async () => {
    const h = harness({ buildOk: false })
    const result = await h.run()
    expect(result.failedStep).toBe('sam-build')
    expect(h.calls).toEqual(['evidence:remove', 'getBranch', 'sam:validate', 'sam:build', 'evidence:remove'])
  })

  it('verifyBuild 실패: AWS 호출과 Model_Verification과 배포가 0건', async () => {
    const h = harness({ verifyBuildOk: false })
    const result = await h.run()
    expect(result.failedStep).toBe('verify-build')
    expect(awsCalls(h.calls)).toEqual([])
    noDeploy(h.calls)
    expect(h.calls).toEqual(['evidence:remove', 'getBranch', 'sam:validate', 'sam:build', 'verifyBuild', 'verifyBuild', 'evidence:remove'])
  })
})

// ---------------------------------------------------------------------------
// 계정 검사, 스택 조회, 스모크 규칙
// ---------------------------------------------------------------------------

describe('deploy: 계정 사전 검사', () => {
  it('모델 호출 로깅이 켜져 있으면 검증과 배포 없이 중단한다', async () => {
    const h = harness({ logging: { loggingConfig: { cloudWatchConfig: { logGroupName: 'x' } } } })
    const result = await h.run()
    expect(result.failedStep).toBe('account-checks')
    expect(result.failureCodes).toContain('ACCOUNT_CHECKS_FAILED')
    expect(h.calls).not.toContain('aws:cloudformation')
    expect(h.calls).not.toContain('ports:created')
    noDeploy(h.calls)
  })

  it('로깅 설정 응답을 알 수 없어도 중단한다', async () => {
    const h = harness({ logging: 'weird' })
    expect((await h.run()).failedStep).toBe('account-checks')
    noDeploy(h.calls)
  })
})

describe('deploy: 배포된 스택 조회', () => {
  it('스택이 없다는 것이 명확하면 첫 배포로 보고 스모크를 실행한다', async () => {
    const h = harness({ stack: 'absent' })
    const result = await h.run()
    expect(result.ok).toBe(true)
    expect(h.calls).toContain('ports:smoke')
    // 배포 시점의 증거: 이번 runId, 같은 모델, 스모크 통과
    expect(JSON.parse(h.evidenceTextAtDeploy as string)).toMatchObject({
      runId: RUN_ID,
      modelId: DEFAULT_MODEL,
      region: 'us-east-1',
      accountId: ACCOUNT,
      smokeResult: 'passed',
    })
  })

  it('첫 배포에서는 --skip-smoke를 거부하고 AWS 포트와 배포를 부르지 않는다', async () => {
    const h = harness({ stack: 'absent' })
    const result = await h.run({ skipSmoke: true })
    expect(result.failedStep).toBe('model-verification')
    expect(h.calls).not.toContain('ports:created')
    noDeploy(h.calls)
    expect(result.messages.join('\n')).toContain('--skip-smoke')
  })

  it.each(['denied', 'network', 'garbage', 'emptyStacks', 'noModelParam'] as const)(
    '스택 조회가 %s이면 스택 미존재로 보지 않고 중단한다',
    async (stack) => {
      const h = harness({ stack })
      const result = await h.run()
      expect(result.failedStep).toBe('stack-lookup')
      expect(result.failureCodes).toEqual(['STACK_LOOKUP_FAILED'])
      expect(h.calls).not.toContain('ports:created')
      noDeploy(h.calls)
      expect(JSON.stringify({ result, logs: h.logLines })).not.toContain(SECRET)
    },
  )

  it('조회 실패 때는 --skip-smoke 여부와 관계없이 첫 배포 규칙으로 진행하지 않는다', async () => {
    for (const skipSmoke of [false, true]) {
      const h = harness({ stack: 'denied' })
      await h.run({ skipSmoke })
      expect(h.calls).not.toContain('ports:smoke')
      expect(h.calls).not.toContain('evidence:write')
    }
  })

  it('같은 모델 재배포: 기본으로 스모크를 실행한다', async () => {
    const h = harness({ stack: { modelId: DEFAULT_MODEL } })
    expect((await h.run()).ok).toBe(true)
    expect(h.calls).toContain('ports:smoke')
  })

  it('같은 모델 재배포에서 --skip-smoke를 명시하면 스모크만 생략하고 메타데이터·가용성은 호출한다', async () => {
    const h = harness({ stack: { modelId: DEFAULT_MODEL } })
    const result = await h.run({ skipSmoke: true })
    expect(result.ok).toBe(true)
    expect(h.calls).not.toContain('ports:smoke')
    expect(h.calls).toContain('ports:metadata')
    expect(h.calls).toContain('ports:availability')
    expect(h.calls).toContain('sam:deploy')
    expect(JSON.parse(h.evidenceTextAtDeploy as string).smokeResult).toBe('skipped')
  })

  it('모델이 바뀌면 --skip-smoke를 거부한다', async () => {
    const h = harness({ stack: { modelId: OTHER_MODEL } })
    const result = await h.run({ skipSmoke: true })
    expect(result.failedStep).toBe('model-verification')
    expect(h.calls).not.toContain('ports:created')
    noDeploy(h.calls)
  })

  it('모델이 바뀌면 스모크를 실행하고 새 모델 ID로 배포한다', async () => {
    const h = harness({ stack: { modelId: OTHER_MODEL } })
    const result = await h.run()
    expect(result.ok).toBe(true)
    expect(h.calls).toContain('ports:smoke')
    const deployArgs = h.samCalls.find((c) => c.args[0] === 'deploy')?.args ?? []
    expect(deployArgs.slice(deployArgs.indexOf('--parameter-overrides') + 1)).toContain(
      `ParameterKey=ModelId,ParameterValue=${DEFAULT_MODEL}`,
    )
  })
})

describe('deploy: Model_Verification 실패', () => {
  it.each([
    ['가용성 비승인', { availability: { ...goodAvailability, authorizationStatus: 'NOT_AUTHORIZED' } }],
    ['스모크 실패', { smokeFails: true }],
    ['계정 ID 확인 실패', { verifyAccount: '' }],
  ] as [string, Scenario][])('%s이면 배포하지 않고 재조회도 하지 않는다', async (_label, scenario) => {
    const h = harness(scenario)
    const result = await h.run()
    expect(result.failedStep).toBe('model-verification')
    expect(result.deployAttempted).toBe(false)
    expect(h.calls).not.toContain('aws:sts')
    noDeploy(h.calls)
    expect(h.calls).not.toContain('evidence:write')
    expect(h.content).toBeNull()
    expect(JSON.stringify({ result, logs: h.logLines })).not.toContain(SECRET)
  })
})

// ---------------------------------------------------------------------------
// 배포 직전 계정 재조회와 증거 확인
// ---------------------------------------------------------------------------

describe('deploy: 배포 직전 확인', () => {
  const rejected = async (scenario: Scenario, reason: string) => {
    const h = harness(scenario)
    const result = await h.run()
    expect(result.ok).toBe(false)
    expect(result.failedStep).toBe('check-evidence')
    expect(result.failureCodes).toEqual(['EVIDENCE_REJECTED'])
    expect(result.messages.join('\n')).toContain(reason)
    expect(h.calls.filter((c) => c === 'sam:deploy')).toHaveLength(0)
    expect(result.deployAttempted).toBe(false)
    expect(h.calls[h.calls.length - 1]).toBe('evidence:remove')
    return { h, result }
  }

  it('배포 직전 계정 ID가 검증 당시와 다르면 배포하지 않는다', async () => {
    await rejected({ recheckAccount: OTHER_ACCOUNT }, '계정 ID')
  })

  it.each([
    ['runId', (e: Record<string, unknown>) => (e.runId = '11111111-2222-4333-8444-555555555555'), 'runId'],
    ['modelId', (e: Record<string, unknown>) => (e.modelId = OTHER_MODEL), '모델 ID'],
    ['region', (e: Record<string, unknown>) => (e.region = 'us-west-2'), '리전'],
    ['accountId', (e: Record<string, unknown>) => (e.accountId = OTHER_ACCOUNT), '계정 ID'],
    ['스모크 결과', (e: Record<string, unknown>) => (e.smokeResult = 'skipped'), '스모크'],
    ['통과 여부', (e: Record<string, unknown>) => (e.availabilityPassed = false), '통과하지 못한'],
  ])('증거의 %s가 어긋나면 배포하지 않는다', async (_label, tamper, reason) => {
    await rejected({ tamper }, reason)
  })

  it('만료된 증거(30분 초과)로는 배포하지 않는다', async () => {
    await rejected({ advanceMs: EVIDENCE_MAX_AGE_MS + 1 }, '만료')
  })

  it('정확히 30분이면 허용한다', async () => {
    const h = harness({ advanceMs: EVIDENCE_MAX_AGE_MS })
    expect((await h.run()).ok).toBe(true)
    expect(h.calls).toContain('sam:deploy')
  })

  it('증거가 없거나 형식이 깨졌으면 배포하지 않는다', async () => {
    await rejected({ deleteEvidenceAtRecheck: true }, '없습니다')
    await rejected({ tamper: (e) => { delete e.runId } }, '형식')
  })

  it('이전 실행이 남긴 증거(다른 runId)는 시작할 때 지워져 재사용되지 않는다', async () => {
    const h = harness()
    h.content = JSON.stringify({ leftover: true })
    const result = await h.run()
    expect(result.ok).toBe(true)
    expect(h.calls[0]).toBe('evidence:remove')
  })

  it('계정 ID 재조회가 실패하면 증거를 확인하지 않고 배포하지 않는다', async () => {
    const h = harness({ recheckFails: true })
    const result = await h.run()
    expect(result.failedStep).toBe('recheck-account')
    expect(result.steps).not.toContain('check-evidence')
    noDeploy(h.calls)
    expect(JSON.stringify(result)).not.toContain(SECRET)
  })
})

// ---------------------------------------------------------------------------
// 예약 동시성
// ---------------------------------------------------------------------------

describe('deploy: ReportReservedConcurrency', () => {
  // `--parameter-overrides` 뒤의 각 파라미터(별도 argv 원소)
  const overridesOf = (h: ReturnType<typeof harness>): string[] => {
    const args = h.samCalls.find((c) => c.args[0] === 'deploy')?.args ?? []
    return args.slice(args.indexOf('--parameter-overrides') + 1)
  }
  const hasReserved = (overrides: string[]) => overrides.some((o) => o.includes('ReportReservedConcurrency'))

  it('값이 있고 적용할 수 있으면 파라미터 오버라이드로 전달한다', async () => {
    const h = harness({ options: { reportReservedConcurrency: '5' } })
    expect((await h.run()).ok).toBe(true)
    expect(overridesOf(h)).toContain('ParameterKey=ReportReservedConcurrency,ParameterValue=5')
    expect(h.calls).toContain('aws:lambda')
  })

  it('값이 없으면 오버라이드를 만들지 않고 한도도 조회하지 않는다', async () => {
    for (const reportReservedConcurrency of [undefined, '', '  ']) {
      const h = harness({ options: { reportReservedConcurrency } })
      expect((await h.run()).ok).toBe(true)
      expect(hasReserved(overridesOf(h))).toBe(false)
      expect(h.calls).not.toContain('aws:lambda')
    }
  })

  it('경계: 미예약 동시성 - 100까지 허용하고 넘으면 배포하지 않는다', async () => {
    const limit = { ConcurrentExecutions: 1000, UnreservedConcurrentExecutions: 1000 }
    const ok = harness({ lambdaLimit: limit, options: { reportReservedConcurrency: '900' } })
    expect((await ok.run()).ok).toBe(true)
    expect(overridesOf(ok)).toContain('ParameterKey=ReportReservedConcurrency,ParameterValue=900')

    const tooMany = harness({ lambdaLimit: limit, options: { reportReservedConcurrency: '901' } })
    const result = await tooMany.run()
    expect(result.failedStep).toBe('account-checks')
    expect(result.failureCodes).toEqual(['RESERVED_CONCURRENCY_UNAVAILABLE'])
    noDeploy(tooMany.calls)
    expect(tooMany.calls).not.toContain('ports:created')
  })

  it('신규 계정 한도(10)나 한도 조회 실패는 예약 없이 진행하지 않고 중단한다(fail closed)', async () => {
    const small = harness({
      lambdaLimit: { ConcurrentExecutions: 10, UnreservedConcurrentExecutions: 10 },
      options: { reportReservedConcurrency: '5' },
    })
    expect((await small.run()).failureCodes).toEqual(['RESERVED_CONCURRENCY_UNAVAILABLE'])
    noDeploy(small.calls)

    const unknown = harness({ lambdaFails: true, options: { reportReservedConcurrency: '5' } })
    const result = await unknown.run()
    expect(result.failureCodes).toEqual(['RESERVED_CONCURRENCY_UNAVAILABLE'])
    noDeploy(unknown.calls)
    expect(JSON.stringify(result)).not.toContain(SECRET)
  })

  it('0(비상 차단)은 이 배포 흐름에서 받지 않고 어떤 명령도 부르지 않는다', async () => {
    const h = harness({ options: { reportReservedConcurrency: '0' } })
    const result = await h.run()
    expect(result.failedStep).toBe('local-checks')
    expect(result.failureCodes).toEqual(['RESERVED_CONCURRENCY_ZERO_BLOCKED'])
    expect(h.calls.filter((c) => c.startsWith('sam:') || c.startsWith('aws:'))).toEqual([])
  })

  it('정수가 아닌 값은 계정 검사에서 거부한다', async () => {
    for (const bad of ['abc', '-1', '1.5']) {
      const h = harness({ options: { reportReservedConcurrency: bad } })
      const result = await h.run()
      expect(result.failedStep, bad).toBe('account-checks')
      noDeploy(h.calls)
    }
  })

  it('ARCANA_RESERVED_CONCURRENCY 환경 변수는 읽지 않는다', async () => {
    const h = harness({ env: { ARCANA_RESERVED_CONCURRENCY: '7' } })
    expect((await h.run()).ok).toBe(true)
    expect(hasReserved(overridesOf(h))).toBe(false)
    expect(h.calls).not.toContain('aws:lambda')
  })
})

// ---------------------------------------------------------------------------
// SAM 인자와 환경
// ---------------------------------------------------------------------------

describe('deploy: SAM 명령 인자와 환경', () => {
  it('validate, build, deploy가 모두 같은 환경(PYTHONUTF8=1, PATH 앞에 node_modules/.bin, us-east-1)을 받는다', async () => {
    const processBefore = { utf8: process.env.PYTHONUTF8, path: process.env.PATH }
    const h = harness()
    await h.run()

    expect(h.samCalls.map((c) => c.args[0])).toEqual(['validate', 'build', 'deploy'])
    const shim = join(BACKEND_DIR, 'node_modules', '.bin')
    for (const call of h.samCalls) {
      expect(call.cwd).toBe(BACKEND_DIR)
      expect(call.env.PYTHONUTF8).toBe('1')
      expect(call.env.AWS_REGION).toBe('us-east-1')
      expect(call.env.AWS_DEFAULT_REGION).toBe('us-east-1')
      // 기존 Path 키와 값은 보존하고 shim만 앞에 붙인다.
      expect(call.env.Path).toBe(`${shim}${delimiter}C:\\existing\\bin;C:\\Windows`)
      expect(Object.keys(call.env).filter((k) => k.toLowerCase() === 'path')).toEqual(['Path'])
    }
    expect(h.samCalls[1].env).toEqual(h.samCalls[0].env)
    expect(h.samCalls[2].env).toEqual(h.samCalls[0].env)

    // 부모 환경(주입한 객체와 전역 process.env)은 바뀌지 않는다.
    expect(h.deps.env.Path).toBe('C:\\existing\\bin;C:\\Windows')
    expect(h.deps.env.PYTHONUTF8).toBeUndefined()
    expect(process.env.PYTHONUTF8).toBe(processBefore.utf8)
    expect(process.env.PATH).toBe(processBefore.path)
  })

  it('명령 인자는 samconfig.toml의 스택 이름과 리전을 쓰고 파라미터마다 별도 인자로 넘긴다', async () => {
    const h = harness()
    await h.run()
    expect(h.samCalls[0].args).toEqual(['validate', '--lint', '--template-file', 'template.yaml', '--region', 'us-east-1'])
    expect(h.samCalls[1].args).toEqual(['build', '--template-file', 'template.yaml'])
    expect(h.samCalls[2].args).toEqual([
      'deploy',
      '--stack-name',
      STACK,
      '--region',
      'us-east-1',
      '--parameter-overrides',
      `ParameterKey=ModelId,ParameterValue=${DEFAULT_MODEL}`,
      'ParameterKey=AlertEmail,ParameterValue=team@example.com',
      `ParameterKey=AllowedOrigins,ParameterValue=${ORIGINS}`,
    ])
    // 파라미터 문자열을 공백으로 이어 붙인 인자는 없다.
    for (const arg of h.samCalls[2].args) expect(arg).not.toMatch(/\s/)
  })

  it('예약 동시성이 있으면 네 번째 파라미터 인자로 붙는다', async () => {
    const h = harness({ options: { reportReservedConcurrency: '5' } })
    await h.run()
    expect(h.samCalls[2].args.slice(6)).toEqual([
      `ParameterKey=ModelId,ParameterValue=${DEFAULT_MODEL}`,
      'ParameterKey=AlertEmail,ParameterValue=team@example.com',
      `ParameterKey=AllowedOrigins,ParameterValue=${ORIGINS}`,
      'ParameterKey=ReportReservedConcurrency,ParameterValue=5',
    ])
  })

  it('허용 출처를 설정하지 않으면 AllowedOrigins 오버라이드를 만들지 않는다', async () => {
    const h = harness({ env: { ARCANA_ALLOWED_ORIGINS: undefined } })
    await h.run()
    expect(h.samCalls[2].args.slice(6)).toEqual([
      `ParameterKey=ModelId,ParameterValue=${DEFAULT_MODEL}`,
      'ParameterKey=AlertEmail,ParameterValue=team@example.com',
    ])
  })

  it('PATH가 없는 환경에서도 shim만 둔다', () => {
    const env = buildSamEnv({ HOME: 'x' }, 'C:\\b')
    expect(env.PATH).toBe(join('C:\\b', 'node_modules', '.bin'))
    expect(env.HOME).toBe('x')
  })

  it('정의되지 않은 환경 변수 값은 복사하지 않는다', () => {
    expect(Object.keys(buildSamEnv({ A: undefined, B: 'b' }, 'C:\\b'))).not.toContain('A')
  })
})

// ---------------------------------------------------------------------------
// 증거 정리 시점
// ---------------------------------------------------------------------------

describe('deploy: 증거 정리(endRun) 시점', () => {
  it('sam deploy가 실패해도 명령이 끝난 뒤 증거를 정리한다', async () => {
    const h = harness({ deployOk: false })
    const result = await h.run()
    expect(result).toMatchObject({ ok: false, failedStep: 'sam-deploy', deployAttempted: true })
    expect(h.evidenceDuringDeploy).toBe(true)
    expect(h.calls.slice(-2)).toEqual(['sam:deploy', 'evidence:remove'])
    expect(h.content).toBeNull()
    expect(result.steps[result.steps.length - 1]).toBe('end-run')
  })

  it('배포 전에 실패하면 end-run은 맨 마지막에 한 번만 실행된다', async () => {
    const scenarios: Scenario[] = [
      { branch: 'main' },
      { validateOk: false },
      { verifyBuildOk: false },
      { stack: 'denied' },
      { smokeFails: true },
      { recheckAccount: OTHER_ACCOUNT },
    ]
    for (const scenario of scenarios) {
      const h = harness(scenario)
      const result = await h.run()
      expect(result.ok).toBe(false)
      expect(result.steps.filter((s) => s === 'end-run')).toHaveLength(1)
      expect(result.steps[result.steps.length - 1]).toBe('end-run')
      // 실패한 단계가 끝나기 전에는 마지막 정리가 실행되지 않는다.
      const lastCall = h.calls[h.calls.length - 1]
      expect(lastCall).toBe('evidence:remove')
      noDeploy(h.calls)
    }
  })

  it('증거 삭제가 실패해도 배포 결과는 바꾸지 않고 안내만 남긴다', async () => {
    const h = harness()
    let removeCalls = 0
    const original = h.store.remove
    h.deps.store.remove = () => {
      removeCalls += 1
      // 마지막 정리(세 번째 삭제)만 실패시킨다.
      if (removeCalls === 3) throw new Error(SECRET)
      original()
    }
    const result = await h.run()
    expect(result.ok).toBe(true)
    expect(result.messages.join('\n')).toContain('검증 증거 파일을 삭제하지 못했습니다')
    expect(JSON.stringify(result)).not.toContain(SECRET)
  })
})

// ---------------------------------------------------------------------------
// 보조 함수와 실제 어댑터(실행 없음)
// ---------------------------------------------------------------------------

describe('보조 함수', () => {
  it('readStackName은 samconfig.toml의 스택 이름을 읽는다', () => {
    expect(readStackName(samconfigText)).toBe(STACK)
    expect(readStackName('')).toBeNull()
    expect(readStackName('stack_name = "bad name"')).toBeNull()
    expect(readStackName('stack_name = "1abc"')).toBeNull()
  })

  it('SAM 인자 구성', () => {
    expect(samValidateArgs()).toEqual(['validate', '--lint', '--template-file', 'template.yaml', '--region', 'us-east-1'])
    expect(samBuildArgs()).toEqual(['build', '--template-file', 'template.yaml'])
    // --parameter-overrides 뒤에 파라미터마다 별도 원소가 붙는다(하나로 합치지 않는다).
    expect(
      samDeployArgs('s', ['ParameterKey=A,ParameterValue=1', 'ParameterKey=B,ParameterValue=2']),
    ).toEqual([
      'deploy',
      '--stack-name',
      's',
      '--region',
      'us-east-1',
      '--parameter-overrides',
      'ParameterKey=A,ParameterValue=1',
      'ParameterKey=B,ParameterValue=2',
    ])
  })

  it('buildParameterOverrides는 값이 없는 선택 파라미터를 만들지 않는다', () => {
    const base = { modelId: 'a.b-v1:0', alertEmail: 'x@y.com', origins: [], reportReservedConcurrency: '' }
    expect(buildParameterOverrides(base)).toEqual([
      'ParameterKey=ModelId,ParameterValue=a.b-v1:0',
      'ParameterKey=AlertEmail,ParameterValue=x@y.com',
    ])
    expect(buildParameterOverrides({ ...base, origins: ['http://localhost:5173', 'https://a.example.com'], reportReservedConcurrency: '3' })).toEqual([
      'ParameterKey=ModelId,ParameterValue=a.b-v1:0',
      'ParameterKey=AlertEmail,ParameterValue=x@y.com',
      'ParameterKey=AllowedOrigins,ParameterValue=http://localhost:5173,https://a.example.com',
      'ParameterKey=ReportReservedConcurrency,ParameterValue=3',
    ])
    // 일부만 있어도 있는 것만 만든다.
    expect(buildParameterOverrides({ ...base, reportReservedConcurrency: '3' })).toEqual([
      'ParameterKey=ModelId,ParameterValue=a.b-v1:0',
      'ParameterKey=AlertEmail,ParameterValue=x@y.com',
      'ParameterKey=ReportReservedConcurrency,ParameterValue=3',
    ])
  })

  it('isSafeOverrideValue는 공백, 따옴표, 쉘 문자를 거부한다', () => {
    for (const ok of ['amazon.nova-lite-v1:0', 'team@example.com', 'http://localhost:5173,https://a.example.com', '5']) {
      expect(isSafeOverrideValue(ok), ok).toBe(true)
    }
    for (const bad of ['', 'a b', 'a"b', "a'b", 'a;b', 'a&b', 'a|b', '$(x)', 'a\nb', 'a=b']) {
      expect(isSafeOverrideValue(bad), JSON.stringify(bad)).toBe(false)
    }
  })

  describe('lookupDeployedModel', () => {
    const okRun = (stdout: string): CommandRunner => async () => ({ stdout })

    it('describe-stacks를 스택 이름과 us-east-1로 부른다', async () => {
      const calls: string[][] = []
      await lookupDeployedModel(async (file, args) => {
        calls.push([file, ...args])
        return { stdout: '{}' }
      }, STACK)
      expect(calls).toEqual([['aws', 'cloudformation', 'describe-stacks', '--stack-name', STACK, '--region', 'us-east-1', '--output', 'json']])
    })

    it('ModelId 파라미터가 있으면 found, DOES_NOT_EXIST만 absent, 나머지는 unknown이다', async () => {
      const found = await lookupDeployedModel(
        okRun(JSON.stringify({ Stacks: [{ Parameters: [{ ParameterKey: 'ModelId', ParameterValue: 'a.b-v1:0' }] }] })),
        STACK,
      )
      expect(found).toEqual({ kind: 'found', modelId: 'a.b-v1:0' })

      const absent = await lookupDeployedModel(async () => {
        throw Object.assign(new Error('COMMAND_FAILED'), { reason: 'DOES_NOT_EXIST' })
      }, STACK)
      expect(absent).toEqual({ kind: 'absent' })

      for (const error of [new Error('COMMAND_FAILED'), Object.assign(new Error('x'), { reason: 'OTHER' }), null, 'text']) {
        const result = await lookupDeployedModel(async () => {
          throw error
        }, STACK)
        expect(result, String(error)).toEqual({ kind: 'unknown' })
      }
      for (const stdout of ['', 'x', '{}', '[]', '{"Stacks": "x"}', '{"Stacks": [{}]}', '{"Stacks": [{"Parameters": [{"ParameterKey": "ModelId", "ParameterValue": ""}]}]}']) {
        expect(await lookupDeployedModel(okRun(stdout), STACK), stdout).toEqual({ kind: 'unknown' })
      }
    })
  })

  describe('SAM 실행 파일 찾기', () => {
    const files = new Set([
      'C:\\Program Files\\Amazon\\AWSSAMCLI\\bin\\sam.cmd',
      'C:\\Program Files\\Amazon\\AWSSAMCLI\\runtime\\python.exe',
      'C:\\git\\git.exe',
    ])
    const exists = (file: string) => files.has(file)
    const env = { Path: 'C:\\Windows;C:\\Program Files\\Amazon\\AWSSAMCLI\\bin;C:\\git' }

    it('Windows에서는 sam.cmd 대신 설치 폴더의 python -m samcli를 쉘 없이 실행한다', () => {
      expect(resolveSamLauncher(env, exists, 'win32')).toEqual({
        file: 'C:\\Program Files\\Amazon\\AWSSAMCLI\\runtime\\python.exe',
        prefixArgs: ['-m', 'samcli'],
      })
    })

    it('python이 없거나 sam이 없으면 null이다', () => {
      expect(resolveSamLauncher(env, (f) => f.endsWith('sam.cmd'), 'win32')).toBeNull()
      expect(resolveSamLauncher({ Path: 'C:\\Windows' }, exists, 'win32')).toBeNull()
      expect(resolveSamLauncher({}, exists, 'win32')).toBeNull()
    })

    it('sam.exe나 POSIX의 sam은 그대로 쓴다', () => {
      expect(resolveSamLauncher({ PATH: 'C:\\x' }, (f) => f === 'C:\\x\\sam.exe', 'win32')).toEqual({ file: 'C:\\x\\sam.exe', prefixArgs: [] })
      expect(resolveSamLauncher({ PATH: '/usr/local/bin:/usr/bin' }, (f) => f === '/usr/local/bin/sam', 'linux')).toEqual({
        file: '/usr/local/bin/sam',
        prefixArgs: [],
      })
    })

    it('findOnPath는 PATH에서 실행 파일을 찾는다', () => {
      expect(findOnPath('git', env, exists, 'win32')).toBe('C:\\git\\git.exe')
      expect(findOnPath('aws', env, exists, 'win32')).toBeNull()
      expect(findOnPath('git', { PATH: '/bin:/opt' }, (f) => f === '/opt/git', 'linux')).toBe('/opt/git')
    })

    it('실행 파일이 없는 SAM 실행기는 프로세스를 만들지 않고 실패를 돌려준다', async () => {
      expect(await createSamRunner(null)(['build'], { cwd: BACKEND_DIR, env: {} })).toEqual({ ok: false })
    })
  })

  it('실제 어댑터 구성은 외부 명령을 실행하지 않고 만들어진다', () => {
    const deps = createRealDeps(BACKEND_DIR, { Path: '' })
    expect(deps.backendDir).toBe(BACKEND_DIR)
    expect(deps.fileExists('template.yaml')).toBe(true)
    expect(deps.fileExists('does-not-exist.txt')).toBe(false)
    expect(deps.readText('samconfig.toml')).toContain(STACK)
    expect(deps.readText('nope')).toBeNull()
    // PATH가 비어 있으면 어떤 도구도 찾지 못한다.
    expect(deps.commandExists('sam')).toBe(false)
    expect(deps.commandExists('git')).toBe(false)
    expect(typeof deps.runSam).toBe('function')
    expect(typeof deps.createPorts).toBe('function')
  })

  it('package.json에 deploy 스크립트가 있고 build/deploy.mjs를 실행한다', () => {
    const pkg = JSON.parse(readFileSync(join(BACKEND_DIR, 'package.json'), 'utf8')) as { scripts: Record<string, string> }
    expect(pkg.scripts.deploy).toContain('scripts/deploy.ts')
    expect(pkg.scripts.deploy).toContain('node build/deploy.mjs')
  })
})
