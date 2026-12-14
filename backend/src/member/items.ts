import type { ConsentKind, ConsentRecord } from '../../shared/memberConsent'
import type { JobStatus, JobType } from './recordStore'
import type { RecordKind } from '../../shared/memberContract'
import type { RecordByKind } from '../../shared/memberRecords'
import { PENDING_PK, SK, consentSk, userPk } from './keys'

/**
 * 항목 매퍼 (design 4.3). 저장 항목의 모양을 만드는 순수 함수만 둔다. DynamoDB 호출은 하지 않는다.
 * 공통 필드는 `pk`, `sk`, `schemaVersion`(1), `createdAt`, `expiresAt`(정책이 값을 정한 경우만)이다.
 */

export const SCHEMA_VERSION = 1

export type ConsentSlot = ConsentRecord

export type MetaItem = {
  pk: string
  sk: 'META'
  schemaVersion: number
  createdAt: string
  state: 'ACTIVE' | 'DELETING'
  storage: ConsentSlot
  analysis: ConsentSlot
  rev: number
  purges: Record<string, MetaPurgeEntry>
  deleteRequestedAt?: string
  deleteJobId?: string
}

/** `META.purges.<scopeKey>`의 값 (design 4.3.1) */
export type MetaPurgeEntry = {
  jobId: string
  kind: RecordKind | 'all'
  from: string | null
  to: string | null
  cutoff: string
  requestedAt: string
}

export const EMPTY_CONSENT: ConsentSlot = { granted: false, textVersion: null, changedAt: null }

/** 계정 메타. `META`에는 `expiresAt`을 두지 않는다 (TTL 없음). 이메일은 저장하지 않는다. */
export function buildMetaItem(sub: string, createdAt: string, state: 'ACTIVE' | 'DELETING' = 'ACTIVE'): MetaItem {
  return {
    pk: userPk(sub),
    sk: SK.meta,
    schemaVersion: SCHEMA_VERSION,
    createdAt,
    state,
    storage: { ...EMPTY_CONSENT },
    analysis: { ...EMPTY_CONSENT },
    rev: 0,
    purges: {},
  }
}

/** 메타가 없는 계정의 삭제 요청이 만드는 최소 `DELETING` 항목 (design 4.3.1) */
export function buildDeletingMetaItem(sub: string, requestedAt: string, deleteJobId: string): MetaItem {
  return { ...buildMetaItem(sub, requestedAt, 'DELETING'), deleteRequestedAt: requestedAt, deleteJobId }
}

export type TombItem = {
  pk: string
  sk: 'TOMB'
  schemaVersion: number
  deletedAt: string
  expiresAt: number
}

/** 삭제 표식. 허용된 필드 외에는 쓰지 않는다 (design 4.3.1-A). */
export function buildTombItem(sub: string, deletedAt: string, expiresAtSec: number): TombItem {
  return { pk: userPk(sub), sk: SK.tomb, schemaVersion: SCHEMA_VERSION, deletedAt, expiresAt: expiresAtSec }
}

export type ConsentHistoryItem = {
  pk: string
  sk: string
  schemaVersion: number
  kind: ConsentKind
  granted: boolean
  textVersion: string
  changedAt: string
  /** 본인 요청으로만 바뀐다 (요구사항 3.13). 사용자 입력 내용은 담지 않는다 */
  source: 'USER'
}

/** 동의 이력. 추가만 하며 `expiresAt`을 두지 않는다 (design 4.3.2). */
export function buildConsentHistoryItem(
  sub: string,
  change: { kind: ConsentKind; granted: boolean; textVersion: string; changedAt: string },
): ConsentHistoryItem {
  return {
    pk: userPk(sub),
    sk: consentSk(change.changedAt, change.kind),
    schemaVersion: SCHEMA_VERSION,
    kind: change.kind,
    granted: change.granted,
    textVersion: change.textVersion,
    changedAt: change.changedAt,
    source: 'USER',
  }
}

