import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { BatchWriteCommand, DeleteCommand, DynamoDBDocumentClient, GetCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb'
import type { RecordKind } from '../../shared/memberContract'
import { MEMBER_LIMITS } from '../../shared/memberLimits'
import { parseAccountDeleteSk, runAccountSliceCore } from './accountSlice'
import type { AccountSliceIo } from './accountSlice'
import { runRequestAccountDeletion } from './accountDeleteBegin'
import { ACTIVE_GUARD, DELETE_BEGIN_GUARD, FINALIZE_GUARD, FIRST_CONSENT_GUARD, consentUpdateGuard, purgeBeginGuard, writeGuard } from './accountState'
import type { CognitoAdmin } from './cognitoAdmin'
import { deleteResultFromMeta, deleteTargetSk } from './recordDelete'
import { planPut, refusalFromMeta, requirePutConfig } from './recordPut'
import type { PutConfig } from './recordPut'
import { runSetConsent } from './consentChange'
import type { Item } from './inMemoryRecordStore'
import { buildPurgeJobItem, buildTombItem } from './items'
import { PENDING_PK, SK, purgeSk, userPk } from './keys'
import type { MemberContext } from './auth/context'
import { ACQUIRE_CONDITION, LEASE_OWNER_CONDITION, jobFromItem, planFailure, requirePendingJobsConfig } from './pendingJobs'
import type { PendingJobsConfig } from './pendingJobs'
import { PURGE_START_DELAY_MS, runBeginPurge } from './purgeBegin'
import { parsePurgeSk, requirePurgeSliceConfig, runPurgeSliceCore } from './purgeSlice'
import type { PurgeSliceConfig, PurgeSliceIo } from './purgeSlice'
import type {
  BeginPurgeResult,
  RequestDeletionResult,
  ConsentChange,
  ConsentChangeResult,
  DeleteResult,
  DeletionExecutor,
  PendingJob,
  PatchRecordRequest,
  PatchResult,
  PurgeScope,
  PutRecordRequest,
  PutResult,
  RecordWriter,
  SliceResult,
} from './recordStore'
import { normalizeReasonItem, resolveMetaFailure, transactWrite } from './transact'
import type { CancellationReason, DocClientLike, TransactItem } from './transact'

/**
 * 운영 저장소 (design 3.7, 5.3). **DynamoDB 쓰기는 이 클래스에서만 일어난다** (정적 테스트는 1.22).
 * 이 작업(0.16)에서는 골격만 둔다. 메서드 본문은 후속 작업이 채운다.
 */

/** 모듈을 불러올 때가 아니라 첫 요청에서 SDK 클라이언트를 만든다. */
export function createLazyDocClient(): DocClientLike {
  let client: DynamoDBDocumentClient | undefined
  return {
    send(command) {
      client ??= DynamoDBDocumentClient.from(new DynamoDBClient({}), {
        marshallOptions: { removeUndefinedValues: true },
      })
      return client.send(command as Parameters<DynamoDBDocumentClient['send']>[0])
    },
  }
}

export type DynamoRecordStoreOptions = Partial<PutConfig> & {
  /** 기록 정렬 키의 무작위 부분. 테스트에서 고정한다 */
  rand8?: () => string
  tableName: string
  /** 기본값은 지연 생성 클라이언트다. 테스트에서만 주입한다. */
  client?: DocClientLike
  /** 동시에 가질 수 있는 purge 수. 기본은 MEMBER_LIMITS.maxActivePurges */
  maxActivePurges?: number
  /** 삭제 작업의 백오프와 연속 실패 한도. `recordFailure`가 필요로 한다. 운영 기본값은 없다 (D-11) */
  pendingJobs?: Partial<PendingJobsConfig>
  /** `listJobs`의 페이지당 `Limit`. 기본은 지정하지 않는다(DynamoDB 기본 1MB 페이지) */
  pendingPageSize?: number
  /** purge 슬라이스의 페이지 크기, 임대 시간, 동시 처리 수. `runPurgeSlice`가 필요로 한다. 운영 기본값은 없다 (D-11) */
  purge?: Partial<PurgeSliceConfig>
  /** 현재 시각(에폭 ms). 슬라이스 예산 계산에 쓴다. 기본은 `Date.now` */
  now?: () => number
  /** 계정 삭제의 `COGNITO` 단계가 쓰는 포트. 없으면 `runAccountSlice`가 던진다. 호출할 때 처음 클라이언트를 만든다 */
  cognito?: CognitoAdmin
}

/** `BatchWriteItem` 한 요청의 최대 항목 수 */
const BATCH_WRITE_LIMIT = 25
const BATCH_WRITE_MAX_ATTEMPTS = 6
const BATCH_WRITE_BACKOFF_MS = 50
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

function errorNameOf(error: unknown): string {
  const name = typeof error === 'object' && error !== null ? (error as { name?: unknown }).name : undefined
  return typeof name === 'string' && name.length > 0 && name.length <= 80 ? name : 'UnknownError'
}

/** 원본 메시지와 요청 내용을 옮기지 않고 이름만 가진 오류로 던진다 (design 9.4). */
function rethrowNamed(error: unknown): never {
  const named = new Error(errorNameOf(error))
  named.name = errorNameOf(error)
  throw named
}

async function getMeta(client: DocClientLike, tableName: string, pk: string) {
  const out = (await client.send(new GetCommand({ TableName: tableName, Key: { pk, sk: SK.meta }, ConsistentRead: true }))) as {
    Item?: Record<string, unknown>
  }
  return normalizeReasonItem(out.Item)
}

/** 예상하지 못한 취소 사유. 사유 코드만 담는다 (design 9.4). 호출자는 500 INTERNAL로 응답한다. */
function unexpectedCancel(reasons: CancellationReason[]): Error {
  return new Error('TransactionCanceled:' + reasons.map((r) => r.Code ?? 'Unknown').join(','))
}

function notImplemented(method: string): never {
  throw new Error(`DynamoRecordStore.${method} is not implemented`)
}

export class DynamoRecordStore implements RecordWriter, DeletionExecutor {
  readonly tableName: string
  readonly client: DocClientLike
  readonly maxActivePurges: number
  private readonly pendingConfig: Partial<PendingJobsConfig> | undefined
  private readonly pendingPageSize: number | undefined
  private readonly purgeConfig: Partial<PurgeSliceConfig> | undefined
  private readonly nowMs: () => number
  private readonly cognito: CognitoAdmin | undefined
  private readonly putConfig: Partial<PutConfig>
  private readonly rand8: (() => string) | undefined

  constructor(options: DynamoRecordStoreOptions) {
    this.tableName = options.tableName
    this.client = options.client ?? createLazyDocClient()
    this.maxActivePurges = options.maxActivePurges ?? MEMBER_LIMITS.maxActivePurges
    this.putConfig = {
      consentPolicy: options.consentPolicy,
      knownStorageVersions: options.knownStorageVersions,
      retention: options.retention,
    }
    this.rand8 = options.rand8
    this.pendingConfig = options.pendingJobs
    this.pendingPageSize = options.pendingPageSize
    this.purgeConfig = options.purge
    this.nowMs = options.now ?? Date.now
    this.cognito = options.cognito
  }

  // ---- 삭제 작업 실행자 (design 9.6.3, 9.6.4, 9.6.7) ----

  /** 계정 삭제의 `RECORDS`와 `COGNITO` 단계. 순회와 종료 판정은 `runAccountSliceCore`가 맡고 여기서는 DynamoDB 호출만 한다. */
  async runAccountSlice(job: PendingJob, owner: string, budgetMs: number): Promise<SliceResult> {
    if (this.cognito === undefined) throw new Error('CognitoNotConfigured')
    return runAccountSliceCore(job, owner, budgetMs, this.accountIo(), requirePurgeSliceConfig(this.purgeConfig), this.cognito, this.nowMs)
  }

  private accountIo(): AccountSliceIo {
    const { client, tableName } = this
    return {
      queryPage: async (sub, limit, exclusiveStartSk) => {
        const pk = userPk(sub)
        try {
          const out = (await client.send(
            new QueryCommand({
              TableName: tableName,
              KeyConditionExpression: '#pk = :pk',
              ProjectionExpression: '#sk',
              ExpressionAttributeNames: { '#pk': 'pk', '#sk': 'sk' },
              ExpressionAttributeValues: { ':pk': pk },
              ConsistentRead: true,
              Limit: limit,
              ...(exclusiveStartSk !== undefined ? { ExclusiveStartKey: { pk, sk: exclusiveStartSk } } : {}),
            }),
          )) as { Items?: Array<{ sk?: unknown }>; LastEvaluatedKey?: { sk?: unknown } }
          // 필터 식은 정렬 키를 쓸 수 없으므로 `META`와 `TOMB`는 여기서 제외한다
          const sks = (out.Items ?? [])
            .map((i) => i.sk)
            .filter((sk): sk is string => typeof sk === 'string' && sk !== SK.meta && sk !== SK.tomb)
          const last = out.LastEvaluatedKey?.sk
          return { sks, lastSk: typeof last === 'string' ? last : undefined }
        } catch (error) {
          return rethrowNamed(error)
        }
      },
      deleteItems: async (sub, sks) => {
        const pk = userPk(sub)
        for (let i = 0; i < sks.length; i += BATCH_WRITE_LIMIT) {
          let pending: Array<{ DeleteRequest: { Key: { pk: string; sk: string } } }> = sks
            .slice(i, i + BATCH_WRITE_LIMIT)
            .map((sk) => ({ DeleteRequest: { Key: { pk, sk } } }))
          for (let attempt = 0; pending.length > 0; attempt++) {
            if (attempt >= BATCH_WRITE_MAX_ATTEMPTS) throw new Error('UnprocessedItems')
            if (attempt > 0) await sleep(BATCH_WRITE_BACKOFF_MS * 2 ** (attempt - 1))
            try {
              const out = (await client.send(new BatchWriteCommand({ RequestItems: { [tableName]: pending } }))) as {
                UnprocessedItems?: Record<string, typeof pending>
              }
              pending = out.UnprocessedItems?.[tableName] ?? []
            } catch (error) {
              return rethrowNamed(error)
            }
          }
        }
      },
      listPurgeJobSks: async (sub) => {
        const sks: string[] = []
        let startKey: Record<string, unknown> | undefined
        try {
          do {
            const out = (await client.send(
              new QueryCommand({
                TableName: tableName,
                KeyConditionExpression: '#pk = :pk AND begins_with(#sk, :prefix)',
                ProjectionExpression: '#sk',
                ExpressionAttributeNames: { '#pk': 'pk', '#sk': 'sk' },
                ExpressionAttributeValues: { ':pk': PENDING_PK, ':prefix': `${SK.purgePrefix}${sub}#` },
                ConsistentRead: true,
                ...(startKey ? { ExclusiveStartKey: startKey } : {}),
              }),
            )) as { Items?: Array<{ sk?: unknown }>; LastEvaluatedKey?: Record<string, unknown> }
            for (const item of out.Items ?? []) if (typeof item.sk === 'string') sks.push(item.sk)
            startKey = out.LastEvaluatedKey
          } while (startKey !== undefined)
        } catch (error) {
          return rethrowNamed(error)
        }
        return sks
      },
      deletePendingBySk: async (sk) => {
        try {
          await client.send(new DeleteCommand({ TableName: tableName, Key: { pk: PENDING_PK, sk } }))
        } catch (error) {
          rethrowNamed(error)
        }
      },
      extendLease: (job, owner, nowMs, leaseMs) => this.extendLease(job, owner, nowMs, leaseMs),
      release: async (job, owner, nowMs) => {
        try {
          await client.send(
            new UpdateCommand({
              TableName: tableName,
              Key: { pk: PENDING_PK, sk: job.sk },
              UpdateExpression: 'SET #status = :queued, updatedAt = :updatedAt REMOVE leaseOwner, leaseUntil',
              ConditionExpression: LEASE_OWNER_CONDITION,
              ExpressionAttributeNames: { '#status': 'status' },
              ExpressionAttributeValues: { ':me': owner, ':queued': 'QUEUED', ':updatedAt': new Date(nowMs).toISOString() },
            }),
          )
          return true
        } catch (error) {
          if (errorNameOf(error) === 'ConditionalCheckFailedException') return false
          return rethrowNamed(error)
        }
      },
    }
  }

  /**
   * 계정 삭제 최종 정리 (design 9.6.7). `TOMB` Put(`FINALIZE_GUARD.tomb`) + `META` Delete(`FINALIZE_GUARD.meta`) +
   * `PENDING` Delete(`leaseOwner = :me`)를 한 `TransactWriteItems`로 보낸다. 세 항목은 모두 다른 키다.
   * 취소되면 `TOMB`를 읽는다. 있으면 이미 끝난 것이므로 `PENDING`만 지우고 성공한다(`TOMB`의 값은 바꾸지 않는다).
   * 임대를 잃었으면 아무것도 하지 않고 성공한다. 그 밖의 취소는 오류이며 재시도 대상이다.
   */
  async finalizeAccount(job: PendingJob, owner: string, tombExpiresAtSec: number): Promise<void> {
    const sub = parseAccountDeleteSk(job.sk)
    if (sub === null) throw new Error('InvalidAccountDeleteJob')
    const pk = userPk(sub)
    const tomb = buildTombItem(sub, new Date(this.nowMs()).toISOString(), tombExpiresAtSec)
    const r = await transactWrite(this.client, [
      {
        Put: {
          TableName: this.tableName,
          Item: tomb,
          ConditionExpression: FINALIZE_GUARD.tomb.ConditionExpression,
          ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
        },
      },
      {
        Delete: {
          TableName: this.tableName,
          Key: { pk, sk: SK.meta },
          ConditionExpression: FINALIZE_GUARD.meta.ConditionExpression,
          ExpressionAttributeNames: FINALIZE_GUARD.meta.ExpressionAttributeNames,
          ExpressionAttributeValues: FINALIZE_GUARD.meta.ExpressionAttributeValues,
          ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
        },
      },
      {
        Delete: {
          TableName: this.tableName,
          Key: { pk: PENDING_PK, sk: job.sk },
          ConditionExpression: LEASE_OWNER_CONDITION,
          ExpressionAttributeValues: { ':me': owner },
          ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
        },
      },
    ])
    if (r.ok) return
    if (r.reason === 'CONFLICT') throw new Error('TransactionConflict')
    const existing = (await this.client.send(
      new GetCommand({ TableName: this.tableName, Key: { pk, sk: SK.tomb }, ConsistentRead: true }),
    )) as { Item?: Record<string, unknown> }
    if (existing.Item !== undefined) {
      await this.deletePendingIfOwner(job, owner)
      return
    }
    // 임대를 잃었다. 다른 워커가 이어서 한다
    if (r.reasons[2]?.Code === 'ConditionalCheckFailed') return
    throw new Error('FinalizeFailed')
  }

  /** purge 한 슬라이스 (design 9.6.5). 순회와 종료 판정은 `runPurgeSliceCore`가 맡고 여기서는 DynamoDB 호출만 한다. */
  async runPurgeSlice(job: PendingJob, owner: string, budgetMs: number): Promise<SliceResult> {
    return runPurgeSliceCore(job, owner, budgetMs, this.purgeIo(), requirePurgeSliceConfig(this.purgeConfig), this.nowMs)
  }

  private purgeIo(): PurgeSliceIo {
    const { client, tableName } = this
    const get = async (pk: string, sk: string) => {
      const out = (await client.send(new GetCommand({ TableName: tableName, Key: { pk, sk }, ConsistentRead: true }))) as {
        Item?: Record<string, unknown>
      }
      return normalizeReasonItem(out.Item)
    }
    /** 조건 실패(`ConditionalCheckFailedException`)면 false, 그 밖의 오류는 이름만 가진 오류로 던진다 */
    const guarded = async (send: () => Promise<unknown>): Promise<boolean> => {
      try {
        await send()
        return true
      } catch (error) {
        if (errorNameOf(error) === 'ConditionalCheckFailedException') return false
        return rethrowNamed(error)
      }
    }
    return {
      readJob: (sk) => get(PENDING_PK, sk),
      readAccount: (sub) => get(userPk(sub), SK.meta),
      queryPage: async (q) => {
        try {
          const out = (await client.send(
            new QueryCommand({
              TableName: tableName,
              KeyConditionExpression: '#pk = :pk AND #sk BETWEEN :from AND :to',
              FilterExpression: '#createdAt <= :cutoff',
              ProjectionExpression: '#sk',
              ExpressionAttributeNames: { '#pk': 'pk', '#sk': 'sk', '#createdAt': 'createdAt' },
              ExpressionAttributeValues: { ':pk': q.pk, ':from': q.skFrom, ':to': q.skTo, ':cutoff': q.cutoff },
              ConsistentRead: true,
              Limit: q.limit,
              ...(q.exclusiveStartSk !== undefined ? { ExclusiveStartKey: { pk: q.pk, sk: q.exclusiveStartSk } } : {}),
            }),
          )) as { Items?: Array<{ sk?: unknown }>; LastEvaluatedKey?: { sk?: unknown } }
          const sks = (out.Items ?? []).map((i) => i.sk).filter((sk): sk is string => typeof sk === 'string')
          const last = out.LastEvaluatedKey?.sk
          return { sks, lastSk: typeof last === 'string' ? last : undefined }
        } catch (error) {
          return rethrowNamed(error)
        }
      },
      deleteIfNotNewer: (pk, sk, cutoff) =>
        guarded(() =>
          client.send(
            new DeleteCommand({
              TableName: tableName,
              Key: { pk, sk },
              ConditionExpression: '#createdAt <= :cutoff',
              ExpressionAttributeNames: { '#createdAt': 'createdAt' },
              ExpressionAttributeValues: { ':cutoff': cutoff },
            }),
          ),
        ),
      saveProgress: (job, owner, p, leaseMs) =>
        guarded(() =>
          client.send(
            new UpdateCommand({
              TableName: tableName,
              Key: { pk: PENDING_PK, sk: job.sk },
              UpdateExpression:
                'SET resumeSk = :resume, processedCount = :count, passFromStart = :pass, scanKind = :scanKind, consecutiveFailures = :zero, leaseUntil = :until, updatedAt = :updatedAt',
              ConditionExpression: LEASE_OWNER_CONDITION,
              ExpressionAttributeValues: {
                ':me': owner,
                ':resume': p.resumeSk,
                ':count': p.processedCount,
                ':pass': p.passFromStart,
                ':scanKind': p.scanKind,
                ':zero': 0,
                ':until': p.nowMs + leaseMs,
                ':updatedAt': new Date(p.nowMs).toISOString(),
              },
            }),
          ),
        ),
      release: (job, owner, p) =>
        guarded(() =>
          client.send(
            new UpdateCommand({
              TableName: tableName,
              Key: { pk: PENDING_PK, sk: job.sk },
              UpdateExpression:
                'SET #status = :queued, resumeSk = :resume, processedCount = :count, passFromStart = :pass, scanKind = :scanKind, updatedAt = :updatedAt REMOVE leaseOwner, leaseUntil',
              ConditionExpression: LEASE_OWNER_CONDITION,
              ExpressionAttributeNames: { '#status': 'status' },
              ExpressionAttributeValues: {
                ':me': owner,
                ':queued': 'QUEUED',
                ':resume': p.resumeSk,
                ':count': p.processedCount,
                ':pass': p.passFromStart,
                ':scanKind': p.scanKind,
                ':updatedAt': new Date(p.nowMs).toISOString(),
              },
            }),
          ),
        ),
      deletePending: async (job, owner) => {
        await this.deletePendingIfOwner(job, owner)
      },
    }
  }

  /** `leaseOwner = :me` 조건으로 `PENDING` 항목만 지운다. 조건이 실패하면(없거나 임대를 잃음) false다. */
  private async deletePendingIfOwner(job: PendingJob, owner: string): Promise<boolean> {
    try {
      await this.client.send(
        new DeleteCommand({
          TableName: this.tableName,
          Key: { pk: PENDING_PK, sk: job.sk },
          ConditionExpression: LEASE_OWNER_CONDITION,
          ExpressionAttributeValues: { ':me': owner },
        }),
      )
      return true
    } catch (error) {
      if (errorNameOf(error) === 'ConditionalCheckFailedException') return false
      return rethrowNamed(error)
    }
  }

  /**
   * purge 완료 (design 9.6.7). `META` Update(`purges.<scopeKey>` 제거, 조건 `attribute_exists`와 `jobId` 일치)와
   * `PENDING` Delete(조건 `leaseOwner = :me`)를 한 `TransactWriteItems`로 보낸다.
   * 이미 끝났거나(`PENDING` 없음) 임대를 잃었으면 아무것도 하지 않고 성공한다. `META`에 그 범위가 없으면 `PENDING`만 지운다.
   */
  async completePurge(job: PendingJob, owner: string): Promise<void> {
    const ref = parsePurgeSk(job.sk)
    if (ref === null) throw new Error('InvalidPurgeJob')
    const r = await transactWrite(this.client, [
      {
        Update: {
          TableName: this.tableName,
          Key: { pk: userPk(ref.sub), sk: SK.meta },
          UpdateExpression: 'REMOVE #purges.#scopeKey',
          ConditionExpression: 'attribute_exists(#purges.#scopeKey) AND #purges.#scopeKey.#jobId = :jobId',
          ExpressionAttributeNames: { '#purges': 'purges', '#scopeKey': ref.scopeKey, '#jobId': 'jobId' },
          ExpressionAttributeValues: { ':jobId': job.jobId },
          ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
        },
      },
      {
        Delete: {
          TableName: this.tableName,
          Key: { pk: PENDING_PK, sk: job.sk },
          ConditionExpression: LEASE_OWNER_CONDITION,
          ExpressionAttributeValues: { ':me': owner },
          ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
        },
      },
    ])
    if (r.ok) return
    if (r.reason === 'CONFLICT') throw new Error('TransactionConflict')
    // 임대를 잃었거나 이미 끝났다. 다른 워커가 마치거나 이미 마쳤다
    if (r.reasons[1]?.Code === 'ConditionalCheckFailed') return
    // `META`에 그 범위가 없다(이미 제거됨). 자기 `PENDING`만 지운다
    if (r.reasons[0]?.Code === 'ConditionalCheckFailed') {
      await this.deletePendingIfOwner(job, owner)
      return
    }
    throw unexpectedCancel(r.reasons)
  }

  /** `PENDING` 파티션을 `Query`한다. `LastEvaluatedKey`가 없어질 때까지 모든 페이지를 읽고 `Limit`으로 앞쪽만 읽지 않는다. */
  async listJobs(): Promise<PendingJob[]> {
    const jobs: PendingJob[] = []
    let startKey: Record<string, unknown> | undefined
    do {
      const out = (await this.client.send(
        new QueryCommand({
          TableName: this.tableName,
          KeyConditionExpression: '#pk = :pk',
          ExpressionAttributeNames: { '#pk': 'pk' },
          ExpressionAttributeValues: { ':pk': PENDING_PK },
          ConsistentRead: true,
          ...(this.pendingPageSize !== undefined ? { Limit: this.pendingPageSize } : {}),
          ...(startKey ? { ExclusiveStartKey: startKey } : {}),
        }),
      )) as { Items?: Record<string, unknown>[]; LastEvaluatedKey?: Record<string, unknown> }
      for (const item of out.Items ?? []) {
        const job = jobFromItem(item)
        if (job) jobs.push(job)
      }
      startKey = out.LastEvaluatedKey
    } while (startKey !== undefined)
    return jobs
  }

  /**
   * 조건부 `UpdateItem`으로 임대를 얻는다 (9.6.3 규칙 2). 조건이 실패하면(다른 워커가 실행 중이거나 `nextAttemptAt` 전) null이다.
   * 트랜잭션과 겹친 `TransactionConflict`도 지금은 얻을 수 없다는 뜻이므로 null이다.
   */
  async tryAcquireLease(job: PendingJob, owner: string, nowMs: number, leaseMs: number): Promise<PendingJob | null> {
    try {
      const out = (await this.client.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: { pk: PENDING_PK, sk: job.sk },
          UpdateExpression: 'SET #status = :running, leaseOwner = :me, leaseUntil = :until, updatedAt = :updatedAt ADD attempts :one',
          ConditionExpression: ACQUIRE_CONDITION,
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: {
            ':running': 'RUNNING',
            ':me': owner,
            ':until': nowMs + leaseMs,
            ':updatedAt': new Date(nowMs).toISOString(),
            ':now': nowMs,
            ':one': 1,
          },
          ReturnValues: 'ALL_NEW',
        }),
      )) as { Attributes?: Record<string, unknown> }
      return out.Attributes ? jobFromItem(out.Attributes) : null
    } catch (error) {
      const name = errorNameOf(error)
      if (name === 'ConditionalCheckFailedException' || name === 'TransactionConflictException') return null
      return rethrowNamed(error)
    }
  }

  /** `leaseOwner = :me` 조건으로 `leaseUntil`을 늘린다. 조건이 실패하면(임대를 잃음) false다. */
  async extendLease(job: PendingJob, owner: string, nowMs: number, leaseMs: number): Promise<boolean> {
    try {
      await this.client.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: { pk: PENDING_PK, sk: job.sk },
          UpdateExpression: 'SET leaseUntil = :until, updatedAt = :updatedAt',
          ConditionExpression: LEASE_OWNER_CONDITION,
          ExpressionAttributeValues: { ':me': owner, ':until': nowMs + leaseMs, ':updatedAt': new Date(nowMs).toISOString() },
        }),
      )
      return true
    } catch (error) {
      if (errorNameOf(error) === 'ConditionalCheckFailedException') return false
      return rethrowNamed(error)
    }
  }

  /**
   * 임대 조건 아래에서 실패를 기록한다 (9.6.3 규칙 6). 임대를 잃었으면(다른 워커가 인수) 아무것도 쓰지 않는다.
   * `job`은 `tryAcquireLease`가 돌려준 작업이어야 한다(`failureCount` 기준).
   * 오류 메시지 본문은 저장하지 않고 `{ code, name, at }`만 쓴다.
   */
  async recordFailure(job: PendingJob, owner: string, err: { code: string; name: string }, nowMs: number): Promise<void> {
    const plan = planFailure(job.failureCount, err, nowMs, requirePendingJobsConfig(this.pendingConfig))
    try {
      await this.client.send(
        new UpdateCommand({
          TableName: this.tableName,
          Key: { pk: PENDING_PK, sk: job.sk },
          UpdateExpression:
            'SET #status = :status, consecutiveFailures = :failures, nextAttemptAt = :next, lastError = :lastError, updatedAt = :updatedAt REMOVE leaseOwner, leaseUntil',
          ConditionExpression: LEASE_OWNER_CONDITION,
          ExpressionAttributeNames: { '#status': 'status' },
          ExpressionAttributeValues: {
            ':me': owner,
            ':status': plan.status,
            ':failures': plan.consecutiveFailures,
            ':next': plan.nextAttemptAt,
            ':lastError': plan.lastError,
            ':updatedAt': plan.updatedAt,
          },
        }),
      )
    } catch (error) {
      if (errorNameOf(error) === 'ConditionalCheckFailedException') return
      rethrowNamed(error)
    }
  }

  /**
   * 기록 생성 (design 3.7.4). `META` ConditionCheck(`WRITE_GUARD`)와 기록 Put을 한 `TransactWriteItems`로 보낸다.
   * `META` 실패의 응답은 취소 사유의 현재 값(없으면 다시 읽기)으로 고른다 (3.7.5, `resolveMetaFailure`).
   * 설정(보존 기간, 문구 버전)이 없으면 던진다. 운영 기본값을 두지 않는다.
   */
  async putRecord(ctx: MemberContext, req: PutRecordRequest, now: string): Promise<PutResult> {
    const sub = ctx.userId
    const config = requirePutConfig(this.putConfig)
    const plan = planPut(sub, req, now, config, this.rand8)
    const guard = writeGuard(plan.allowedVersions)

    const r = await transactWrite(this.client, [
      {
        ConditionCheck: {
          TableName: this.tableName,
          Key: { pk: userPk(sub), sk: SK.meta },
          ConditionExpression: guard.ConditionExpression,
          ExpressionAttributeNames: guard.ExpressionAttributeNames,
          ExpressionAttributeValues: guard.ExpressionAttributeValues,
          ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
        },
      },
      { Put: { TableName: this.tableName, Item: plan.item, ConditionExpression: 'attribute_not_exists(sk)' } },
    ])
    if (r.ok) return { ok: true, id: plan.id, created: true }
    if (r.reason === 'CONFLICT') return { ok: false, reason: 'CONFLICT' }

    const [metaReason, putReason] = r.reasons
    if (metaReason?.Code === 'ConditionalCheckFailed') {
      const response = await resolveMetaFailure(this.client, this.tableName, metaReason, {
        sub,
        guard: 'WRITE_GUARD',
        allowedStorageVersions: plan.allowedVersions,
      })
      return refusalFromMeta(response)
    }
    if (putReason?.Code === 'ConditionalCheckFailed') return { ok: true, id: plan.id, created: false }
    throw unexpectedCancel(r.reasons)
  }

  patchRecord(_ctx: MemberContext, _req: PatchRecordRequest): Promise<PatchResult> {
    return notImplemented('patchRecord')
  }

  /**
   * 기록 한 건 삭제 (design 3.7.4). `META` ConditionCheck(`ACTIVE_GUARD`)와 기록 Delete를 한 `TransactWriteItems`로 보낸다.
   * 저장 동의는 요구하지 않는다. 기록이 없어도 성공이다(멱등). `META`와 `TOMB`가 모두 없어도 성공이다.
   */
  async deleteRecord(ctx: MemberContext, kind: RecordKind, id: string): Promise<DeleteResult> {
    const sk = deleteTargetSk(kind, id)
    if (sk === null) return { ok: true }
    const sub = ctx.userId

    const r = await transactWrite(this.client, [
      {
        ConditionCheck: {
          TableName: this.tableName,
          Key: { pk: userPk(sub), sk: SK.meta },
          ConditionExpression: ACTIVE_GUARD.ConditionExpression,
          ExpressionAttributeNames: ACTIVE_GUARD.ExpressionAttributeNames,
          ExpressionAttributeValues: ACTIVE_GUARD.ExpressionAttributeValues,
          ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
        },
      },
      { Delete: { TableName: this.tableName, Key: { pk: userPk(sub), sk } } },
    ])
    if (r.ok) return { ok: true }
    if (r.reason === 'CONFLICT') return { ok: false, reason: 'CONFLICT' }

    if (r.reasons[0]?.Code === 'ConditionalCheckFailed') {
      const response = await resolveMetaFailure(this.client, this.tableName, r.reasons[0], {
        sub,
        guard: 'ACTIVE_GUARD',
        allowedStorageVersions: [],
      })
      return deleteResultFromMeta(response)
    }
    throw unexpectedCancel(r.reasons)
  }

  /**
   * 대량 삭제 시작 (design 3.7.4, 9.6.5). `META` Update(`PURGE_BEGIN_GUARD`, `purges.<scopeKey>` 추가)와
   * `PENDING` Put을 한 `TransactWriteItems`로 보낸다. 같은 항목에 `ConditionCheck`를 함께 두지 않는다 (V-M13).
   * `META.purges` 맵은 항상 있으므로(`buildMetaItem`) 맵 안 키에 바로 쓴다. `rev`는 올리지 않는다.
   * 요청 안에서 기록을 지우지 않는다.
   */
  beginPurge(ctx: MemberContext, scope: PurgeScope, now: string): Promise<BeginPurgeResult> {
    const sub = ctx.userId
    const pk = userPk(sub)
    const table = this.tableName
    const client = this.client

    return runBeginPurge(
      sub,
      scope,
      now,
      {
        write: async (plan) => {
          const guard = purgeBeginGuard(plan.scopeKey, this.maxActivePurges)
          const r = await transactWrite(client, [
            {
              Update: {
                TableName: table,
                Key: { pk, sk: SK.meta },
                UpdateExpression: 'SET #purges.#scopeKey = :purge',
                ConditionExpression: guard.ConditionExpression,
                ExpressionAttributeNames: guard.ExpressionAttributeNames,
                ExpressionAttributeValues: { ...guard.ExpressionAttributeValues, ':purge': plan.entry },
                ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
              },
            },
            {
              Put: {
                TableName: table,
                Item: buildPurgeJobItem(sub, purgeSk(sub, plan.scopeKey), plan.entry, plan.nextAttemptAtMs),
                ConditionExpression: 'attribute_not_exists(sk)',
              },
            },
          ])
          if (r.ok) return { type: 'OK' }
          if (r.reason === 'CONFLICT') return { type: 'CONFLICT' }
          if (!r.reasons.some((x) => x.Code === 'ConditionalCheckFailed')) throw unexpectedCancel(r.reasons)
          // 취소 사유에 현재 값이 없으면 다시 읽는다. 응답을 고르기 위한 읽기이며 안전 판정이 아니다 (3.7.5)
          const current = r.reasons[0]?.Item ?? (await getMeta(client, table, pk))
          return { type: 'FAILED', current: current as Item | undefined }
        },
        hasTomb: async () => {
          const out = (await client.send(
            new GetCommand({ TableName: table, Key: { pk, sk: SK.tomb }, ConsistentRead: true }),
          )) as { Item?: Record<string, unknown> }
          return out.Item !== undefined
        },
      },
      this.maxActivePurges,
    )
  }

  /**
   * 동의 변경 (design 3.4, 3.5, 3.7.4). 계획과 재시도는 `runSetConsent`가 맡고 여기서는 요청 모양만 만든다.
   * - 첫 동의: `META` Put + 이력 Put + `TOMB` ConditionCheck (서로 다른 항목)
   * - 이후: `META` Update(조건은 Update 자신의 ConditionExpression) + 이력 Put (+ `PENDING` Put)
   * 같은 항목에 `ConditionCheck`와 `Update`를 함께 두지 않는다 (V-M13, 0.2).
   */
  setConsent(ctx: MemberContext, req: ConsentChange, now: string): Promise<ConsentChangeResult> {
    const sub = ctx.userId
    const pk = userPk(sub)
    const table = this.tableName
    const client = this.client

    return runSetConsent(
      sub,
      req,
      now,
      {
        readMeta: async () => {
          const out = (await client.send(
            new GetCommand({ TableName: table, Key: { pk, sk: SK.meta }, ConsistentRead: true }),
          )) as { Item?: Record<string, unknown> }
          return normalizeReasonItem(out.Item) as Item | undefined
        },
        writeFirst: async (plan) => {
          const guard = FIRST_CONSENT_GUARD
          const r = await transactWrite(client, [
            {
              Put: {
                TableName: table,
                Item: plan.meta,
                ConditionExpression: guard['meta'].ConditionExpression,
                ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
              },
            },
            {
              Put: {
                TableName: table,
                Item: plan.history,
                ConditionExpression: 'attribute_not_exists(sk)',
              },
            },
            {
              ConditionCheck: {
                TableName: table,
                Key: { pk, sk: SK.tomb },
                ConditionExpression: guard.tomb.ConditionExpression,
                ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
              },
            },
          ])
          if (r.ok) return 'OK'
          if (r.reason === 'CONFLICT') return 'CONFLICT'
          if (r.reasons[2]?.Code === 'ConditionalCheckFailed') return 'TOMB'
          if (r.reasons[0]?.Code === 'ConditionalCheckFailed') return 'META_EXISTS'
          throw unexpectedCancel(r.reasons)
        },
        writeUpdate: async (plan) => {
          const { purge } = plan
          const consentGuard = consentUpdateGuard(plan.rev)
          const purgeGuard = purge ? purgeBeginGuard(purge.scopeKey, this.maxActivePurges) : undefined
          const names: Record<string, string> = {
            ...consentGuard.ExpressionAttributeNames,
            ...purgeGuard?.ExpressionAttributeNames,
            '#kind': req.kind,
          }
          const values: Record<string, unknown> = {
            ...consentGuard.ExpressionAttributeValues,
            ...purgeGuard?.ExpressionAttributeValues,
            ':slot': plan.slot,
            ':newRev': plan.rev + 1,
          }
          let update = 'SET #kind = :slot, #rev = :newRev'
          if (purge) {
            update += ', #purges.#scopeKey = :purge'
            values[':purge'] = purge.entry
          }
          const items: TransactItem[] = [
            {
              Update: {
                TableName: table,
                Key: { pk, sk: SK.meta },
                UpdateExpression: update,
                ConditionExpression: purgeGuard
                  ? `${consentGuard.ConditionExpression} AND ${purgeGuard.ConditionExpression}`
                  : consentGuard.ConditionExpression,
                ExpressionAttributeNames: names,
                ExpressionAttributeValues: values,
                ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
              },
            },
            {
              Put: { TableName: table, Item: plan.history, ConditionExpression: 'attribute_not_exists(sk)' },
            },
          ]
          if (purge) {
            const sk = purgeSk(sub, purge.scopeKey)
            items.push({
              Put: {
                TableName: table,
                Item: buildPurgeJobItem(sub, sk, purge.entry, Date.parse(purge.entry.cutoff) + PURGE_START_DELAY_MS),
                ConditionExpression: 'attribute_not_exists(sk)',
              },
            })
          }
          const r = await transactWrite(client, items)
          if (r.ok) return { type: 'OK' }
          if (r.reason === 'CONFLICT') return { type: 'CONFLICT' }
          if (!r.reasons.some((x) => x.Code === 'ConditionalCheckFailed')) throw unexpectedCancel(r.reasons)
          // 취소 사유에 현재 값이 없으면 다시 읽는다. 응답을 고르기 위한 읽기이며 안전 판정이 아니다 (3.7.5)
          const current = r.reasons[0]?.Item ?? (await getMeta(client, table, pk))
          return { type: 'FAILED', current }
        },
      },
      this.maxActivePurges,
    )
  }

  /**
   * 계정 삭제 요청 (design 3.7.4, 9.6.4). 한 `TransactWriteItems`에 서로 다른 세 항목을 둔다.
   * - `META` Update(upsert, `DELETE_BEGIN_GUARD`): `state = DELETING`, 나머지 필드는 `if_not_exists`로 `META`가 없을 때만 채운다 (4.3.1).
   * - `PENDING` Put(`attribute_not_exists(sk)`): 같은 계정의 작업이 이미 있으면 취소되고, 그 작업을 읽어 돌려준다.
   * - `TOMB` ConditionCheck(`attribute_not_exists(sk)`): 삭제가 끝난 계정은 `401`이다.
   */
  requestAccountDeletion(ctx: MemberContext, now: string): Promise<RequestDeletionResult> {
    const sub = ctx.userId
    const pk = userPk(sub)
    const table = this.tableName
    const client = this.client

    return runRequestAccountDeletion(sub, now, {
      write: async (plan) => {
        const guard = DELETE_BEGIN_GUARD
        const minimal = plan.minimalMeta
        const r = await transactWrite(client, [
          {
            Update: {
              TableName: table,
              Key: { pk, sk: SK.meta },
              UpdateExpression:
                'SET #state = :DELETING, ' +
                '#deleteRequestedAt = if_not_exists(#deleteRequestedAt, :requestedAt), ' +
                '#deleteJobId = if_not_exists(#deleteJobId, :jobId), ' +
                '#createdAt = if_not_exists(#createdAt, :requestedAt), ' +
                '#schemaVersion = if_not_exists(#schemaVersion, :schemaVersion), ' +
                '#storage = if_not_exists(#storage, :noConsent), ' +
                '#analysis = if_not_exists(#analysis, :noConsent), ' +
                '#rev = if_not_exists(#rev, :zero), ' +
                '#purges = if_not_exists(#purges, :noPurges)',
              ConditionExpression: guard.ConditionExpression,
              ExpressionAttributeNames: {
                ...guard.ExpressionAttributeNames,
                '#deleteRequestedAt': 'deleteRequestedAt',
                '#deleteJobId': 'deleteJobId',
                '#createdAt': 'createdAt',
                '#schemaVersion': 'schemaVersion',
                '#storage': 'storage',
                '#analysis': 'analysis',
                '#rev': 'rev',
                '#purges': 'purges',
              },
              ExpressionAttributeValues: {
                ...guard.ExpressionAttributeValues,
                ':requestedAt': plan.requestedAt,
                ':jobId': plan.jobId,
                ':schemaVersion': minimal.schemaVersion,
                ':noConsent': minimal.storage,
                ':zero': minimal.rev,
                ':noPurges': minimal.purges,
              },
              ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
            },
          },
          {
            Put: { TableName: table, Item: plan.pending, ConditionExpression: 'attribute_not_exists(sk)' },
          },
          {
            ConditionCheck: {
              TableName: table,
              Key: { pk, sk: SK.tomb },
              ConditionExpression: 'attribute_not_exists(sk)',
            },
          },
        ])
        if (r.ok) return { type: 'OK' }
        if (r.reason === 'CONFLICT') return { type: 'CONFLICT' }
        const [metaReason, pendingReason, tombReason] = r.reasons
        if (tombReason?.Code === 'ConditionalCheckFailed') return { type: 'TOMB' }
        if (pendingReason?.Code === 'ConditionalCheckFailed') return { type: 'EXISTS' }
        if (metaReason?.Code === 'ConditionalCheckFailed') return { type: 'BLOCKED' }
        throw unexpectedCancel(r.reasons)
      },
      readPending: async (sk) => {
        const out = (await client.send(
          new GetCommand({ TableName: table, Key: { pk: PENDING_PK, sk }, ConsistentRead: true }),
        )) as { Item?: Record<string, unknown> }
        return normalizeReasonItem(out.Item)
      },
    })
  }
}
