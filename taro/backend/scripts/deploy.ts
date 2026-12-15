import { execFileSync, spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path, { basename, delimiter, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { BUILD_SPECS, REPORT_BUILD_SPEC, buildDirRelative, createNodeVerifyBuildDeps, verifyBuild } from './verifyBuild'
import type { BuildSpec, VerifyBuildResult } from './verifyBuild'
import { parseDocument } from 'yaml'
import {
  EVIDENCE_RELATIVE_PATH,
  checkEvidence,
  createFileEvidenceStore,
  decideSmoke,
  endRun,
  resolveModelId,
  startRun,
} from './lib/deployPlan'
import type { EvidenceRejection, EvidenceStore } from './lib/deployPlan'
import { execCommandRunner } from './lib/commandRunner'
import type { CommandFailure } from './lib/commandRunner'
import { TARGET_REGION, createAwsCliAccountPort, runAccountChecks, runLocalChecks } from './predeploy'
import type { CommandRunner, Env } from './predeploy'
import { createSdkPorts, parseVerifyArgs, readCallerAccountId, runModelVerification } from './verifyModel'
import type { VerifyModelPorts } from './verifyModel'

/**
 * 배포 오케스트레이터 (Task 9.5).
 *
 * 실행 순서는 design.md "배포 구조"와 같고 한 단계라도 실패하면 이후 단계는 실행하지 않는다.
 *   0 start-run        runId 생성, 이전 검증 증거 삭제
 *   1 local-checks     브랜치, 리전 변수, 허용 출처, 경보 이메일, 모델 ID 형식, 필수 파일과 도구
 *     resolve-model    모델 ID를 한 번만 결정(resolveModelId)
 *   2 sam-validate     sam validate --lint
 *   3 sam-build        sam build
 *   4 verify-build     빌드 산출물 검증
 *   5 account-checks   모델 호출 로깅, 예약 동시성
 *     stack-lookup     배포된 스택의 ModelId(describe-stacks)
 *   6 model-verification  Model_Verification(스모크 규칙 적용), 통과하면 증거를 쓴다
 *   7 recheck-account  배포 직전 STS로 계정 ID를 다시 조회
 *     check-evidence   checkEvidence
 *   8 sam-deploy       모든 조건이 통과했을 때만
 *   9 end-run          sam deploy가 끝난 뒤(성공이든 실패든) 증거 삭제. 어떤 경로에서도 맨 마지막에 한 번만 실행한다.
 *
 * - 외부 명령, 파일, 환경 변수, AWS 호출은 모두 주입받는다. 이 파일의 테스트는 실제 AWS와 SAM을 호출하지 않는다.
 * - 출력과 결과에는 고정 문구만 담는다. AWS CLI와 SAM의 원본 출력, stderr, 환경 변수 값, 자격 증명을 담지 않는다.
 *
 * Requirements: 1.4, 9.1, 9.8, 9.9, 9.10, 9.11, 13.2, 14.4
 */

export type SamRunner = (
  args: string[],
  options: { cwd: string; env: Record<string, string> },
) => Promise<{ ok: boolean }>

export type DeployDeps = {
  backendDir: string
  /** 부모 프로세스 환경(읽기 전용). 전역 환경을 바꾸지 않는다. */
  env: Env
  /** backend/ 기준 상대 경로의 텍스트 파일. 없거나 읽지 못하면 null */
  readText: (relativePath: string) => string | null
  getBranch: () => string | null
  fileExists: (relativePath: string) => boolean
  commandExists: (name: string) => boolean
  /** `aws` CLI 실행기(오류는 고정 이름으로 정제된다) */
  awsRunner: CommandRunner
  runSam: SamRunner
  /** 함수별 빌드 검증. selectBuildSpecs가 정한 명세마다 한 번씩 호출한다. */
  verifyBuild: (spec: BuildSpec) => Promise<Pick<VerifyBuildResult, 'ok'>>
  /** Model_Verification용 AWS 포트. 검증 입력이 유효할 때만 호출된다. */
  createPorts: () => VerifyModelPorts
  store: EvidenceStore
  now: () => number
  newRunId?: () => string
  log?: (line: string) => void
}

export type DeployOptions = {
  /** `--skip-smoke`. 허용 여부는 decideSmoke가 정한다. */
  skipSmoke: boolean
  /**
   * 요청할 예약 동시성(SAM `ReportReservedConcurrency` 파라미터 값). 없으면 예약하지 않는다.
   * 새 환경 변수를 만들지 않고 호출자가 직접 넘긴다. '0'(비상 차단)은 이 배포 흐름에서 받지 않는다.
   */
  reportReservedConcurrency?: string
}

export type DeployStep =
  | 'start-run'
  | 'local-checks'
  | 'resolve-model'
  | 'sam-validate'
  | 'sam-build'
  | 'verify-build'
  | 'account-checks'
  | 'stack-lookup'
  | 'model-verification'
  | 'recheck-account'
  | 'check-evidence'
  | 'sam-deploy'
  | 'end-run'

export type DeployFailureCode =
  | 'EVIDENCE_RESET_FAILED'
  | 'RESERVED_CONCURRENCY_ZERO_BLOCKED'
  | 'RESERVED_CONCURRENCY_UNAVAILABLE'
  | 'TEMPLATE_UNREADABLE'
  | 'STACK_NAME_UNREADABLE'
  | 'PARAMETER_VALUE_UNSAFE'
  | 'MODEL_ID_UNRESOLVED'
  | 'SAM_VALIDATE_FAILED'
  | 'SAM_BUILD_FAILED'
  | 'BUILD_VERIFICATION_FAILED'
  | 'ACCOUNT_CHECKS_FAILED'
  | 'STACK_LOOKUP_FAILED'
  | 'MODEL_VERIFICATION_FAILED'
  | 'ACCOUNT_RECHECK_FAILED'
  | 'EVIDENCE_REJECTED'
  | 'SAM_DEPLOY_FAILED'

const FAILURE_MESSAGES: Record<DeployFailureCode, string> = {
  EVIDENCE_RESET_FAILED: '이전 검증 증거를 삭제하지 못해 배포를 시작하지 않습니다.',
  RESERVED_CONCURRENCY_ZERO_BLOCKED: '예약 동시성 0(비상 차단)은 이 배포 흐름에서 쓸 수 없습니다.',
  RESERVED_CONCURRENCY_UNAVAILABLE:
    '요청한 예약 동시성을 계정에서 적용할 수 있는지 확인하지 못했거나 용량이 부족합니다. 배포하지 않습니다.',
  TEMPLATE_UNREADABLE: 'template.yaml을 읽지 못했습니다.',
  STACK_NAME_UNREADABLE: 'samconfig.toml에서 스택 이름을 읽지 못했습니다.',
  PARAMETER_VALUE_UNSAFE: '배포 파라미터 값에 허용되지 않은 문자가 있습니다.',
  MODEL_ID_UNRESOLVED: '배포할 모델 ID를 정하지 못했습니다.',
  SAM_VALIDATE_FAILED: 'sam validate --lint가 실패했습니다.',
  SAM_BUILD_FAILED: 'sam build가 실패했습니다.',
  BUILD_VERIFICATION_FAILED: '빌드 산출물 검증(verifyBuild)이 실패했습니다.',
  ACCOUNT_CHECKS_FAILED: 'AWS 계정 사전 검사가 실패했습니다.',
  STACK_LOOKUP_FAILED:
    '배포된 스택의 모델 ID를 확인하지 못했습니다(스택이 없다는 것이 명확하지 않으면 첫 배포로 보지 않습니다). 배포하지 않습니다.',
  MODEL_VERIFICATION_FAILED: 'Model_Verification이 실패했습니다.',
  ACCOUNT_RECHECK_FAILED: '배포 직전에 호출자 계정 ID를 다시 확인하지 못했습니다. 배포하지 않습니다.',
  EVIDENCE_REJECTED: '검증 증거가 배포 조건과 맞지 않습니다. 배포하지 않습니다.',
  SAM_DEPLOY_FAILED: 'sam deploy가 실패했습니다.',
}

const EVIDENCE_MESSAGES: Record<EvidenceRejection, string> = {
  EVIDENCE_MISSING: '검증 증거가 없습니다.',
  EVIDENCE_MALFORMED: '검증 증거의 형식이 올바르지 않습니다.',
  RUN_ID_MISMATCH: '검증 증거의 runId가 이번 실행과 다릅니다.',
  MODEL_ID_MISMATCH: '검증 증거의 모델 ID가 배포 모델 ID와 다릅니다.',
  REGION_MISMATCH: `검증 증거의 리전이 ${TARGET_REGION}이(가) 아닙니다.`,
  ACCOUNT_MISMATCH: '검증 증거의 계정 ID가 배포 직전에 조회한 계정 ID와 다릅니다.',
  CHECKS_NOT_PASSED: '검증 증거에 통과하지 못한 검사가 있습니다.',
  SMOKE_NOT_EXECUTED: '검증 증거의 스모크 결과가 이번 실행의 규칙과 맞지 않습니다.',
  SMOKE_SKIP_NOT_ALLOWED: '이번 실행에서는 스모크를 생략할 수 없습니다.',
  EVIDENCE_EXPIRED: '검증 증거가 30분을 넘어 만료되었습니다.',
  EVIDENCE_FROM_FUTURE: '검증 증거의 시각이 현재보다 미래입니다.',
}

export type DeployResult = {
  ok: boolean
  exitCode: 0 | 1
  /** 실패한 단계. 성공이면 null */
  failedStep: DeployStep | null
  failureCodes: (DeployFailureCode | string)[]
  /** 실행한 순서(단계 이름). 마지막은 항상 end-run이다. */
  steps: DeployStep[]
  messages: string[]
  /** sam deploy를 호출했는가 */
  deployAttempted: boolean
}

// ---------------------------------------------------------------------------
// 순수 보조 함수
// ---------------------------------------------------------------------------

/** samconfig.toml의 스택 이름을 읽는다. 배포와 스택 조회가 같은 이름을 쓰게 한다. */
export function readStackName(samconfigText: string): string | null {
  const match = /^\s*stack_name\s*=\s*"([A-Za-z][A-Za-z0-9-]{0,127})"\s*$/m.exec(samconfigText)
  return match ? match[1] : null
}

/**
 * SAM 명령에 넘길 환경. 부모 환경을 복사하고(전역 환경은 바꾸지 않는다) 다음을 덮어쓴다.
 * - PYTHONUTF8=1: 한국어 Windows에서 samconfig.toml을 UTF-8로 읽게 한다.
 * - PATH 앞에 backend/node_modules/.bin: SAM이 프로젝트의 esbuild를 찾게 한다. 기존 PATH는 그대로 뒤에 둔다.
 * - AWS_REGION, AWS_DEFAULT_REGION: us-east-1
 */
export function buildSamEnv(parent: Env, backendDir: string): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(parent)) {
    if (value !== undefined) env[key] = value
  }
  const pathKey = Object.keys(env).find((key) => key.toLowerCase() === 'path') ?? 'PATH'
  const shim = join(backendDir, 'node_modules', '.bin')
  const existing = env[pathKey]
  env[pathKey] = existing !== undefined && existing !== '' ? `${shim}${delimiter}${existing}` : shim
  env.PYTHONUTF8 = '1'
  env.AWS_REGION = TARGET_REGION
  env.AWS_DEFAULT_REGION = TARGET_REGION
  return env
}

