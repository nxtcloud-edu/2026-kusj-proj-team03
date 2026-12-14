import { GetCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb'
import type { TransactWriteCommandInput } from '@aws-sdk/lib-dynamodb'
import { SK, userPk } from './keys'

/**
 * 공통 트랜잭션 헬퍼와 취소 사유 해석 (design 3.7.4, 3.7.5).
 * 이 모듈은 클라이언트를 만들지 않는다. 호출자가 `send`만 가진 객체를 넘긴다 (테스트는 가짜를 넘긴다).
 *
 * 안전 판정은 이미 트랜잭션의 조건이 했다. 여기서 META나 TOMB를 다시 읽는 것은 **응답을 고르기 위한 것**이다.
 */

export type TransactItem = NonNullable<TransactWriteCommandInput['TransactItems']>[number]

/** `send`만 요구하는 DocumentClient 최소 모양 */
export type DocClientLike = {
  send(command: unknown): Promise<unknown>
}

export type CancellationReason = {
  Code?: string
  Message?: string
  Item?: Record<string, unknown>
}

export type TransactOutcome =
  | { ok: true }
  | { ok: false; reason: 'CANCELED'; reasons: CancellationReason[] }
  /** `TransactionConflict`가 재시도 횟수만큼 이어졌다. 호출자는 `409 CONFLICT`(재시도 가능)로 응답한다. */
  | { ok: false; reason: 'CONFLICT' }

export type TransactOptions = {
  /** 전체 시도 횟수. 기본 3 (최초 1회 + 재시도 2회, design 3.7.2) */
  maxAttempts?: number
  sleep?: (ms: number) => Promise<void>
  /** 0 이상 1 미만. 지터 계산용 */
  random?: () => number
}

export const DEFAULT_MAX_ATTEMPTS = 3
const BASE_BACKOFF_MS = 25

function namedError(name: string): Error {
  // 원본 message, stack, 요청 내용을 옮기지 않는다. 이름만 남긴다 (design 9.4).
  const error = new Error(name)
  error.name = name
  return error
}

function errorName(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    const name = (error as { name?: unknown }).name
    if (typeof name === 'string' && name.length > 0 && name.length <= 80) return name
  }
  return 'UnknownError'
}

// ---- 속성값 변환 ----
// 취소 사유의 `Item`은 SDK 버전에 따라 일반 객체이거나 AttributeValue 모양이다. 둘 다 받는다.

function fromAttributeValue(av: unknown): unknown {
  if (typeof av !== 'object' || av === null) return av
  const o = av as Record<string, unknown>
  if ('S' in o) return o.S
  if ('N' in o) return Number(o.N)
  if ('BOOL' in o) return o.BOOL
  if ('NULL' in o) return null
  if ('L' in o && Array.isArray(o.L)) return o.L.map(fromAttributeValue)
  if ('M' in o && typeof o.M === 'object' && o.M !== null) {
    return Object.fromEntries(Object.entries(o.M).map(([k, v]) => [k, fromAttributeValue(v)]))
  }
  return av
}

function looksMarshalled(item: Record<string, unknown>): boolean {
  const sk = item.sk
  return typeof sk === 'object' && sk !== null && 'S' in sk
}

export function normalizeReasonItem(item: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (item === undefined || item === null || Object.keys(item).length === 0) return undefined
  if (!looksMarshalled(item)) return item
  return Object.fromEntries(Object.entries(item).map(([k, v]) => [k, fromAttributeValue(v)]))
}

