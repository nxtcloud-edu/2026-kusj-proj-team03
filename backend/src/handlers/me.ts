import { ERROR_STATUS } from '../../shared/apiContract'
import type { ApiErrorBody } from '../../shared/apiContract'
import type { ConsentPolicy } from '../../shared/memberConsent'
import { RECORD_KINDS } from '../../shared/memberContract'
import type { RecordKind } from '../../shared/memberContract'
import { createMeHandler } from '../member/createMeHandler'
import type { MeConfig, MeEvent, MeHandler, MeResponse, MeStore } from '../member/createMeHandler'
import { createDynamoReadTable } from '../member/dynamoReadTable'
import { DynamoRecordStore, createLazyDocClient } from '../member/dynamoRecordStore'
import type { RetentionPolicy } from '../member/retention'
import { createLogger, errorNameOf } from '../log/logger'
import type { Logger } from '../log/logger'

export type MeHandlerEnv = Readonly<Record<string, string | undefined>>

export type MeHandlerOverrides = {
  logger?: Logger
  now?: () => number
  /** 테스트에서 실제 DynamoDB 대신 다른 저장소를 쓰기 위한 주입 지점이다. */
  createStore?: (config: MeConfig) => MeStore
}

const TEXT_VERSION_PATTERN = /^\d+(\.\d+){0,3}$/
const FALLBACK_ROUTE = 'unknown'

/** 환경 변수 이름. 값은 SAM 템플릿이 넣는다. */
export const MEMBER_ENV = {
  tableName: 'MEMBER_TABLE_NAME',
  minTextVersionStorage: 'MEMBER_MIN_TEXT_VERSION_STORAGE',
  minTextVersionAnalysis: 'MEMBER_MIN_TEXT_VERSION_ANALYSIS',
  /** 서버가 아는 저장 동의 문구 버전 전체(쉼표로 구분). 쓰기 조건의 `IN` 목록은 이 중 최소 버전 이상인 것이다 */
  knownStorageVersions: 'MEMBER_KNOWN_STORAGE_VERSIONS',
} as const

/**
 * 기록 종류별 보존 기간(개월) 환경 변수 이름. 값은 D-04가 정하며 코드에 운영 기본값을 두지 않는다.
 * 하나라도 없거나 양의 정수가 아니면 설정 오류이며 모든 요청이 500 INTERNAL이다.
 */
export const MEMBER_RETENTION_ENV = {
  archetype: 'MEMBER_RETENTION_MONTHS_ARCHETYPE',
  mission: 'MEMBER_RETENTION_MONTHS_MISSION',
  goal: 'MEMBER_RETENTION_MONTHS_GOAL',
  fortune: 'MEMBER_RETENTION_MONTHS_FORTUNE',
} as const satisfies Record<RecordKind, string>

const RETENTION_MONTHS_PATTERN = /^[1-9]\d{0,2}$/

export type MeSettings = {
  config: MeConfig
  policy: ConsentPolicy
  knownStorageVersions: readonly string[]
  retention: RetentionPolicy
}

function loadRetention(env: MeHandlerEnv): RetentionPolicy {
  const months = {} as Record<RecordKind, { months: number }>
  for (const kind of RECORD_KINDS) {
    const raw = env[MEMBER_RETENTION_ENV[kind]]
    if (raw === undefined || !RETENTION_MONTHS_PATTERN.test(raw)) throw new Error('InvalidMemberConfig')
    months[kind] = { months: Number(raw) }
  }
  return months
}

function loadKnownStorageVersions(env: MeHandlerEnv): string[] {
  const raw = env[MEMBER_ENV.knownStorageVersions]
  if (raw === undefined || raw === '') throw new Error('InvalidMemberConfig')
  const versions = raw.split(',')
  if (!versions.every((v) => TEXT_VERSION_PATTERN.test(v))) throw new Error('InvalidMemberConfig')
  return versions
}

export function loadMeSettings(env: MeHandlerEnv): MeSettings {
  const tableName = env[MEMBER_ENV.tableName]
  const storage = env[MEMBER_ENV.minTextVersionStorage]
  const analysis = env[MEMBER_ENV.minTextVersionAnalysis]
  if (!tableName || tableName.trim() === '') throw new Error('InvalidMemberConfig')
  if (!storage || !TEXT_VERSION_PATTERN.test(storage)) throw new Error('InvalidMemberConfig')
  if (!analysis || !TEXT_VERSION_PATTERN.test(analysis)) throw new Error('InvalidMemberConfig')
  return {
    config: { tableName },
    policy: { minimumTextVersion: { storage, analysis } },
    knownStorageVersions: loadKnownStorageVersions(env),
    retention: loadRetention(env),
  }
}

function defaultStore(settings: MeSettings): MeStore {
  const client = createLazyDocClient()
  const writer = new DynamoRecordStore({
    tableName: settings.config.tableName,
    client,
    consentPolicy: settings.policy,
    knownStorageVersions: settings.knownStorageVersions,
    retention: settings.retention,
  })
  return Object.assign(writer, { table: createDynamoReadTable(client, settings.config.tableName) })
}

/**
 * 환경 변수에서 설정을 한 번 읽어 핸들러를 만든다. 모듈 초기화 때 한 번만 호출한다.
 * 설정이 잘못되면 저장소를 만들지 않고 모든 요청에 500 INTERNAL을 반환한다 (`report.ts`와 같은 패턴).
 */
export function createMeFunctionHandler(env: MeHandlerEnv, overrides: MeHandlerOverrides = {}): MeHandler {
  const logger = overrides.logger ?? createLogger()
  const now = overrides.now ?? Date.now

  let settings: MeSettings
  try {
    settings = loadMeSettings(env)
  } catch (error) {
    // 오류 메시지에는 설정 값이 들어 있을 수 있으므로 이름만 기록한다.
    const errorName = errorNameOf(error)
    const body: ApiErrorBody = { error: { code: 'INTERNAL' } }
    return async (event: MeEvent): Promise<MeResponse> => {
      const startedAt = now()
      try {
        logger.request({
          requestId: event?.requestContext?.requestId,
          route: FALLBACK_ROUTE,
          status: ERROR_STATUS.INTERNAL,
          durationMs: now() - startedAt,
          errorCode: 'INTERNAL',
          errorName,
        })
      } catch {
        // 로깅 실패가 응답을 막지 않는다.
      }
      return {
        statusCode: ERROR_STATUS.INTERNAL,
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
        body: JSON.stringify(body),
      }
    }
  }

  const store = overrides.createStore?.(settings.config) ?? defaultStore(settings)
  return createMeHandler({ store, config: settings.config, logger, now, policy: settings.policy })
}

// SAM 템플릿의 Handler 값은 `me.handler`다.
export const handler: MeHandler = createMeFunctionHandler(process.env)