export const samValidateArgs = (): string[] => ['validate', '--lint', '--template-file', 'template.yaml', '--region', TARGET_REGION]
export const samBuildArgs = (): string[] => ['build', '--template-file', 'template.yaml']

/**
 * sam deploy 인자. 스택 이름과 리전은 samconfig.toml 값을 그대로 명시한다.
 * `--parameter-overrides`는 여러 인자를 받으므로(SAM의 OptionNargs) 파라미터마다 별도 argv 원소로 넘긴다.
 * 쉘을 거치지 않는 인자 배열이라 공백으로 이어 붙이거나 따옴표로 감싸지 않는다.
 */
export function samDeployArgs(stackName: string, overrides: string[]): string[] {
  return ['deploy', '--stack-name', stackName, '--region', TARGET_REGION, '--parameter-overrides', ...overrides]
}

// 파라미터 값에 허용하는 문자. 모델 ID, 이메일, 출처 URL 목록, 숫자에 필요한 문자뿐이다(공백과 따옴표는 불가).
const SAFE_OVERRIDE_VALUE = /^[A-Za-z0-9._%+@:,/-]+$/

export function isSafeOverrideValue(value: string): boolean {
  return SAFE_OVERRIDE_VALUE.test(value)
}

export type OverrideInput = {
  modelId: string
  alertEmail: string
  /** 검증을 통과한 허용 출처. 비어 있으면 템플릿 기본값을 쓴다. */
  origins: string[]
  /** runAccountChecks가 돌려준 값. 비어 있으면 오버라이드를 만들지 않는다. */
  reportReservedConcurrency: string
}

