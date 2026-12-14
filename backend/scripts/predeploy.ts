import { isFoundationModelId } from '../shared/modelId'

/**
 * 배포 전 로컬 검사와 계정 검사 (Task 9.2).
 *
 * - 판정 함수는 순수 함수이고, 환경 변수와 파일, git, AWS 호출은 모두 주입받는다.
 * - 이 파일은 AWS SDK를 import하지 않고 실제 명령을 실행하지 않는다. 실제 실행기는 deploy.ts가 넘긴다.
 * - 결과 메시지는 고정 문구다. 환경 변수 값, 이메일, 자격 증명, 오류 메시지를 담지 않는다.
 *
 * Requirements: 1.4, 5.7, 6.1, 6.6, 6.7, 8.4
 */

export const REQUIRED_BRANCH = 'feature/taro'
export const TARGET_REGION = 'us-east-1'
// 예약 동시성은 "미예약 동시성 - 100"까지만 설정할 수 있다(design.md V1).
export const UNRESERVED_CONCURRENCY_FLOOR = 100

export type CheckCode =
  | 'BRANCH_NOT_ALLOWED'
  | 'BRANCH_UNKNOWN'
  | 'REGION_NOT_ALLOWED'
  | 'ORIGIN_EMPTY'
  | 'ORIGIN_WILDCARD'
  | 'ORIGIN_INVALID'
  | 'ALERT_EMAIL_MISSING'
  | 'ALERT_EMAIL_INVALID'
  | 'MODEL_ID_INVALID'
  | 'RESERVED_CONCURRENCY_INVALID'
  | 'FILE_MISSING'
  | 'TOOL_MISSING'
  | 'INVOCATION_LOGGING_ENABLED'
  | 'INVOCATION_LOGGING_UNKNOWN'
  | 'INVOCATION_LOGGING_CHECK_FAILED'

export type CheckFailure = { code: CheckCode; message: string }

export type CheckResult = {
  ok: boolean
  failures: CheckFailure[]
  notices: string[]
}

const fail = (code: CheckCode, message: string): CheckFailure => ({ code, message })

// ---------------------------------------------------------------------------
// 순수 판정 함수
// ---------------------------------------------------------------------------

/** 현재 브랜치가 feature/taro가 아니면 거부한다(요구사항 1.4). */
export function branchGuard(branch: string | null | undefined): CheckFailure | null {
  if (typeof branch !== 'string' || branch.trim() === '') {
    return fail('BRANCH_UNKNOWN', '현재 Git 브랜치를 확인할 수 없습니다. 배포하지 않습니다.')
  }
  if (branch.trim() !== REQUIRED_BRANCH) {
    return fail('BRANCH_NOT_ALLOWED', `배포는 ${REQUIRED_BRANCH} 브랜치에서만 할 수 있습니다.`)
  }
  return null
}

export type Env = Readonly<Record<string, string | undefined>>

/** AWS_REGION과 AWS_DEFAULT_REGION이 설정되어 있으면 us-east-1이어야 한다. 값은 출력하지 않는다. */
export function checkRegionEnv(env: Env): CheckFailure[] {
  const failures: CheckFailure[] = []
  for (const name of ['AWS_REGION', 'AWS_DEFAULT_REGION']) {
    const value = env[name]
    if (value !== undefined && value !== '' && value.trim() !== TARGET_REGION) {
      failures.push(fail('REGION_NOT_ALLOWED', `${name}이(가) ${TARGET_REGION}이(가) 아닙니다.`))
    }
  }
  return failures
}

const LOCALHOST_ORIGIN = /^http:\/\/localhost:([0-9]{1,5})$/

