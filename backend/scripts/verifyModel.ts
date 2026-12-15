import { readFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  BedrockClient,
  GetFoundationModelAvailabilityCommand,
  GetFoundationModelCommand,
} from '@aws-sdk/client-bedrock'
import { BedrockRuntimeClient, ConverseCommand } from '@aws-sdk/client-bedrock-runtime'
import { evaluateModelVerification } from '../shared/modelVerification'
import type { VerificationFailure } from '../shared/modelVerification'
import {
  EVIDENCE_RELATIVE_PATH,
  buildEvidence,
  buildSmokeRequest,
  createFileEvidenceStore,
  decideSmoke,
  resolveModelId,
  smokeResultFor,
  startRun,
  toAvailabilityInput,
  toMetadataInput,
  writeEvidence,
} from './lib/deployPlan'
import type { EvidenceStore, ModelIdResolution, PlanFailureCode, ResolvedModel } from './lib/deployPlan'
import { execCommandRunner } from './lib/commandRunner'
import { TARGET_REGION } from './predeploy'
import type { CommandRunner } from './predeploy'

/**
 * Model_Verification 실행기 (Task 9.4).
 *
 * 배포 전에 us-east-1에서 모델 메타데이터(GetFoundationModel)와 계정별 접근 가능성(GetFoundationModelAvailability)을
 * 항상 확인하고, 규칙에 따라 스모크 호출(Converse, maxTokens 5)을 하고, 통과하면 검증 증거를 쓴다.
 *
 * - AWS 호출은 모두 `VerifyModelPorts`로 주입받는다. 모델 ID가 유효하지 않거나 스모크 생략이 거부되면 포트를 만들지도 않는다.
 * - 판정은 기존 `toMetadataInput`, `toAvailabilityInput`, `evaluateModelVerification`, `decideSmoke`를 재사용한다.
 * - 어떤 호출이든 실패하거나 응답 모양이 틀리면 통과시키지 않는다(fail closed).
 * - 출력에는 SDK 오류의 원본 메시지, 요청·응답 본문, 자격 증명을 담지 않는다. 오류는 이름만 쓴다.
 * - 성공 증거의 삭제는 전체 배포를 끝낸 배포 오케스트레이터(Task 9.5)의 몫이다.
 *
 * Requirements: 9.9, 9.10, 9.12
 */

export const SMOKE_TIMEOUT_MS = 30_000

type SmokeRequest = ReturnType<typeof buildSmokeRequest>

export type VerifyModelPorts = {
  /** `GetFoundationModel` 응답(JSON 객체). 호출이 실패하면 예외를 던진다. */
  getFoundationModel(modelId: string): Promise<unknown>
  /** `GetFoundationModelAvailability` 응답. 호출이 실패하면 예외를 던진다. */
  getFoundationModelAvailability(modelId: string): Promise<unknown>
  /** 스모크 Converse 호출. 성공하면 반환하고 실패하면 예외를 던진다. */
  converseSmoke(request: SmokeRequest): Promise<void>
  /** 호출자 AWS 계정 ID(STS GetCallerIdentity). 실패하면 예외를 던진다. */
  getCallerAccountId(): Promise<string>
}

export type VerifyModelInput = {
  env: Readonly<Record<string, string | undefined>>
  /** template.yaml 내용(모델 ID 기본값의 단일 출처) */
  templateText: string
  /** 사용자가 `--skip-smoke`를 명시했는가. 이 값 외의 어떤 입력도 생략을 허용하지 않는다. */
  skipSmoke: boolean
  /** 배포된 스택의 ModelId. 스택이 없거나 확인하지 못하면 null */
  deployedModelId: string | null | undefined
  /** 배포 오케스트레이터가 정한 runId. 없으면 새로 만든다. */
  runId?: string
  /** 오케스트레이터가 이미 결정한 모델. 주면 모델 ID를 다시 결정하지 않는다(배포 전체에서 한 번만 결정). */
  resolvedModel?: ResolvedModel
  now?: () => number
}

export type VerifyModelDeps = {
  /** 검증 입력이 모두 유효할 때만 호출된다(SDK 클라이언트는 여기서 만든다). */
  createPorts: () => VerifyModelPorts
  store: EvidenceStore
  newRunId?: () => string
}

export type VerifyModelFailureCode =
  | PlanFailureCode
  | VerificationFailure
  | 'PORTS_UNAVAILABLE'
  | 'ACCOUNT_UNKNOWN'

export type SmokeOutcome = 'passed' | 'skipped' | 'failed' | 'not_run'