/** SAM CLI의 공식 형식 `ParameterKey=<키>,ParameterValue=<값>`. 값에는 쉼표가 있어도 되지만 공백과 따옴표는 없다(isSafeOverrideValue). */
const override = (key: string, value: string): string => `ParameterKey=${key},ParameterValue=${value}`

/** 파라미터 하나가 인자 하나다. 선택 파라미터는 값이 없으면 만들지 않는다. */
export function buildParameterOverrides(input: OverrideInput): string[] {
  const overrides = [override('ModelId', input.modelId), override('AlertEmail', input.alertEmail)]
  if (input.origins.length > 0) overrides.push(override('AllowedOrigins', input.origins.join(',')))
  if (input.reportReservedConcurrency !== '') {
    overrides.push(override('ReportReservedConcurrency', input.reportReservedConcurrency))
  }
  return overrides
}

/**
 * 빌드 검증 대상 함수의 명세. ReportFunction은 항상 첫 번째이고, 나머지는 템플릿에 리소스가 있는 함수만 따른다.
 * 템플릿에 없는 함수는 빌드하지도 검증하지도 않는다.
 */
export function selectBuildSpecs(templateText: string): BuildSpec[] {
  const document = parseDocument(templateText, { logLevel: 'silent' })
  const others = BUILD_SPECS.filter(
    (spec) => spec.logicalId !== REPORT_BUILD_SPEC.logicalId && document.hasIn(['Resources', spec.logicalId]),
  )
  return [REPORT_BUILD_SPEC, ...others]
}

