import type { ConsentKind, ConsentState } from '../../shared/memberConsent'
import type { CreateBodyByKind, RecordKind } from '../../shared/memberContract'
import type { GoalStatus, MissionFeedbackFelt, MissionStatus, RecordByKind } from '../../shared/memberRecords'
import type { MemberContext } from './auth/context'

/**
 * 저장소 포트 (design 3.6, 3.7, 5.3, 9.6). 타입만 둔다. 구현은 `DynamoRecordStore`(운영)와
 * `InMemoryRecordStore`(테스트)가 맡는다.
 *
 * 포트를 목적별로 나눠 함수마다 필요한 포트만 주입한다. 권한 밖의 호출은 컴파일 단계에서 막힌다.
 * - `MemberReportFunction`, `MeFunction`의 추천 모듈: `PersonalizationReader`만
 * - `AccountDeletionFunction`: `DeletionExecutor`만
 */

// ---- 읽기 모델 ----

export type RecordItem = {
  [K in RecordKind]: { kind: K; id: string; createdAt: string; data: RecordByKind[K] }
}[RecordKind]

export type OwnerListQuery = {
  kind: RecordKind | 'all'
  from?: string
  to?: string
  limit: number
  cursor?: string | null
}

export type PersonalizationQuery = {
  kinds?: readonly RecordKind[]
  from?: string
  to?: string
}

declare const verifiedBrand: unique symbol

/**
 * 동의 검증을 통과한 활동 입력. 읽기 구현만 만들 수 있는 브랜드 타입이며,
 * 원본 항목, 목표 제목, 식별자를 담지 않는다 (design 3.6).
 */
export type VerifiedActivityInput = {
  readonly [verifiedBrand]: true
  readonly purpose: 'RULE_PERSONALIZATION' | 'AI_ANALYSIS'
  readonly verifiedAt: string
}

// ---- 읽기 포트 ----

/** 본인이 자기 기록을 보는 용도(조회, 내보내기). 동의를 검사하지 않는다. */
export interface OwnerReader {
  listForOwner(ctx: MemberContext, q: OwnerListQuery): Promise<{ items: RecordItem[]; nextCursor: string | null }>
  getForOwner(ctx: MemberContext, kind: RecordKind, id: string): Promise<{ found: true; item: RecordItem } | { found: false }>
}

/** 추천과 AI 입력 용도. 이 함수가 목적별 동의를 직접 검증한다. */
export interface PersonalizationReader {
  listForPersonalization(
    ctx: MemberContext,
    purpose: 'RULE_PERSONALIZATION' | 'AI_ANALYSIS',
    q: PersonalizationQuery,
  ): Promise<{ ok: true; verified: VerifiedActivityInput } | { ok: false; missing: Array<'storage' | 'analysis'> }>
}

// ---- 쓰기 모델 ----

export type PutRecordRequest = {
  [K in RecordKind]: { kind: K; body: CreateBodyByKind[K] }
}[RecordKind]

export type PatchRecordRequest = {
  kind: 'mission' | 'goal'
  id: string
  expectedVersion: number
  patch: { status?: MissionStatus | GoalStatus; feedback?: { felt: MissionFeedbackFelt } }
}

/**
 * `META` 조건이 실패했을 때의 거절 (3.7.5). `UNAUTHORIZED`는 삭제 표식(`TOMB`)이 있다.
 * `CONFLICT`는 트랜잭션 충돌이 재시도 횟수만큼 이어졌거나 원인을 알 수 없다 (`409`, 재시도 가능).
 */
type WriteRefusal = { ok: false; reason: 'CONSENT_REQUIRED' | 'ACCOUNT_DELETING' | 'UNAUTHORIZED' | 'CONFLICT' }

export type PutResult = { ok: true; id: string; created: boolean } | WriteRefusal

export type PatchResult =
  | { ok: true; version: number }
  | { ok: false; reason: 'NOT_FOUND' }
  | { ok: false; reason: 'VERSION_CONFLICT'; currentVersion: number }
  | WriteRefusal

/** 삭제는 멱등이다. 없는 항목도 `ok`다. 거절은 `META` 상태 때문이며 저장 동의는 요구하지 않는다. */
export type DeleteResult = { ok: true } | { ok: false; reason: 'ACCOUNT_DELETING' | 'UNAUTHORIZED' | 'CONFLICT' }

export type PurgeScope = { kind: RecordKind | 'all'; from: string | null; to: string | null }

export type JobType = 'ACCOUNT_DELETE' | 'PURGE'
export type JobStatus = 'QUEUED' | 'RUNNING' | 'FAILED' | 'NEEDS_ATTENTION'

export type JobTicket = { id: string; type: JobType; status: JobStatus; requestedAt: string }