function readReasons(error: unknown): CancellationReason[] {
  const raw = (error as { CancellationReasons?: unknown }).CancellationReasons
  if (!Array.isArray(raw)) return []
  return raw.map((r) => {
    const reason = (r ?? {}) as CancellationReason
    return { Code: reason.Code, Message: undefined, Item: normalizeReasonItem(reason.Item) }
  })
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/**
 * `TransactWriteItems`를 보낸다. `TransactionConflict`만 지터를 두고 다시 시도한다.
 * 조건 실패가 섞인 취소는 다시 시도해도 같은 결과이므로 바로 돌려준다.
 * 취소가 아닌 오류는 이름만 가진 새 오류로 던진다 (호출자는 `500 INTERNAL`로 응답한다).
 */
export async function transactWrite(
  client: DocClientLike,
  items: TransactItem[],
  options: TransactOptions = {},
): Promise<TransactOutcome> {
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS
  const sleep = options.sleep ?? defaultSleep
  const random = options.random ?? Math.random

  for (let attempt = 1; ; attempt++) {
    try {
      await client.send(new TransactWriteCommand({ TransactItems: items }))
      return { ok: true }
    } catch (error) {
      if (errorName(error) !== 'TransactionCanceledException') throw namedError(errorName(error))
      const reasons = readReasons(error)
      const hasConditionFailure = reasons.some((r) => r.Code === 'ConditionalCheckFailed')
      const hasConflict = reasons.some((r) => r.Code === 'TransactionConflict')
      if (hasConditionFailure || !hasConflict) return { ok: false, reason: 'CANCELED', reasons }
      if (attempt >= maxAttempts) return { ok: false, reason: 'CONFLICT' }
      await sleep(Math.floor(BASE_BACKOFF_MS * attempt * (1 + random())))
    }
  }
}

// ---- META 조건 실패에서 응답 고르기 (3.7.5) ----

export type MetaGuard = 'WRITE_GUARD' | 'ACTIVE_GUARD'

export type MetaFailureResponse =
  | { kind: 'ACCOUNT_DELETING' }
  | { kind: 'CONSENT_REQUIRED'; missing: ['storage'] }
  | { kind: 'UNAUTHORIZED' }
  /** `META`와 `TOMB`가 모두 없고 호출이 `deleteRecord`이다. 지울 기록이 없으므로 `204` */
  | { kind: 'NOTHING_TO_DELETE' }
  /** 조건은 실패했는데 현재 값은 조건을 만족한다(그 사이에 바뀌었다). 호출자는 `409 CONFLICT` */
  | { kind: 'CONFLICT' }

export type MetaFailureInput = {
  sub: string
  guard: MetaGuard
  /** `WRITE_GUARD`의 `IN` 목록과 같은 값. 최소 버전 이상인 알려진 저장 동의 문구 버전 */
  allowedStorageVersions: readonly string[]
}

/** 현재 `META` 값에서 응답을 고른다. 순수 함수이며 `META`가 있을 때만 쓴다. */
export function classifyMetaItem(
  metaItem: Record<string, unknown>,
  guard: MetaGuard,
  allowedStorageVersions: readonly string[],
): MetaFailureResponse {
  if (metaItem.state === 'DELETING') return { kind: 'ACCOUNT_DELETING' }
  if (metaItem.state === 'ACTIVE' && guard === 'WRITE_GUARD') {
    const storage = (metaItem.storage ?? {}) as { granted?: unknown; textVersion?: unknown }
    const ok =
      storage.granted === true &&
      typeof storage.textVersion === 'string' &&
      allowedStorageVersions.includes(storage.textVersion)
    if (!ok) return { kind: 'CONSENT_REQUIRED', missing: ['storage'] }
  }
  return { kind: 'CONFLICT' }
}

async function getConsistent(client: DocClientLike, tableName: string, pk: string, sk: string) {
  const out = (await client.send(
    new GetCommand({ TableName: tableName, Key: { pk, sk }, ConsistentRead: true }),
  )) as { Item?: Record<string, unknown> }
  return normalizeReasonItem(out.Item)
}

/**
 * `META` ConditionCheck가 실패했을 때 응답을 고른다.
 * 취소 사유에 현재 값(`ReturnValuesOnConditionCheckFailure: ALL_OLD`)이 있으면 그 값을 쓰고,
 * 없으면 `META`를 `ConsistentRead`로 다시 읽는다. 그래도 없으면 `TOMB`를 읽는다.
 * 이 읽기는 응답 선택용이며 안전 판정에 쓰이지 않는다.
 */
export async function resolveMetaFailure(
  client: DocClientLike,
  tableName: string,
  reason: CancellationReason,
  input: MetaFailureInput,
): Promise<MetaFailureResponse> {
  const pk = userPk(input.sub)
  const meta = reason.Item ?? (await getConsistent(client, tableName, pk, SK.meta))
  if (meta !== undefined) return classifyMetaItem(meta, input.guard, input.allowedStorageVersions)

  const tomb = await getConsistent(client, tableName, pk, SK.tomb)
  if (tomb !== undefined) return { kind: 'UNAUTHORIZED' }
  return input.guard === 'ACTIVE_GUARD' ? { kind: 'NOTHING_TO_DELETE' } : { kind: 'CONSENT_REQUIRED', missing: ['storage'] }
}