// ---------------------------------------------------------------------------
// 스택 조회 (AWS CLI describe-stacks)
// ---------------------------------------------------------------------------

export type StackLookup = { kind: 'absent' } | { kind: 'found'; modelId: string } | { kind: 'unknown' }

/**
 * 배포된 스택의 ModelId를 읽는다.
 * 스택이 없다는 것이 명확한 경우(CLI가 "Stack with id ... does not exist" 검증 오류를 낸 경우)만 absent다.
 * 권한 부족, 네트워크 오류, 알 수 없는 오류, 해석할 수 없는 응답은 모두 unknown이다.
 */
export async function lookupDeployedModel(run: CommandRunner, stackName: string): Promise<StackLookup> {
  let stdout: string
  try {
    stdout = (
      await run('aws', ['cloudformation', 'describe-stacks', '--stack-name', stackName, '--region', TARGET_REGION, '--output', 'json'])
    ).stdout
  } catch (error) {
    return (error as CommandFailure | null)?.reason === 'DOES_NOT_EXIST' ? { kind: 'absent' } : { kind: 'unknown' }
  }
  try {
    const stacks = (JSON.parse(stdout) as { Stacks?: unknown }).Stacks
    if (!Array.isArray(stacks) || stacks.length === 0) return { kind: 'unknown' }
    const parameters = (stacks[0] as { Parameters?: unknown } | null)?.Parameters
    if (!Array.isArray(parameters)) return { kind: 'unknown' }
    for (const parameter of parameters) {
      const entry = parameter as { ParameterKey?: unknown; ParameterValue?: unknown } | null
      if (entry?.ParameterKey === 'ModelId' && typeof entry.ParameterValue === 'string' && entry.ParameterValue !== '') {
        return { kind: 'found', modelId: entry.ParameterValue }
      }
    }
  } catch {
    return { kind: 'unknown' }
  }
  return { kind: 'unknown' }
}

// ---------------------------------------------------------------------------
// 오케스트레이션
// ---------------------------------------------------------------------------

