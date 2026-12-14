import { randomUUID } from 'node:crypto'
import { createLogger, errorNameOf } from '../log/logger'
import type { Logger } from '../log/logger'
import { createCognitoAdmin } from '../member/cognitoAdmin'
import { createDeletionHandler, requireDeletionRunConfig } from '../member/deletionRunner'
import type { DeletionHandler, DeletionRunConfig } from '../member/deletionRunner'
import { DynamoRecordStore, createLazyDocClient } from '../member/dynamoRecordStore'
import { requirePendingJobsConfig } from '../member/pendingJobs'
import type { PendingJobsConfig } from '../member/pendingJobs'
import type { DeletionExecutor } from '../member/recordStore'
import { requirePurgeSliceConfig } from '../member/purgeSlice'
import type { PurgeSliceConfig } from '../member/purgeSlice'

export type DeletionHandlerEnv = Readonly<Record<string, string | undefined>>

export type DeletionHandlerOverrides = {
  logger?: Logger
  now?: () => number
  ownerId?: () => string
  /** 테스트에서 실제 DynamoDB 대신 다른 저장소를 쓰기 위한 주입 지점이다. */
  createStore?: (settings: DeletionSettings) => DeletionExecutor
}

/**
 * 환경 변수 이름. 값은 SAM 템플릿이 넣는다. 수치의 운영 값은 D-11이 정하며 코드에 기본값을 두지 않는다.
 * 테이블 이름은 `MeFunction`과 같은 변수를 쓴다.
 */
export const DELETION_ENV = {
  tableName: 'MEMBER_TABLE_NAME',
  /** 한 페이지에서 읽고 지우는 항목 수. 설계 추천값은 약 100 */
  pageSize: 'DELETION_PAGE_SIZE',
  /** 임대 시간(ms). 설계 추천값은 함수 제한 시간 + 60초 */
  leaseMs: 'DELETION_LEASE_MS',
  /** 작업 한 건의 슬라이스 시간(ms). 설계 추천값은 60초 */
  sliceMs: 'DELETION_SLICE_MS',
  /** 한 호출 전체의 시간 예산(ms). 설계 추천값은 함수 제한 시간 - 30초 */
  runBudgetMs: 'DELETION_RUN_BUDGET_MS',
  /** 첫 실패 뒤 기다리는 시간(ms) */
  backoffBaseMs: 'DELETION_BACKOFF_BASE_MS',
  /** 백오프 상한(ms) */
  backoffCapMs: 'DELETION_BACKOFF_CAP_MS',
  /** 연속 실패가 이 값 이상이면 `NEEDS_ATTENTION` */
  maxConsecutiveFailures: 'DELETION_MAX_CONSECUTIVE_FAILURES',
  /** 액세스 토큰과 ID 토큰의 최대 유효 시간(ms). 사용자 풀 설정과 같은 값이다 (D-01). 계정 삭제 작업에 필요하다 */
  tokenMaxValidityMs: 'TOKEN_MAX_VALIDITY_MS',
  /** TOMB 유지 여유(ms) (D-11). 계정 삭제 작업에 필요하다. 0 이상 */
  tombMarginMs: 'TOMB_MARGIN_MS',
  /** 계정 삭제가 AdminDeleteUser를 보낼 사용자 풀 ID. 계정 삭제 작업에 필요하다 */
  userPoolId: 'COGNITO_USER_POOL_ID',
} as const

export type DeletionSettings = {
  tableName: string
  run: DeletionRunConfig
  purge: PurgeSliceConfig
  pendingJobs: PendingJobsConfig
  /** 없으면 계정 삭제 작업이 CognitoNotConfigured로 실패한다. 다른 작업은 영향이 없다 */
  userPoolId?: string
}

const INT_PATTERN = /^[1-9]\d{0,14}$/
const NON_NEGATIVE_INT_PATTERN = /^(0|[1-9]\d{0,14})$/

/** TOKEN_MAX_VALIDITY_MS와 TOMB_MARGIN_MS는 둘이 함께 있거나 둘 다 없어야 한다. */
function tombSettings(env: DeletionHandlerEnv): Pick<DeletionRunConfig, 'tokenMaxValidityMs' | 'tombMarginMs'> {
  const validity = env[DELETION_ENV.tokenMaxValidityMs]
  const margin = env[DELETION_ENV.tombMarginMs]
  if (validity === undefined && margin === undefined) return {}
  if (validity === undefined || margin === undefined || !INT_PATTERN.test(validity) || !NON_NEGATIVE_INT_PATTERN.test(margin)) {
    throw new Error('InvalidDeletionConfig')
  }
  return { tokenMaxValidityMs: Number(validity), tombMarginMs: Number(margin) }
}