export type VerifyModelResult = {
  ok: boolean
  exitCode: 0 | 1
  modelId: string | null
  runId: string
  smoke: SmokeOutcome
  failures: VerifyModelFailureCode[]
  /** 사용자에게 보여줄 고정 문구 */
  messages: string[]
  /** 실패한 호출의 단계와 SDK 오류 이름(원본 메시지는 담지 않는다) */
  callErrors: { step: 'metadata' | 'availability' | 'smoke' | 'account' | 'ports'; errorName: string }[]
  evidenceWritten: boolean
}

const MESSAGES: Record<VerifyModelFailureCode, string> = {
  MODEL_ID_INVALID: '모델 ID가 직접 호출 Foundation Model ID 형식이 아닙니다.',
  MODEL_ID_UNRESOLVED: '템플릿에서 모델 ID 기본값을 읽지 못했습니다.',
  SKIP_SMOKE_REJECTED_FIRST_DEPLOY: '첫 배포(또는 배포된 스택을 확인할 수 없는 경우)에서는 --skip-smoke를 쓸 수 없습니다.',
  SKIP_SMOKE_REJECTED_MODEL_CHANGED: '모델이 바뀌는 배포에서는 --skip-smoke를 쓸 수 없습니다.',
  PORTS_UNAVAILABLE: 'AWS 클라이언트를 준비하지 못했습니다.',
  ACCOUNT_UNKNOWN: '호출자 AWS 계정 ID를 확인하지 못했습니다(자격 증명과 STS 권한을 확인하세요).',
  MODEL_ID_FORMAT: '모델 ID 형식이 올바르지 않습니다.',
  NOT_ON_DEMAND: '모델이 ON_DEMAND 추론을 지원하지 않습니다(추론 프로필 전용일 수 있습니다).',
  NO_TEXT_OUTPUT: '모델이 TEXT 출력을 지원하지 않습니다.',
  LIFECYCLE_NOT_ACTIVE: '모델 수명 주기 상태가 ACTIVE가 아닙니다.',
  REGION_UNAVAILABLE: `이 리전(${TARGET_REGION})에서 모델을 사용할 수 없습니다(regionAvailability).`,
  NOT_AUTHORIZED: '이 계정이 모델 사용을 승인받지 않았습니다(authorizationStatus).',
  ENTITLEMENT_UNAVAILABLE: '이 계정에 모델 사용 권리가 없습니다(entitlementAvailability).',
  AGREEMENT_UNAVAILABLE: '모델 제공자 약관을 사용할 수 없는 상태입니다(agreementAvailability).',
  CHECK_CALL_FAILED: '검증 호출이 실패했거나 응답을 해석하지 못했습니다.',
  SMOKE_FAILED: '스모크 호출이 실패했습니다.',
}

const ACCESS_DENIED_MESSAGE = '검증 권한 부족: 배포 주체에 backend/iam/deployer-verify-policy.json의 권한이 필요합니다.'
const ACCOUNT_ID_PATTERN = /^[0-9]{12}$/
const ERROR_NAME_PATTERN = /^[A-Za-z0-9_.-]{1,100}$/

/** SDK 오류에서 이름만 꺼낸다. 이름이 없거나 형식이 이상하면 UnknownError다. 메시지는 읽지 않는다. */
export function safeErrorName(error: unknown): string {
  try {
    if (typeof error === 'object' && error !== null) {
      const name = (error as { name?: unknown }).name
      if (typeof name === 'string' && ERROR_NAME_PATTERN.test(name)) return name
    }
  } catch {
    // name을 읽다가 실패한 경우
  }
  return 'UnknownError'
}

type CallResult<T> = { ok: true; value: T } | { ok: false; errorName: string }

async function attempt<T>(call: () => Promise<T>): Promise<CallResult<T>> {
  try {
    return { ok: true, value: await call() }
  } catch (error) {
    return { ok: false, errorName: safeErrorName(error) }
  }
}