export async function deploy(options: DeployOptions, deps: DeployDeps): Promise<DeployResult> {
  const steps: DeployStep[] = []
  const messages: string[] = []
  const failureCodes: string[] = []
  let failedStep: DeployStep | null = null
  let deployAttempted = false

  const mark = (name: DeployStep) => {
    steps.push(name)
    deps.log?.(`[단계] ${name}`)
  }
  const fail = (step: DeployStep, code: DeployFailureCode | string, ...details: string[]) => {
    failedStep = step
    failureCodes.push(code)
    // 이 파일이 정의한 코드는 고정 문구를 붙이고, 다른 모듈의 코드는 그 모듈이 만든 고정 문구(details)만 쓴다.
    if (code in FAILURE_MESSAGES) messages.push(FAILURE_MESSAGES[code as DeployFailureCode])
    messages.push(...details)
  }

  // 0. 새 실행. 이전 증거를 지우지 못하면 시작하지 않는다.
  mark('start-run')
  let runId: string
  try {
    runId = startRun(deps.store, deps.newRunId)
  } catch {
    // 아무것도 시작하지 않았으므로 정리할 증거도 없다(end-run을 실행하지 않는다).
    fail('start-run', 'EVIDENCE_RESET_FAILED')
    return { ok: false, exitCode: 1, failedStep, failureCodes, steps, messages, deployAttempted }
  }

  try {
    await runSteps()
  } finally {
    // 어떤 경로든 맨 마지막에 한 번만 증거를 정리한다. sam deploy가 끝나기 전에는 실행되지 않는다.
    mark('end-run')
    if (!endRun(deps.store)) messages.push('검증 증거 파일을 삭제하지 못했습니다. backend/.aws-sam/model-verification.json을 직접 지우세요.')
  }

  const ok = failedStep === null
  return { ok, exitCode: ok ? 0 : 1, failedStep, failureCodes, steps, messages, deployAttempted }

  async function runSteps(): Promise<void> {
    const requestedConcurrency = options.reportReservedConcurrency?.trim() ?? ''

    // 1. 로컬 검사. AWS와 SAM을 부르지 않는다.
    mark('local-checks')
    const local = runLocalChecks({
      env: deps.env,
      getBranch: deps.getBranch,
      fileExists: deps.fileExists,
      commandExists: deps.commandExists,
    })
    if (!local.ok) return fail('local-checks', local.failures[0].code, ...local.failures.map((f) => f.message))
    for (const notice of local.notices) deps.log?.(notice)

    if (requestedConcurrency === '0') return fail('local-checks', 'RESERVED_CONCURRENCY_ZERO_BLOCKED')

    const templateText = deps.readText('template.yaml')
    if (templateText === null) return fail('local-checks', 'TEMPLATE_UNREADABLE')
    const samconfigText = deps.readText('samconfig.toml')
    const stackName = samconfigText === null ? null : readStackName(samconfigText)
    if (stackName === null) return fail('local-checks', 'STACK_NAME_UNREADABLE')

    // 모델 ID는 여기서 한 번만 결정한다. 이후 검증, 증거 확인, 배포 파라미터가 같은 값을 쓴다.
    mark('resolve-model')
    const resolved = resolveModelId({ env: deps.env, templateText })
    if (!resolved.ok) return fail('resolve-model', resolved.failure.code, resolved.failure.message)
    const model = resolved.model

    const alertEmail = (deps.env.ARCANA_ALERT_EMAIL ?? '').trim()
    if (![model.modelId, alertEmail, ...local.origins].every(isSafeOverrideValue)) {
      return fail('resolve-model', 'PARAMETER_VALUE_UNSAFE')
    }

    const samOptions = { cwd: deps.backendDir, env: buildSamEnv(deps.env, deps.backendDir) }

    // 2~4. 빌드 검증. 하나라도 실패하면 AWS 호출(5~7)과 sam deploy를 하지 않는다.
    mark('sam-validate')
    if (!(await deps.runSam(samValidateArgs(), samOptions)).ok) return fail('sam-validate', 'SAM_VALIDATE_FAILED')
    mark('sam-build')
    if (!(await deps.runSam(samBuildArgs(), samOptions)).ok) return fail('sam-build', 'SAM_BUILD_FAILED')
    mark('verify-build')
    // 템플릿에 있는 함수만 검증한다. 모든 함수를 검증하고, 하나라도 실패하면 실패한 함수 ID를 알린다.
    const failedFunctions: string[] = []
    for (const spec of selectBuildSpecs(templateText)) {
      if (!(await deps.verifyBuild(spec)).ok) failedFunctions.push(spec.logicalId)
    }
    if (failedFunctions.length > 0) {
      return fail('verify-build', 'BUILD_VERIFICATION_FAILED', ...failedFunctions.map((id) => `빌드 산출물 검증 실패: ${id}`))
    }

    // 5. AWS 계정 사전 검사와 배포된 스택 조회
    mark('account-checks')
    const account = await runAccountChecks(createAwsCliAccountPort(deps.awsRunner), {
      reportReservedConcurrency: requestedConcurrency === '' ? undefined : requestedConcurrency,
    })
    for (const notice of account.notices) deps.log?.(notice)
    if (!account.ok) return fail('account-checks', 'ACCOUNT_CHECKS_FAILED', ...account.failures.map((f) => f.message))
    // 요청한 예약 동시성을 적용하지 못하면(용량 부족, 한도 확인 불가) 예약 없이 배포하지 않고 중단한다.
    if (requestedConcurrency !== '' && account.reportReservedConcurrency !== requestedConcurrency) {
      return fail('account-checks', 'RESERVED_CONCURRENCY_UNAVAILABLE')
    }

    mark('stack-lookup')
    const stack = await lookupDeployedModel(deps.awsRunner, stackName)
    if (stack.kind === 'unknown') return fail('stack-lookup', 'STACK_LOOKUP_FAILED')
    // 스택이 없다는 것이 명확할 때만 첫 배포(deployedModelId 없음)로 본다.
    const deployedModelId = stack.kind === 'found' ? stack.modelId : null

    // 6. Model_Verification. 증거는 이번 runId로 쓰인다.
    mark('model-verification')
    const verification = await runModelVerification(
      {
        env: deps.env,
        templateText,
        skipSmoke: options.skipSmoke,
        deployedModelId,
        runId,
        resolvedModel: model,
        now: deps.now,
      },
      { createPorts: deps.createPorts, store: deps.store, newRunId: deps.newRunId },
    )
    if (!verification.ok) return fail('model-verification', 'MODEL_VERIFICATION_FAILED', ...verification.messages)

    // 7. sam deploy 직전: 계정 ID를 다시 조회하고 증거를 확인한다. 이 사이에 다른 단계를 두지 않는다.
    mark('recheck-account')
    let accountId: string
    try {
      accountId = await readCallerAccountId(deps.awsRunner)
    } catch {
      return fail('recheck-account', 'ACCOUNT_RECHECK_FAILED')
    }

    mark('check-evidence')
    const text = deps.store.read()
    let raw: unknown = null
    if (text !== null) {
      try {
        raw = JSON.parse(text)
      } catch {
        raw = {}
      }
    }
    const check = checkEvidence(raw, {
      runId,
      modelId: model.modelId,
      accountId,
      smoke: decideSmoke(deployedModelId, model.modelId, options.skipSmoke),
      now: deps.now(),
    })
    if (!check.ok) return fail('check-evidence', 'EVIDENCE_REJECTED', ...check.reasons.map((reason) => EVIDENCE_MESSAGES[reason]))

    // 8. 모든 조건을 통과했다. 검증한 모델 ID를 그대로 배포 파라미터로 넘긴다.
    mark('sam-deploy')
    deployAttempted = true
    const overrides = buildParameterOverrides({
      modelId: model.modelId,
      alertEmail,
      origins: local.origins,
      reportReservedConcurrency: account.reportReservedConcurrency,
    })
    if (!(await deps.runSam(samDeployArgs(stackName, overrides), samOptions)).ok) {
      return fail('sam-deploy', 'SAM_DEPLOY_FAILED')
    }
  }
}