function positiveInt(env: DeletionHandlerEnv, name: string): number {
  const raw = env[name]
  if (raw === undefined || !INT_PATTERN.test(raw)) throw new Error('InvalidDeletionConfig')
  return Number(raw)
}

/** 하나라도 없거나 올바르지 않으면 던진다. 오류 메시지에는 값을 담지 않는다. */
function loadDeletionSettings(env: DeletionHandlerEnv): DeletionSettings {
  const tableName = env[DELETION_ENV.tableName]
  if (!tableName || tableName.trim() === '') throw new Error('InvalidDeletionConfig')
  try {
    const leaseMs = positiveInt(env, DELETION_ENV.leaseMs)
    return {
      tableName,
      run: requireDeletionRunConfig({
        sliceMs: positiveInt(env, DELETION_ENV.sliceMs),
        runBudgetMs: positiveInt(env, DELETION_ENV.runBudgetMs),
        leaseMs,
        ...tombSettings(env),
      }),
      purge: requirePurgeSliceConfig({ pageSize: positiveInt(env, DELETION_ENV.pageSize), leaseMs }),
      pendingJobs: requirePendingJobsConfig({
        backoffBaseMs: positiveInt(env, DELETION_ENV.backoffBaseMs),
        backoffCapMs: positiveInt(env, DELETION_ENV.backoffCapMs),
        maxConsecutiveFailures: positiveInt(env, DELETION_ENV.maxConsecutiveFailures),
      }),
      ...(env[DELETION_ENV.userPoolId] ? { userPoolId: env[DELETION_ENV.userPoolId] } : {}),
    }
  } catch {
    throw new Error('InvalidDeletionConfig')
  }
}

function defaultStore(settings: DeletionSettings): DeletionExecutor {
  return new DynamoRecordStore({
    tableName: settings.tableName,
    client: createLazyDocClient(),
    pendingJobs: settings.pendingJobs,
    purge: settings.purge,
    // SDK 클라이언트는 첫 deleteUser 호출에서 만든다
    ...(settings.userPoolId ? { cognito: createCognitoAdmin({ userPoolId: settings.userPoolId }) } : {}),
  })
}

/**
 * 환경 변수에서 설정을 한 번 읽어 핸들러를 만든다. 모듈 초기화 때 한 번만 호출한다.
 * 설정이 잘못되면 저장소를 만들지 않고 모든 호출을 오류로 끝낸다(`me.ts`와 같은 패턴). AWS 클라이언트는 첫 호출에서 만든다.
 * 비동기 호출과 EventBridge 호출은 같은 핸들러다.
 */
export function createDeletionFunctionHandler(env: DeletionHandlerEnv, overrides: DeletionHandlerOverrides = {}): DeletionHandler {
  const logger = overrides.logger ?? createLogger()
  const now = overrides.now ?? Date.now

  let settings: DeletionSettings
  try {
    settings = loadDeletionSettings(env)
  } catch (error) {
    // 오류 메시지에는 설정 값이 들어 있을 수 있으므로 이름만 기록한다.
    const errorName = errorNameOf(error)
    return async (_event, context) => {
      const startedAt = now()
      try {
        logger.request({
          requestId: context?.awsRequestId,
          route: 'deletion',
          status: 500,
          durationMs: now() - startedAt,
          errorCode: 'INTERNAL',
          errorName,
        })
      } catch {
        // 로깅 실패가 실행을 막지 않는다.
      }
      const failure = new Error(errorName)
      failure.name = errorName
      throw failure
    }
  }

  const store = overrides.createStore?.(settings) ?? defaultStore(settings)
  return createDeletionHandler({
    store,
    config: settings.run,
    logger,
    now,
    ownerId: overrides.ownerId ?? randomUUID,
  })
}

// SAM 템플릿의 Handler 값은 `accountDeletion.handler`다.
export const handler: DeletionHandler = createDeletionFunctionHandler(process.env)