export async function runModelVerification(input: VerifyModelInput, deps: VerifyModelDeps): Promise<VerifyModelResult> {
  const now = input.now ?? Date.now
  const failures: VerifyModelFailureCode[] = []
  const callErrors: VerifyModelResult['callErrors'] = []

  // 새 실행: 이전 증거를 지우고 runId를 정한다. 실패한 실행도 이전 증거를 남기지 않는다.
  const generated = startRun(deps.store, deps.newRunId)
  const runId = input.runId ?? generated

  const finish = (smoke: SmokeOutcome, modelId: string | null, evidenceWritten: boolean): VerifyModelResult => {
    const ok = failures.length === 0
    const messages = [...new Set(failures)].map((code) => MESSAGES[code])
    if (callErrors.some((e) => e.errorName === 'AccessDeniedException')) messages.push(ACCESS_DENIED_MESSAGE)
    return {
      ok,
      exitCode: ok ? 0 : 1,
      modelId,
      runId,
      smoke,
      failures: [...new Set(failures)],
      messages,
      callErrors,
      evidenceWritten,
    }
  }

  // 0. 모델 ID. 유효하지 않으면 AWS 클라이언트를 만들거나 호출하지 않는다.
  const resolved: ModelIdResolution = input.resolvedModel
    ? { ok: true, model: input.resolvedModel }
    : resolveModelId({ env: input.env, templateText: input.templateText })
  if (!resolved.ok) {
    failures.push(resolved.failure.code)
    return finish('not_run', null, false)
  }
  const { modelId } = resolved.model

  // 스모크 규칙. 거부되면(첫 배포 또는 모델 변경에서 --skip-smoke) AWS를 호출하지 않는다.
  const decision = decideSmoke(input.deployedModelId, modelId, input.skipSmoke)
  if (!decision.ok && decision.failure) {
    failures.push(decision.failure.code)
    return finish('not_run', modelId, false)
  }

  let ports: VerifyModelPorts
  try {
    ports = deps.createPorts()
  } catch (error) {
    failures.push('PORTS_UNAVAILABLE')
    callErrors.push({ step: 'ports', errorName: safeErrorName(error) })
    return finish('not_run', modelId, false)
  }

  // 계정 ID. 확인하지 못하면 증거를 만들 수 없으므로 실패다. 이후 조회는 이유를 모두 모으려고 계속한다.
  const account = await attempt(() => ports.getCallerAccountId())
  let accountId: string | null = null
  if (account.ok && typeof account.value === 'string' && ACCOUNT_ID_PATTERN.test(account.value)) {
    accountId = account.value
  } else {
    failures.push('ACCOUNT_UNKNOWN')
    if (!account.ok) callErrors.push({ step: 'account', errorName: account.errorName })
  }

  // 단계 1과 2는 --skip-smoke와 관계없이 항상 호출한다. 서로 영향을 주지 않는다.
  const metadataCall = await attempt(() => ports.getFoundationModel(modelId))
  const availabilityCall = await attempt(() => ports.getFoundationModelAvailability(modelId))
  if (!metadataCall.ok) callErrors.push({ step: 'metadata', errorName: metadataCall.errorName })
  if (!availabilityCall.ok) callErrors.push({ step: 'availability', errorName: availabilityCall.errorName })

  const metadata = metadataCall.ok ? toMetadataInput(metadataCall.value) : null
  const availability = availabilityCall.ok ? toAvailabilityInput(availabilityCall.value) : null

  // 단계 3. 메타데이터와 가용성이 통과한 경우에만 스모크를 호출한다(이미 실패한 실행에서 비용을 쓰지 않는다).
  const preCheck = evaluateModelVerification({ modelId, metadata, availability, smoke: 'skipped' })
  let smokeOutcome: 'passed' | 'failed' | null = null
  let smoke: SmokeOutcome = decision.skipped ? 'skipped' : 'not_run'
  if (decision.runSmoke && preCheck.ok) {
    const call = await attempt(() => ports.converseSmoke(buildSmokeRequest(modelId)))
    smokeOutcome = call.ok ? 'passed' : 'failed'
    smoke = smokeOutcome
    if (!call.ok) callErrors.push({ step: 'smoke', errorName: call.errorName })
  }

  // 스모크를 실행해야 하는데 실행하지 못한 경우(사전 검사 실패)는 어차피 실패다. 결과는 사전 검사 이유를 따른다.
  const verdict = evaluateModelVerification({
    modelId,
    metadata,
    availability,
    smoke: decision.runSmoke && !preCheck.ok ? 'skipped' : smokeResultFor(decision, smokeOutcome),
  })
  failures.push(...verdict.failures)

  if (failures.length > 0 || accountId === null) {
    deps.store.remove()
    return finish(smoke, modelId, false)
  }

  // 통과: 현재 runId로 증거를 쓴다. 스모크를 생략한 경우에만 skipped를 기록한다.
  writeEvidence(
    deps.store,
    buildEvidence({
      runId,
      modelId,
      accountId,
      smokeResult: decision.skipped ? 'skipped' : 'passed',
      now: now(),
    }),
  )
  return finish(smoke, modelId, true)
}

// ---------------------------------------------------------------------------
// 명령줄 인자
// ---------------------------------------------------------------------------