// ---------------------------------------------------------------------------
// 실제 어댑터
// ---------------------------------------------------------------------------

type PathApi = typeof path.win32

const pathApiFor = (platform: string): PathApi => (platform === 'win32' ? path.win32 : path.posix)

function pathEntries(env: Env, platform: string): string[] {
  const key = Object.keys(env).find((k) => k.toLowerCase() === 'path')
  const value = key === undefined ? undefined : env[key]
  return (value ?? '').split(platform === 'win32' ? ';' : ':').filter((entry) => entry !== '')
}

/** PATH에서 실행 파일을 찾는다. */
export function findOnPath(name: string, env: Env, exists: (file: string) => boolean, platform: string): string | null {
  const p = pathApiFor(platform)
  const extensions = platform === 'win32' ? ['.exe', '.cmd', '.bat', '.com'] : ['']
  for (const dir of pathEntries(env, platform)) {
    for (const ext of extensions) {
      const candidate = p.join(dir, `${name}${ext}`)
      if (exists(candidate)) return candidate
    }
  }
  return null
}

export type SamLauncher = { file: string; prefixArgs: string[] }

/**
 * SAM CLI 실행 방법을 찾는다. Windows의 `sam.cmd`는 쉘 없이 실행할 수 없으므로(쉘을 쓰면 인자가 쉘 해석을 거친다)
 * 설치 폴더의 `runtime/python.exe -m samcli`를 직접 실행한다. `sam.exe`나 POSIX의 `sam`은 그대로 쓴다.
 */