/**
 * `job: null`은 `META`가 없어(첫 동의 전) 지울 기록이 있을 수 없는 경우다. 아무것도 쓰지 않는다.
 * 같은 범위가 진행 중이면 `job`은 기존 작업이다(기준 시각 유지).
 */
export type BeginPurgeResult =
  | { ok: true; job: JobTicket | null }
  /** `PURGE_LIMIT`: 활성 purge가 `MAX_ACTIVE_PURGES` 이상이다. `UNAUTHORIZED`: 삭제 표식(`TOMB`)이 있다 */
  | { ok: false; reason: 'ACCOUNT_DELETING' | 'CONFLICT' | 'UNAUTHORIZED' | 'PURGE_LIMIT' }

/**
 * 계정 삭제 요청. 반복 호출은 같은 작업(`id`)과 현재 상태를 돌려준다. `UNAUTHORIZED`는 삭제 표식(`TOMB`)이 있다.
 * `META`가 없어도 최소 `DELETING` `META`를 만들어 처리한다.
 */
export type RequestDeletionResult = { ok: true; job: JobTicket } | { ok: false; reason: 'UNAUTHORIZED' | 'CONFLICT' }

export type ConsentChange = {
  kind: ConsentKind
  granted: boolean
  textVersion: string
  /** 저장 동의 철회 때만 의미가 있다. `DELETE`이면 purge를 함께 시작한다 */
  existingRecords?: 'KEEP' | 'DELETE'
}

export type ConsentChangeResult =
  | { ok: true; changed: boolean; state: ConsentState; purge?: JobTicket }
  /** `UNAUTHORIZED`: 삭제 표식(`TOMB`)이 있다 (3.7.5). `PURGE_LIMIT`: 활성 purge가 `MAX_ACTIVE_PURGES` 이상이다 */
  | { ok: false; reason: 'ACCOUNT_DELETING' | 'CONFLICT' | 'UNAUTHORIZED' | 'PURGE_LIMIT' }

// ---- 쓰기 포트 ----

/** 모든 메서드는 `META`의 state(와 필요한 동의)를 쓰기와 같은 DynamoDB 요청의 조건으로 확인한다 (3.7.4). */
export interface RecordWriter {
  /** `now`는 서버가 정한 ISO 8601 UTC 시각(밀리초 포함)이며 기록의 `createdAt`이 된다. */
  putRecord(ctx: MemberContext, req: PutRecordRequest, now: string): Promise<PutResult>
  patchRecord(ctx: MemberContext, req: PatchRecordRequest): Promise<PatchResult>
  deleteRecord(ctx: MemberContext, kind: RecordKind, id: string): Promise<DeleteResult>
  beginPurge(ctx: MemberContext, scope: PurgeScope, now: string): Promise<BeginPurgeResult>
  setConsent(ctx: MemberContext, req: ConsentChange, now: string): Promise<ConsentChangeResult>
  requestAccountDeletion(ctx: MemberContext, now: string): Promise<RequestDeletionResult>
}

// ---- 삭제 작업 실행자 ----

export type PendingJob = {
  type: JobType
  /** `ACCOUNT_DELETE#<sub>` 또는 `PURGE#<sub>#<scopeKey>` */
  sk: string
  jobId: string
  status: JobStatus
  requestedAt: string
  leaseOwner?: string
  leaseUntilMs?: number
  failureCount?: number
  nextAttemptAtMs?: number
  /** 마지막 갱신 시각(ISO). 실행 대상을 오래된 순으로 고를 때 쓴다 (9.6.3 규칙 1) */
  updatedAt?: string
}

export type SliceResult = { done: boolean; deleted: number }

/** `AccountDeletionFunction`만 주입받는다 (9.6.3). */
export interface DeletionExecutor {
  listJobs(): Promise<PendingJob[]>
  tryAcquireLease(job: PendingJob, owner: string, nowMs: number, leaseMs: number): Promise<PendingJob | null>
  extendLease(job: PendingJob, owner: string, nowMs: number, leaseMs: number): Promise<boolean>
  runPurgeSlice(job: PendingJob, owner: string, budgetMs: number): Promise<SliceResult>
  runAccountSlice(job: PendingJob, owner: string, budgetMs: number): Promise<SliceResult>
  completePurge(job: PendingJob, owner: string): Promise<void>
  finalizeAccount(job: PendingJob, owner: string, tombExpiresAtSec: number): Promise<void>
  recordFailure(job: PendingJob, owner: string, err: { code: string; name: string }, nowMs: number): Promise<void>
}

// ---- 함수별 주입 타입 ----

/** `MemberReportFunction`과 `MeFunction`의 추천 모듈이 받는 저장소. 쓰기와 `OwnerReader`가 없다. */
export type PersonalizationStore = PersonalizationReader

/** `AccountDeletionFunction`이 받는 저장소. */
export type AccountDeletionStore = DeletionExecutor