/** 출처 하나를 검사한다. 허용이면 null, 아니면 이유 코드를 돌려준다. */
export function originProblem(origin: string): 'ORIGIN_WILDCARD' | 'ORIGIN_INVALID' | null {
  if (origin.includes('*')) return 'ORIGIN_WILDCARD'
  const local = LOCALHOST_ORIGIN.exec(origin)
  if (local) {
    const port = Number(local[1])
    return port >= 1 && port <= 65535 ? null : 'ORIGIN_INVALID'
  }
  if (!origin.startsWith('https://')) return 'ORIGIN_INVALID'
  // 공백, 사용자 정보, 경로, 질의, 해시, 끝 슬래시가 없고 URL 정규형과 같아야 한다.
  if (/\s/.test(origin)) return 'ORIGIN_INVALID'
  let url: URL
  try {
    url = new URL(origin)
  } catch {
    return 'ORIGIN_INVALID'
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return 'ORIGIN_INVALID'
  if (url.origin !== origin) return 'ORIGIN_INVALID'
  return null
}

export type OriginsResult = { origins: string[]; failures: CheckFailure[] }

/**
 * ARCANA_ALLOWED_ORIGINS(쉼표로 구분)를 검사한다. 설정하지 않으면 템플릿 기본값을 쓰므로 빈 목록과 오류 없음을 돌려준다.
 * 오류 메시지에는 입력 값 대신 항목 번호만 담는다.
 */
export function checkAllowedOrigins(raw: string | undefined): OriginsResult {
  if (raw === undefined) return { origins: [], failures: [] }
  const failures: CheckFailure[] = []
  const origins: string[] = []
  const entries = raw.split(',').map((entry) => entry.trim())
  entries.forEach((entry, index) => {
    const position = index + 1
    if (entry === '') {
      failures.push(fail('ORIGIN_EMPTY', `허용 출처 ${position}번 항목이 비어 있습니다.`))
      return
    }
    const problem = originProblem(entry)
    if (problem === 'ORIGIN_WILDCARD') {
      failures.push(fail(problem, `허용 출처 ${position}번 항목에 와일드카드(*)를 쓸 수 없습니다.`))
    } else if (problem === 'ORIGIN_INVALID') {
      failures.push(
        fail(
          problem,
          `허용 출처 ${position}번 항목은 http://localhost:<포트> 이거나 경로와 끝 슬래시가 없는 https:// 주소여야 합니다.`,
        ),
      )
    } else {
      origins.push(entry)
    }
  })
  return { origins, failures }
}

const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

/** 경보 이메일은 필수다. 값은 출력하지 않는다. */
export function checkAlertEmail(raw: string | undefined): CheckFailure | null {
  if (raw === undefined || raw.trim() === '') {
    return fail('ALERT_EMAIL_MISSING', '필수 환경 변수 ARCANA_ALERT_EMAIL이 설정되어 있지 않습니다.')
  }
  if (!EMAIL_PATTERN.test(raw.trim())) {
    return fail('ALERT_EMAIL_INVALID', 'ARCANA_ALERT_EMAIL 형식이 올바르지 않습니다.')
  }
  return null
}

/** ARCANA_MODEL_ID가 설정되어 있으면 공유 검증 함수로 확인한다. 설정하지 않으면 템플릿 기본값을 쓴다. */
export function checkModelIdEnv(raw: string | undefined): CheckFailure | null {
  if (raw === undefined) return null
  if (!isFoundationModelId(raw.trim())) {
    return fail('MODEL_ID_INVALID', 'ARCANA_MODEL_ID가 직접 호출 Foundation Model ID 형식이 아닙니다.')
  }
  return null
}

// ---------------------------------------------------------------------------
// 모델 호출 로깅 판정 (요구사항 5.7)
// ---------------------------------------------------------------------------

const DELIVERY_FLAGS = [
  'textDataDeliveryEnabled',
  'imageDataDeliveryEnabled',
  'embeddingDataDeliveryEnabled',
  'videoDataDeliveryEnabled',
  'audioDataDeliveryEnabled',
] as const

// loggingConfig가 가질 수 있는 것으로 알려진 키. 이 밖의 키만 있으면 구조를 알 수 없는 것으로 본다.
const KNOWN_LOGGING_KEYS = new Set<string>(['cloudWatchConfig', 's3Config', ...DELIVERY_FLAGS])

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * `get-model-invocation-logging-configuration` 응답을 판정한다.
 *
 * - `on`: 다음 중 하나라도 있으면 켜진 것이다.
 *   `loggingConfig.cloudWatchConfig`(그 안의 `largeDataDeliveryS3Config` 포함), `loggingConfig.s3Config`,
 *   전달 플래그(text, image, embedding, video, audio) 중 `true`
 * - `off`: 설정이 한 번도 만들어지지 않았을 때의 응답(`{}`)이거나, 전달 대상이 없고 모든 플래그가 `false`인 경우
 * - `unknown`: 응답이 객체가 아니거나, `loggingConfig`의 모양이나 플래그 값 형식을 알 수 없는 경우.
 *   알 수 없으면 꺼져 있다고 추정하지 않고 호출자가 실패로 처리한다.
 */
export function evaluateInvocationLogging(response: unknown): 'off' | 'on' | 'unknown' {
  if (!isPlainObject(response)) return 'unknown'
  const config = response.loggingConfig
  if (config === undefined || config === null) return 'off'
  if (!isPlainObject(config)) return 'unknown'

  // 전달 대상이 하나라도 있으면 값의 모양과 관계없이 켜진 것으로 본다.
  // cloudWatchConfig 안의 largeDataDeliveryS3Config도 cloudWatchConfig가 있으면 함께 걸린다.
  if (config.cloudWatchConfig != null || config.s3Config != null) return 'on'

  let unrecognized = false
  for (const flag of DELIVERY_FLAGS) {
    const value = config[flag]
    if (value === true) return 'on'
    if (value !== undefined && value !== false) unrecognized = true
  }
  if (unrecognized) return 'unknown'
  if (Object.keys(config).some((key) => !KNOWN_LOGGING_KEYS.has(key))) return 'unknown'
  return 'off'
}

// ---------------------------------------------------------------------------
// 예약 동시성 판정 (요구사항 8.4, design.md V1)
// ---------------------------------------------------------------------------

export type LambdaAccountSettings = {
  ConcurrentExecutions?: number
  UnreservedConcurrentExecutions?: number
}

/**
 * 요청한 예약 동시성 값. SAM 파라미터 `ReportReservedConcurrency`에 넣으려는 값과 같은 형식이다.
 * `undefined` 또는 빈 문자열은 "예약하지 않음", `'0'`은 비상 차단, 1 이상의 정수 문자열은 해당 값 요청이다.
 * 값을 어디서 가져오는지(CLI 인자, 설정 등)는 호출자(deploy.ts, Task 9.5)가 정한다. 이 파일은 환경 변수를 읽지 않는다.
 */
export type ReportReservedConcurrencyRequest = string | undefined

export type ConcurrencyDecision = {
  /** `ReportReservedConcurrency` 배포 파라미터에 그대로 넘길 값. 빈 문자열이면 설정하지 않는다. */
  parameter: string
  notices: string[]
  failures: CheckFailure[]
}

/**
 * 요청한 예약 동시성을 계정 한도에서 적용할 수 있는지 판단한다.
 * 적용할 수 없거나 한도를 알 수 없으면 파라미터를 비우고 안내를 남긴다(배포를 막지 않는다).
 * 0은 비상 차단 값이라 한도와 관계없이 그대로 쓴다.
 */
export function decideReservedConcurrency(
  requested: ReportReservedConcurrencyRequest,
  settings: LambdaAccountSettings | null,
): ConcurrencyDecision {
  if (requested === undefined || requested.trim() === '') {
    return {
      parameter: '',
      notices: ['예약 동시성을 요청하지 않아 설정하지 않습니다. API 스로틀링이 호출률을 제한합니다.'],
      failures: [],
    }
  }
  const text = requested.trim()
  if (!/^[0-9]+$/.test(text)) {
    return {
      parameter: '',
      notices: [],
      failures: [fail('RESERVED_CONCURRENCY_INVALID', '요청한 예약 동시성은 0 이상의 정수여야 합니다.')],
    }
  }
  const value = Number(text)
  if (!Number.isSafeInteger(value)) {
    return {
      parameter: '',
      notices: [],
      failures: [fail('RESERVED_CONCURRENCY_INVALID', '요청한 예약 동시성이 너무 큽니다.')],
    }
  }
  if (value === 0) {
    return { parameter: '0', notices: ['예약 동시성 0으로 배포합니다. 모든 요청이 제한됩니다(비상 차단).'], failures: [] }
  }
  const unreserved = settings?.UnreservedConcurrentExecutions
  if (typeof unreserved !== 'number' || !Number.isFinite(unreserved)) {
    return {
      parameter: '',
      notices: ['계정의 동시성 한도를 확인하지 못해 예약 동시성을 설정하지 않습니다.'],
      failures: [],
    }
  }
  const maxReservable = unreserved - UNRESERVED_CONCURRENCY_FLOOR
  if (value > maxReservable) {
    return {
      parameter: '',
      notices: [
        `계정에서 예약할 수 있는 동시성(${Math.max(0, maxReservable)})을 넘어 예약 동시성을 설정하지 않습니다. ` +
          'API 스로틀링과 비상 차단 절차로 대체하거나 한도 상향을 요청하세요.',
      ],
      failures: [],
    }
  }
  return { parameter: String(value), notices: [], failures: [] }
}

// ---------------------------------------------------------------------------
// 로컬 검사 실행 (주입된 의존성)
// ---------------------------------------------------------------------------

export type LocalDeps = {
  env: Env
  /** `git rev-parse --abbrev-ref HEAD`의 결과. 실패하면 null. */
  getBranch: () => string | null
  /** backend/ 기준 상대 경로의 파일 존재 여부 */
  fileExists: (relativePath: string) => boolean
  /** 실행 파일이 PATH에 있는지 */
  commandExists: (name: string) => boolean
}

export const REQUIRED_FILES = ['template.yaml', 'samconfig.toml'] as const
export const REQUIRED_TOOLS = ['git', 'sam', 'aws'] as const

export type LocalCheckResult = CheckResult & { origins: string[] }

/** 모든 로컬 검사를 실행하고 실패 이유를 한꺼번에 돌려준다. AWS를 호출하지 않는다. */
export function runLocalChecks(deps: LocalDeps): LocalCheckResult {
  const failures: CheckFailure[] = []
  const notices: string[] = []

  const branch = branchGuard(deps.getBranch())
  if (branch) failures.push(branch)

  failures.push(...checkRegionEnv(deps.env))

  const origins = checkAllowedOrigins(deps.env.ARCANA_ALLOWED_ORIGINS)
  failures.push(...origins.failures)
  if (deps.env.ARCANA_ALLOWED_ORIGINS === undefined) {
    notices.push('ARCANA_ALLOWED_ORIGINS가 없어 템플릿 기본값(http://localhost:5173)을 씁니다.')
  }

  const email = checkAlertEmail(deps.env.ARCANA_ALERT_EMAIL)
  if (email) failures.push(email)

  const model = checkModelIdEnv(deps.env.ARCANA_MODEL_ID)
  if (model) failures.push(model)

  for (const file of REQUIRED_FILES) {
    if (!deps.fileExists(file)) failures.push(fail('FILE_MISSING', `필수 파일 ${file}이(가) 없습니다.`))
  }
  for (const tool of REQUIRED_TOOLS) {
    if (!deps.commandExists(tool)) failures.push(fail('TOOL_MISSING', `필수 도구 ${tool}을(를) 찾을 수 없습니다.`))
  }

  return { ok: failures.length === 0, failures, notices, origins: origins.origins }
}

// ---------------------------------------------------------------------------
// 계정 검사 (AWS 호출은 주입)
// ---------------------------------------------------------------------------

export type AccountPort = {
  /** 모델 호출 로깅 설정 응답(JSON을 파싱한 값). 호출이 실패하면 예외를 던진다. */
  getModelInvocationLoggingConfiguration(): Promise<unknown>
  /** Lambda 계정 설정의 AccountLimit. 호출이 실패하면 예외를 던진다. */
  getLambdaAccountLimit(): Promise<LambdaAccountSettings>
}

export type AccountCheckInput = {
  /** 요청한 예약 동시성(SAM `ReportReservedConcurrency` 파라미터에 넣으려는 값) */
  reportReservedConcurrency?: ReportReservedConcurrencyRequest
}

export type AccountCheckResult = CheckResult & {
  /**
   * `sam deploy --parameter-overrides ReportReservedConcurrency=<값>`에 그대로 넘길 값.
   * 빈 문자열이면 파라미터 기본값(미설정)을 쓴다. 9.5의 deploy.ts가 이 값을 전달한다.
   */
  reportReservedConcurrency: string
}

/**
 * 계정 검사: 모델 호출 로깅이 꺼져 있어야 하고, 예약 동시성 적용 가능 여부를 정한다.
 * 호출이 실패하면 로깅 검사는 통과시키지 않는다. 동시성 검사는 적용을 포기하고 안내만 남긴다.
 */
export async function runAccountChecks(
  port: AccountPort,
  input: AccountCheckInput = {},
): Promise<AccountCheckResult> {
  const requestedConcurrency = input.reportReservedConcurrency
  const failures: CheckFailure[] = []
  const notices: string[] = []

  try {
    const verdict = evaluateInvocationLogging(await port.getModelInvocationLoggingConfiguration())
    if (verdict === 'on') {
      failures.push(
        fail('INVOCATION_LOGGING_ENABLED', 'Bedrock 모델 호출 로깅이 켜져 있습니다. 끈 뒤 다시 배포하세요(요구사항 5.7).'),
      )
    } else if (verdict === 'unknown') {
      failures.push(fail('INVOCATION_LOGGING_UNKNOWN', '모델 호출 로깅 설정 응답을 해석하지 못했습니다.'))
    }
  } catch {
    failures.push(
      fail('INVOCATION_LOGGING_CHECK_FAILED', '모델 호출 로깅 설정을 조회하지 못했습니다. 권한과 자격 증명을 확인하세요.'),
    )
  }

  let settings: LambdaAccountSettings | null = null
  const wantsReservation =
    requestedConcurrency !== undefined && /^[1-9][0-9]*$/.test(requestedConcurrency.trim())
  if (wantsReservation) {
    try {
      settings = await port.getLambdaAccountLimit()
    } catch {
      settings = null
    }
  }
  const decision = decideReservedConcurrency(requestedConcurrency, settings)
  failures.push(...decision.failures)
  notices.push(...decision.notices)

  return { ok: failures.length === 0, failures, notices, reportReservedConcurrency: decision.parameter }
}

// ---------------------------------------------------------------------------
// AWS CLI 어댑터 (실행기는 주입)
// ---------------------------------------------------------------------------

export type CommandRunner = (file: string, args: string[]) => Promise<{ stdout: string }>

const jsonArgs = ['--region', TARGET_REGION, '--output', 'json']

/** 실행기 오류와 출력 해석 오류는 고정 이름만 가진 새 오류로 바꾼다. 원본 출력, stderr, 오류 메시지를 담지 않는다. */
async function runCli(run: CommandRunner, args: string[]): Promise<string> {
  try {
    const { stdout } = await run('aws', args)
    if (typeof stdout !== 'string') throw new Error('AWS_CLI_OUTPUT_INVALID')
    return stdout
  } catch {
    throw new Error('AWS_CLI_FAILED')
  }
}

function parseCliJson(stdout: string): unknown {
  // 빈 출력은 "설정 없음"이 아니라 알 수 없음이다. 꺼짐으로 추정하지 않는다.
  if (stdout.trim() === '') throw new Error('AWS_CLI_OUTPUT_INVALID')
  try {
    return JSON.parse(stdout)
  } catch {
    throw new Error('AWS_CLI_OUTPUT_INVALID')
  }
}

/** CLI 호출 어댑터. 실행기가 실제 `aws`를 부르는 것은 deploy.ts의 책임이다. */
export function createAwsCliAccountPort(run: CommandRunner): AccountPort {
  return {
    async getModelInvocationLoggingConfiguration() {
      const stdout = await runCli(run, ['bedrock', 'get-model-invocation-logging-configuration', ...jsonArgs])
      return parseCliJson(stdout)
    },
    async getLambdaAccountLimit() {
      const stdout = await runCli(run, ['lambda', 'get-account-settings', ...jsonArgs])
      const parsed = parseCliJson(stdout)
      const limit = isPlainObject(parsed) ? parsed.AccountLimit : undefined
      return isPlainObject(limit) ? (limit as LambdaAccountSettings) : {}
    },
  }
}