export type RecordStoredItem<K extends RecordKind = RecordKind> = {
  pk: string
  sk: string
  schemaVersion: number
  createdAt: string
  expiresAt?: number
} & RecordByKind[K]

/** 활동 기록 항목. `expiresAt`이 null이면 속성 자체를 만들지 않는다. */
export function buildRecordItem<K extends RecordKind>(
  sub: string,
  sk: string,
  createdAt: string,
  data: RecordByKind[K],
  expiresAt: number | null,
): RecordStoredItem<K> {
  const item = { pk: userPk(sub), sk, schemaVersion: SCHEMA_VERSION, createdAt, ...data } as RecordStoredItem<K>
  if (expiresAt !== null) item.expiresAt = expiresAt
  return item
}

export type PendingItem = {
  pk: 'PENDING'
  sk: string
  schemaVersion: number
  type: JobType
  jobId: string
  status: JobStatus
  requestedAt: string
}

/**
 * 삭제 작업 항목. **`expiresAt`을 만들지 않는다.** TTL이 있으면 끝나지 않은 삭제가 조용히 사라진다 (T-11, design 9.6.2).
 */
export function buildPendingItem(job: { sk: string; type: JobType; jobId: string; requestedAt: string }): PendingItem {
  return {
    pk: PENDING_PK,
    sk: job.sk,
    schemaVersion: SCHEMA_VERSION,
    type: job.type,
    jobId: job.jobId,
    status: 'QUEUED',
    requestedAt: job.requestedAt,
  }
}

export type AccountDeleteJobItem = PendingItem & {
  userId: string
  scope: { kind: 'all'; accountWide: true }
  phase: 'RECORDS'
  resumeSk: null
  processedCount: number
  attempts: number
  consecutiveFailures: number
  nextAttemptAt: number
  createdAt: string
  updatedAt: string
}

/** `ACCOUNT_DELETE` 작업 항목 (design 9.6.2, 9.6.4). `expiresAt`은 만들지 않는다. 바로 실행 가능하다(`nextAttemptAt = 요청 시각`). */
export function buildAccountDeleteJobItem(sub: string, sk: string, jobId: string, requestedAt: string, nextAttemptAtMs: number): AccountDeleteJobItem {
  return {
    ...buildPendingItem({ sk, type: 'ACCOUNT_DELETE', jobId, requestedAt }),
    userId: sub,
    scope: { kind: 'all', accountWide: true },
    phase: 'RECORDS',
    resumeSk: null,
    processedCount: 0,
    attempts: 0,
    consecutiveFailures: 0,
    nextAttemptAt: nextAttemptAtMs,
    createdAt: requestedAt,
    updatedAt: requestedAt,
  }
}

export type PurgeJobItem = PendingItem & {
  userId: string
  scope: { kind: RecordKind | 'all'; from: string | null; to: string | null }
  cutoff: string
  phase: 'SCAN'
  resumeSk: string | null
  processedCount: number
  attempts: number
  consecutiveFailures: number
  /** 다음 실행 가능 시각(에폭 ms) */
  nextAttemptAt: number
  createdAt: string
  updatedAt: string
}

/**
 * `PURGE` 작업 항목 (design 9.6.2). `META.purges.<scopeKey>`와 같은 `jobId`, `cutoff`를 쓴다.
 * `expiresAt`은 만들지 않는다.
 */
export function buildPurgeJobItem(
  sub: string,
  sk: string,
  entry: MetaPurgeEntry,
  nextAttemptAtMs: number,
): PurgeJobItem {
  return {
    ...buildPendingItem({ sk, type: 'PURGE', jobId: entry.jobId, requestedAt: entry.requestedAt }),
    userId: sub,
    scope: { kind: entry.kind, from: entry.from, to: entry.to },
    cutoff: entry.cutoff,
    phase: 'SCAN',
    resumeSk: null,
    processedCount: 0,
    attempts: 0,
    consecutiveFailures: 0,
    nextAttemptAt: nextAttemptAtMs,
    createdAt: entry.requestedAt,
    updatedAt: entry.requestedAt,
  }
}