export function resolveSamLauncher(env: Env, exists: (file: string) => boolean, platform: string): SamLauncher | null {
  const p = pathApiFor(platform)
  for (const dir of pathEntries(env, platform)) {
    if (platform === 'win32') {
      if (exists(p.join(dir, 'sam.exe'))) return { file: p.join(dir, 'sam.exe'), prefixArgs: [] }
      if (exists(p.join(dir, 'sam.cmd'))) {
        const python = p.join(dir, '..', 'runtime', 'python.exe')
        if (exists(python)) return { file: python, prefixArgs: ['-m', 'samcli'] }
      }
    } else if (exists(p.join(dir, 'sam'))) {
      return { file: p.join(dir, 'sam'), prefixArgs: [] }
    }
  }
  return null
}

const SAM_TIMEOUT_MS = 30 * 60 * 1000

/** SAM 실행기. 표준 출력과 오류 출력은 읽지 않는다(원본 출력이 이 도구의 출력에 섞이지 않는다). */
export function createSamRunner(launcher: SamLauncher | null): SamRunner {
  return (args, options) =>
    new Promise((resolve) => {
      if (launcher === null) {
        resolve({ ok: false })
        return
      }
      const child = spawn(launcher.file, [...launcher.prefixArgs, ...args], {
        cwd: options.cwd,
        env: options.env,
        stdio: 'ignore',
        windowsHide: true,
      })
      const timer = setTimeout(() => child.kill(), SAM_TIMEOUT_MS)
      child.on('error', () => {
        clearTimeout(timer)
        resolve({ ok: false })
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        resolve({ ok: code === 0 })
      })
    })
}

export function createRealDeps(backendDir: string, env: Env): DeployDeps {
  const readText = (relativePath: string): string | null => {
    try {
      return readFileSync(join(backendDir, relativePath), 'utf8')
    } catch {
      return null
    }
  }
  const platform = process.platform
  const launcher = resolveSamLauncher(env, existsSync, platform)
  return {
    backendDir,
    env,
    readText,
    getBranch: () => {
      try {
        return execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
          cwd: backendDir,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
        }).trim()
      } catch {
        return null
      }
    },
    fileExists: (relativePath) => existsSync(join(backendDir, relativePath)),
    commandExists: (name) => (name === 'sam' ? launcher !== null : findOnPath(name, env, existsSync, platform) !== null),
    awsRunner: execCommandRunner,
    runSam: createSamRunner(launcher),
    verifyBuild: (spec) =>
      verifyBuild(
        { buildDir: join(backendDir, buildDirRelative(spec.logicalId)), templateText: readText('template.yaml') ?? '', spec },
        createNodeVerifyBuildDeps(),
      ),
    createPorts: () => createSdkPorts(execCommandRunner),
    store: createFileEvidenceStore(join(backendDir, EVIDENCE_RELATIVE_PATH)),
    now: Date.now,
    log: (line) => process.stdout.write(`${line}\n`),
  }
}

// ---------------------------------------------------------------------------
// 명령줄 진입점. 실제 배포를 시작하므로 테스트에서는 호출하지 않는다.
// ---------------------------------------------------------------------------

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))

function isMainModule(): boolean {
  const entry = process.argv[1]
  return entry !== undefined && /^deploy\.(?:mjs|js|ts)$/.test(basename(entry))
}

export async function main(argv: readonly string[]): Promise<number> {
  const args = parseVerifyArgs(argv)
  if (!args.ok) {
    process.stdout.write(`deploy: 실패\n${args.message}\n`)
    return 1
  }
  const result = await deploy({ skipSmoke: args.skipSmoke }, createRealDeps(join(SCRIPT_DIR, '..'), process.env))
  const lines = [
    result.ok ? 'deploy: 완료' : `deploy: 실패 (단계: ${result.failedStep})`,
    ...result.messages.map((message) => `- ${message}`),
  ]
  process.stdout.write(`${lines.join('\n')}\n`)
  return result.exitCode
}

if (isMainModule()) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    () => {
      process.stdout.write('deploy: 실패 (예기치 않은 오류)\n')
      process.exit(1)
    },
  )
}