export type ParsedArgs = { ok: true; skipSmoke: boolean } | { ok: false; message: string }

/** 허용하는 인자는 `--skip-smoke` 하나뿐이다. 그 밖의 인자는 거부한다. */
export function parseVerifyArgs(argv: readonly string[]): ParsedArgs {
  let skipSmoke = false
  for (const arg of argv) {
    if (arg === '--skip-smoke') skipSmoke = true
    else return { ok: false, message: '알 수 없는 인자입니다. 사용할 수 있는 인자는 --skip-smoke뿐입니다.' }
  }
  return { ok: true, skipSmoke }
}

// ---------------------------------------------------------------------------
// 실제 AWS 포트 (SDK는 이 함수를 부를 때만 만든다. 테스트에서는 SDK 모듈을 모킹한다.)
// ---------------------------------------------------------------------------

export function createSdkPorts(run: CommandRunner = execCommandRunner): VerifyModelPorts {
  const bedrock = new BedrockClient({ region: TARGET_REGION, maxAttempts: 1 })
  const runtime = new BedrockRuntimeClient({ region: TARGET_REGION, maxAttempts: 1 })
  return {
    getFoundationModel: (modelId) => bedrock.send(new GetFoundationModelCommand({ modelIdentifier: modelId })),
    getFoundationModelAvailability: (modelId) =>
      bedrock.send(new GetFoundationModelAvailabilityCommand({ modelId })),
    async converseSmoke(request) {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), SMOKE_TIMEOUT_MS)
      try {
        await runtime.send(new ConverseCommand(request), { abortSignal: controller.signal })
      } finally {
        clearTimeout(timer)
      }
    },
    getCallerAccountId: () => readCallerAccountId(run),
  }
}

/**
 * 호출자 계정 ID(STS GetCallerIdentity, AWS CLI). 검증 때와 배포 직전에 같은 함수를 쓴다.
 * 오류 메시지와 출력은 버리고 고정 이름의 오류만 전달한다.
 */
export async function readCallerAccountId(run: CommandRunner): Promise<string> {
  let stdout: string
  try {
    stdout = (await run('aws', ['sts', 'get-caller-identity', '--region', TARGET_REGION, '--output', 'json'])).stdout
  } catch {
    throw new Error('STS_CALL_FAILED')
  }
  let account: unknown
  try {
    account = (JSON.parse(stdout) as { Account?: unknown }).Account
  } catch {
    throw new Error('STS_OUTPUT_INVALID')
  }
  if (typeof account !== 'string') throw new Error('STS_OUTPUT_INVALID')
  return account
}

// ---------------------------------------------------------------------------
// 명령줄 진입점: 실패하면 종료 코드 1
// ---------------------------------------------------------------------------

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))

// 다른 스크립트(deploy.ts)에 번들되어도 이 파일의 main이 실행되지 않도록, 진입 파일 이름이 verifyModel일 때만 실행한다.
function isMainModule(): boolean {
  const entry = process.argv[1]
  return entry !== undefined && /^verifyModel\.(?:mjs|js|ts)$/.test(basename(entry))
}

export async function main(argv: readonly string[]): Promise<number> {
  const args = parseVerifyArgs(argv)
  if (!args.ok) {
    process.stdout.write(`Model_Verification: 실패\n${args.message}\n`)
    return 1
  }
  const backendDir = join(SCRIPT_DIR, '..')
  const result = await runModelVerification(
    {
      env: process.env,
      templateText: readFileSync(join(backendDir, 'template.yaml'), 'utf8'),
      skipSmoke: args.skipSmoke,
      // 단독 실행은 배포된 스택을 조회하지 않으므로 첫 배포로 본다(스모크 필수). 재배포 판단은 배포 오케스트레이터가 한다.
      deployedModelId: null,
    },
    { createPorts: () => createSdkPorts(), store: createFileEvidenceStore(join(backendDir, EVIDENCE_RELATIVE_PATH)) },
  )
  const lines = [
    result.ok ? 'Model_Verification: 통과' : 'Model_Verification: 실패',
    `스모크: ${result.smoke}`,
    ...result.messages.map((message) => `- ${message}`),
    ...result.callErrors.map((e) => `- 호출 오류(${e.step}): ${e.errorName}`),
  ]
  process.stdout.write(`${lines.join('\n')}\n`)
  return result.exitCode
}

if (isMainModule()) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    () => {
      process.stdout.write('Model_Verification: 실패 (예기치 않은 오류)\n')
      process.exit(1)
    },
  )
}
