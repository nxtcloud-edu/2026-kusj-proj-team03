/**
 * `InMemoryRecordStore`의 코어 (tasks 0.14, design 3.7, 4, 12). 단일 테이블(`pk/sk`) 의미,
 * 조건부 쓰기, 트랜잭션 원자성과 직렬화, `TransactionConflict` 모사, 결정적 스케줄러를 담는다.
 * 메서드별 저장소 로직(`putRecord` 등 포트 구현)은 이후 작업이 이 코어 위에 얹는다.
 *
 * ## 모사 규칙 (0.2의 공식 문서 확인 결과 반영)
 * - 한 트랜잭션에서 같은 항목에 작업을 둘 이상 둘 수 없다. `ConditionCheck`와 `Update`를 같은 항목에
 *   함께 두는 경우도 포함하며, 요청 전체가 `ValidationException`으로 거부된다 (3.7.2의 8).
 * - `Update`는 항목이 없으면 새로 만든다(조건부 upsert). 조건은 `Update`의 `condition`으로 건다.
 * - 중첩 Map 경로 갱신(`setMapEntry`)은 상위 Map이 이미 있어야 한다. 없으면 `ValidationException`이다.
 * - 조건 실패 사유에 `returnOldOnFailure`를 켠 작업은 취소 사유에 `ALL_OLD`에 해당하는 현재 항목 복사본을 담는다.
 * - 조건은 커밋 시점에 한꺼번에 평가하고, 하나라도 거짓이면 아무것도 쓰지 않는다(전부 롤백).
 * - 진행 중인 트랜잭션이 잡고 있는 항목을 다른 트랜잭션이나 단일 쓰기가 건드리면 그쪽이 취소된다
 *   (`TransactionConflict`). 읽기(`getItem`, `query`)는 막지 않는다.
 *
 * ## 모사의 한계 (실제 DynamoDB와 다른 점, 또는 확인하지 못한 점)
 * - 조건과 갱신은 DynamoDB 식 문자열이 아니라 TypeScript 함수다. 식 문법 오류, `ExpressionAttributeNames`
 *   예약어 문제, `IN` 목록 길이 제한 등은 잡지 못한다. 식 자체의 동작은 배포 후 통합 테스트가 확인한다 (V-M3, V-M13).
 * - `ConditionCheck`만 건 항목끼리도 충돌하는지(V-M12)는 확인하지 못했다. 안전한 쪽으로 모든 작업 종류를 충돌로 본다.
 * - 충돌 판정은 "트랜잭션이 커밋 단계에서 잠금을 잡은 구간"만 본다. 실제 서비스의 내부 타이밍, 스로틀링,
 *   `TransactionInProgress`, 멱등 토큰은 모사하지 않는다.
 * - `REMOVE`로 없는 상위 Map의 키를 지우는 동작은 확인하지 못했다. 이 모사는 변경 없음으로 처리한다.
 * - 정렬 키 비교는 UTF-16 코드 단위 비교다. DynamoDB는 UTF-8 바이트 순서라서 BMP 밖 문자에서 순서가 다를 수 있다.
 * - 항목 크기(400KB), 트랜잭션 크기(4MB), 일관성 모델(최종 일관 읽기), TTL 삭제 지연, 용량은 모사하지 않는다.
 *   모든 읽기는 강한 일관성이다.
 * - 스케줄러는 코드에서 `gate`를 호출한 지점에서만 끼어들 수 있다. 그 사이의 실제 인터리빙은 재현하지 못한다.
 */

import { MEMBER_LIMITS } from '../../shared/memberLimits'
import type { MemberContext } from './auth/context'
import { applyAccountRelease, parseAccountDeleteSk, runAccountSliceCore } from './accountSlice'
import type { AccountSliceIo } from './accountSlice'
import { applyDeleteBegin, runRequestAccountDeletion } from './accountDeleteBegin'
import {
  activePredicate,
  consentUpdatePredicate,
  deleteBeginPredicate,
  finalizeMetaPredicate,
  purgeBeginPredicate,
  writePredicate,
} from './accountState'
import type { CognitoAdmin } from './cognitoAdmin'
import { deleteResultFromMeta, deleteTargetSk } from './recordDelete'
import type { RecordKind } from '../../shared/memberContract'
import { runSetConsent } from './consentChange'
import { PURGE_START_DELAY_MS, runBeginPurge } from './purgeBegin'
import { buildPurgeJobItem, buildTombItem } from './items'
import { PENDING_PK, SK, purgeSk, userPk } from './keys'
import {
  acquirePredicate,
  applyAcquire,
  applyExtend,
  applyFailure,
  jobFromItem,
  leaseOwnerPredicate,
  planFailure,
  requirePendingJobsConfig,
} from './pendingJobs'
import type { PendingJobsConfig } from './pendingJobs'
import {
  applyPurgeProgress,
  applyPurgeRelease,
  parsePurgeSk,
  purgeEntryPredicate,
  requirePurgeSliceConfig,
  runPurgeSliceCore,
} from './purgeSlice'
import type { PurgeSliceConfig, PurgeSliceIo } from './purgeSlice'
import { planPut, refusalFromMeta, requirePutConfig } from './recordPut'
import type { PutConfig } from './recordPut'
import type {
  BeginPurgeResult,
  ConsentChange,
  ConsentChangeResult,
  DeleteResult,
  DeletionExecutor,
  PendingJob,
  PurgeScope,
  PutRecordRequest,
  PutResult,
  RecordWriter,
  RequestDeletionResult,
  SliceResult,
} from './recordStore'
import { classifyMetaItem } from './transact'

export type Item = { pk: string; sk: string } & Record<string, unknown>
export type ItemKey = { pk: string; sk: string }

/** 조건. 현재 항목의 읽기 전용 복사본(없으면 `undefined`)을 받아 참/거짓을 돌려준다. */
export type Condition = (existing: Readonly<Item> | undefined) => boolean

export const exists: Condition = (e) => e !== undefined
export const notExists: Condition = (e) => e === undefined
export function allOf(...conds: Condition[]): Condition {
  return (e) => conds.every((c) => c(e))
}
export function anyOf(...conds: Condition[]): Condition {
  return (e) => conds.some((c) => c(e))
}

export type TransactOp =
  | { type: 'ConditionCheck'; key: ItemKey; condition: Condition; returnOldOnFailure?: boolean }
  | { type: 'Put'; item: Item; condition?: Condition; returnOldOnFailure?: boolean }
  | { type: 'Delete'; key: ItemKey; condition?: Condition; returnOldOnFailure?: boolean }
  | {
      type: 'Update'
      key: ItemKey
      /** 항목이 없으면 `undefined`가 들어오고(upsert), 돌려준 항목이 새 값이 된다. `pk/sk`는 바꿀 수 없다. */
      update: (existing: Item | undefined) => Item
      condition?: Condition
      returnOldOnFailure?: boolean
    }

export type CancellationCode = 'None' | 'ConditionalCheckFailed' | 'TransactionConflict' | 'ValidationError'
export type CancellationReason = { code: CancellationCode; item?: Item }

/** 오류 이름은 AWS SDK와 같게 둬서 운영 코드의 이름 기반 매핑을 그대로 시험할 수 있다. */
export class TransactionCanceledError extends Error {
  override readonly name = 'TransactionCanceledException'
  readonly reasons: readonly CancellationReason[]
  constructor(reasons: readonly CancellationReason[]) {
    super(`Transaction cancelled: ${reasons.map((r) => r.code).join(',')}`)
    this.reasons = reasons
  }
  hasReason(code: CancellationCode): boolean {
    return this.reasons.some((r) => r.code === code)
  }
}
export class ConditionalCheckFailedError extends Error {
  override readonly name = 'ConditionalCheckFailedException'
  readonly item: Item | undefined
  constructor(item?: Item) {
    super('The conditional request failed')
    this.item = item
  }
}
/** 단일(비트랜잭션) 쓰기가 진행 중인 트랜잭션과 겹쳤다. */
export class TransactionConflictError extends Error {
  override readonly name = 'TransactionConflictException'
  constructor() {
    super('Transaction is ongoing for the item')
  }
}
export class ValidationError extends Error {
  override readonly name = 'ValidationException'
}

export const MAX_TRANSACT_OPS = 100

/** 상위 Map이 있을 때만 `attr.key`를 설정한다. 없으면 `ValidationException` (0.2). 입력은 바꾸지 않는다. */
export function setMapEntry(item: Item, attr: string, key: string, value: unknown): Item {
  const parent = item[attr]
  if (!isPlainObject(parent)) throw new ValidationError(`The document path provided in the update expression is invalid: ${attr}.${key}`)
  return { ...item, [attr]: { ...parent, [key]: value } }
}

/** `attr.key`를 지운다. 상위 Map이 없으면 변경 없음 (한계 참고). */
export function removeMapEntry(item: Item, attr: string, key: string): Item {
  const parent = item[attr]
  if (!isPlainObject(parent)) return item
  const rest = { ...parent }
  delete rest[key]
  return { ...item, [attr]: rest }
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

// ---- 결정적 스케줄러 ----

/** 실행 중인 작업이 멈추는 지점. 스케줄러가 재개할 때까지 돌아오지 않는다. */
export type Gate = (label: string) => Promise<void>

export type TaskOutcome<T> = { ok: true; value: T } | { ok: false; error: unknown }

export type ScheduleResult<T> = {
  outcomes: Record<string, TaskOutcome<T>>
  /** `이름@멈춘 지점` 또는 `이름@done`의 실행 순서. 같은 입력이면 항상 같다. */
  trace: string[]
}

type TaskState = {
  paused: (() => void) | null
  waiter: (() => void) | null
  done: boolean
  started: boolean
}

/**
 * 작업 여러 개를 `order`가 정한 순서로 한 단계씩 진행한다. 한 단계는 "다음 `gate` 호출 또는 종료까지"다.
 * 첫 단계는 작업 시작부터 첫 `gate`까지다. `order`가 끝나면 남은 작업을 선언 순서대로 마저 돌린다.
 * 타이머를 쓰지 않으므로 같은 입력은 항상 같은 결과와 같은 `trace`를 낸다.
 */
export async function runSchedule<T>(
  tasks: Record<string, (gate: Gate) => Promise<T>>,
  order: readonly string[],
): Promise<ScheduleResult<T>> {
  const names = Object.keys(tasks)
  const states = new Map<string, TaskState>()
  const outcomes: Record<string, TaskOutcome<T>> = {}
  const trace: string[] = []

  for (const name of names) states.set(name, { paused: null, waiter: null, done: false, started: false })

  const step = (name: string): Promise<void> => {
    const st = states.get(name)
    if (!st) throw new Error(`Unknown task: ${name}`)
    return new Promise<void>((resolve) => {
      st.waiter = resolve
      if (!st.started) {
        st.started = true
        const gate: Gate = (label) =>
          new Promise<void>((res) => {
            st.paused = res
            trace.push(`${name}@${label}`)
            const w = st.waiter
            st.waiter = null
            w?.()
          })
        tasks[name](gate).then(
          (value) => finish(name, st, { ok: true, value }),
          (error: unknown) => finish(name, st, { ok: false, error }),
        )
      } else if (st.paused) {
        const p = st.paused
        st.paused = null
        p()
      }
    })
  }
  const finish = (name: string, st: TaskState, outcome: TaskOutcome<T>) => {
    st.done = true
    outcomes[name] = outcome
    trace.push(`${name}@done`)
    const w = st.waiter
    st.waiter = null
    w?.()
  }

  for (const name of order) {
    const st = states.get(name)
    if (!st) throw new Error(`Unknown task in order: ${name}`)
    if (st.done) continue
    await step(name)
  }
  while (names.some((n) => !states.get(n)?.done)) {
    for (const name of names) {
      if (!states.get(name)?.done) await step(name)
    }
  }
  return { outcomes, trace }
}

/** 작업별 단계 수가 주어졌을 때 가능한 모든 실행 순서(중복 순열)를 만든다. 시작 단계도 한 단계로 센다. */
export function allOrders(stepCounts: Record<string, number>): string[][] {
  const names = Object.keys(stepCounts)
  const left = { ...stepCounts }
  const out: string[][] = []
  const cur: string[] = []
  const walk = () => {
    if (names.every((n) => left[n] === 0)) {
      out.push([...cur])
      return
    }
    for (const n of names) {
      if (left[n] === 0) continue
      left[n] -= 1
      cur.push(n)
      walk()
      cur.pop()
      left[n] += 1
    }
  }
  walk()
  return out
}

// ---- 테이블 ----

type Shared = {
  items: Map<string, Item>
  /** 항목 키 → 잠근 트랜잭션 번호 */
  locks: Map<string, number>
  nextTxId: number
  calls: { getItem: number; query: number; transactWrite: number; singleWrite: number }
}

export type QueryParams = {
  pk: string
  skPrefix?: string
  skFrom?: string
  skTo?: string
  /** 기본 오름차순 */
  ascending?: boolean
  limit?: number
  /** 이전 응답의 `lastEvaluatedKey`. 이 항목 다음부터 읽는다 */
  exclusiveStartKey?: ItemKey
}
export type QueryResult = { items: Item[]; lastEvaluatedKey?: ItemKey }

const keyOf = (k: ItemKey) => `${k.pk}\u0000${k.sk}`
const clone = <T>(v: T): T => structuredClone(v)

export class InMemoryTable {
  private readonly s: Shared
  private readonly gate: Gate | undefined

  constructor(shared?: Shared, gate?: Gate) {
    this.s = shared ?? {
      items: new Map(),
      locks: new Map(),
      nextTxId: 1,
      calls: { getItem: 0, query: 0, transactWrite: 0, singleWrite: 0 },
    }
    this.gate = gate
  }

  /** 같은 데이터를 공유하면서 `gate` 지점에서 스케줄러에 멈추는 뷰. */
  withGate(gate: Gate): InMemoryTable {
    return new InMemoryTable(this.s, gate)
  }

  /** 호출 횟수. 동의 부족 시 `Query` 0회 같은 단언에 쓴다. */
  get calls(): Readonly<Shared['calls']> {
    return this.s.calls
  }

  /** 테스트용 직접 시딩. 조건과 잠금을 거치지 않는다. */
  seed(item: Item): void {
    this.s.items.set(keyOf(item), clone(item))
  }

  /** 테스트용 전체 덤프(정렬됨). */
  dump(): Item[] {
    return [...this.s.items.values()].sort(compareItems).map(clone)
  }

  async getItem(key: ItemKey): Promise<Item | undefined> {
    await this.gate?.('getItem')
    this.s.calls.getItem += 1
    const found = this.s.items.get(keyOf(key))
    return found ? clone(found) : undefined
  }

  async query(p: QueryParams): Promise<QueryResult> {
    await this.gate?.('query')
    this.s.calls.query += 1
    let rows = [...this.s.items.values()].filter((i) => i.pk === p.pk)
    if (p.skPrefix !== undefined) rows = rows.filter((i) => i.sk.startsWith(p.skPrefix as string))
    if (p.skFrom !== undefined) rows = rows.filter((i) => i.sk >= (p.skFrom as string))
    if (p.skTo !== undefined) rows = rows.filter((i) => i.sk <= (p.skTo as string))
    rows.sort(compareItems)
    if (p.ascending === false) rows.reverse()
    if (p.exclusiveStartKey) {
      const start = p.exclusiveStartKey.sk
      rows = rows.filter((i) => (p.ascending === false ? i.sk < start : i.sk > start))
    }
    let lastEvaluatedKey: ItemKey | undefined
    if (p.limit !== undefined && rows.length > p.limit) {
      rows = rows.slice(0, p.limit)
      const last = rows[rows.length - 1]
      lastEvaluatedKey = last ? { pk: last.pk, sk: last.sk } : undefined
    }
    return { items: rows.map(clone), lastEvaluatedKey }
  }

  // ---- 단일 쓰기: 한 항목짜리 원자 작업. 진행 중 트랜잭션과 겹치면 TransactionConflictError ----

  async putItem(item: Item, opts: { condition?: Condition } = {}): Promise<void> {
    await this.single('putItem', item, opts.condition, () => clone(item))
  }

  async deleteItem(key: ItemKey, opts: { condition?: Condition } = {}): Promise<void> {
    await this.single('deleteItem', key, opts.condition, () => undefined)
  }

  async updateItem(key: ItemKey, update: (existing: Item | undefined) => Item, opts: { condition?: Condition } = {}): Promise<void> {
    await this.single('updateItem', key, opts.condition, (old) => checkedUpdate(key, update, old))
  }

  private async single(
    label: string,
    key: ItemKey,
    condition: Condition | undefined,
    next: (old: Item | undefined) => Item | undefined,
  ): Promise<void> {
    await this.gate?.(label)
    this.s.calls.singleWrite += 1
    const k = keyOf(key)
    if (this.s.locks.has(k)) throw new TransactionConflictError()
    const old = this.s.items.get(k)
    if (condition && !condition(old ? clone(old) : undefined)) throw new ConditionalCheckFailedError()
    const value = next(old ? clone(old) : undefined)
    if (value === undefined) this.s.items.delete(k)
    else this.s.items.set(k, value)
  }

  // ---- 트랜잭션 ----

  /**
   * 단계: (1) `transact:prepare` 지점, (2) 항목 잠금(겹치면 `TransactionConflict`로 취소),
   * (3) `transact:commit` 지점(잠금을 쥔 채 멈출 수 있다), (4) 조건을 한꺼번에 평가,
   * (5) 모두 참이면 한 번에 적용하고 잠금을 푼다. 어느 하나라도 거짓이면 아무것도 쓰지 않는다.
   */
  async transactWrite(ops: readonly TransactOp[]): Promise<void> {
    validateOps(ops)
    await this.gate?.('transact:prepare')
    this.s.calls.transactWrite += 1

    const keys = ops.map((op) => keyOf(opKey(op)))
    const conflicts = keys.map((k) => this.s.locks.has(k))
    if (conflicts.some(Boolean)) {
      throw new TransactionCanceledError(conflicts.map((c) => ({ code: c ? 'TransactionConflict' : 'None' })))
    }
    const txId = this.s.nextTxId++
    for (const k of keys) this.s.locks.set(k, txId)
    try {
      await this.gate?.('transact:commit')
      this.commit(ops, keys)
    } finally {
      for (const k of keys) if (this.s.locks.get(k) === txId) this.s.locks.delete(k)
    }
  }

  private commit(ops: readonly TransactOp[], keys: readonly string[]): void {
    const reasons: CancellationReason[] = ops.map((op, i) => {
      const old = this.s.items.get(keys[i] as string)
      const cond = op.condition
      if (cond && !cond(old ? clone(old) : undefined)) {
        return op.returnOldOnFailure && old ? { code: 'ConditionalCheckFailed', item: clone(old) } : { code: 'ConditionalCheckFailed' }
      }
      return { code: 'None' }
    })
    const next: Array<Item | undefined> = []
    ops.forEach((op, i) => {
      if (reasons[i]?.code !== 'None') return next.push(undefined)
      const old = this.s.items.get(keys[i] as string)
      try {
        if (op.type === 'Put') next.push(clone(op.item))
        else if (op.type === 'Update') next.push(checkedUpdate(op.key, op.update, old ? clone(old) : undefined))
        else next.push(undefined)
      } catch (e) {
        if (!(e instanceof ValidationError)) throw e
        reasons[i] = { code: 'ValidationError' }
        next.push(undefined)
      }
    })
    if (reasons.some((r) => r.code !== 'None')) throw new TransactionCanceledError(reasons)
    ops.forEach((op, i) => {
      const k = keys[i] as string
      if (op.type === 'Put' || op.type === 'Update') this.s.items.set(k, next[i] as Item)
      else if (op.type === 'Delete') this.s.items.delete(k)
    })
  }
}

function opKey(op: TransactOp): ItemKey {
  return op.type === 'Put' ? { pk: op.item.pk, sk: op.item.sk } : op.key
}

function validateOps(ops: readonly TransactOp[]): void {
  if (ops.length === 0) throw new ValidationError('Transaction must include at least one operation')
  if (ops.length > MAX_TRANSACT_OPS) throw new ValidationError(`Transaction cannot include more than ${MAX_TRANSACT_OPS} operations`)
  const seen = new Set<string>()
  for (const op of ops) {
    const k = keyOf(opKey(op))
    if (seen.has(k)) throw new ValidationError('Transaction request cannot include multiple operations on one item')
    seen.add(k)
  }
}

function checkedUpdate(key: ItemKey, update: (existing: Item | undefined) => Item, old: Item | undefined): Item {
  const result = update(old)
  if (result.pk !== key.pk || result.sk !== key.sk) throw new ValidationError('Update cannot change the key attributes')
  return clone(result)
}

function compareItems(a: Item, b: Item): number {
  if (a.pk !== b.pk) return a.pk < b.pk ? -1 : 1
  return a.sk < b.sk ? -1 : a.sk > b.sk ? 1 : 0
}

// ---- 저장소 (포트 구현) ----

export type InMemoryRecordStoreOptions = Partial<PutConfig> & {
  /** 동시에 가질 수 있는 purge 수. 기본은 `MEMBER_LIMITS.maxActivePurges` */
  maxActivePurges?: number
  /** 기록 정렬 키의 무작위 부분. 테스트에서 고정한다 */
  rand8?: () => string
  /** 삭제 작업의 백오프와 연속 실패 한도. `recordFailure`가 필요로 한다. 운영 기본값은 없다 (D-11) */
  pendingJobs?: Partial<PendingJobsConfig>
  /** `listJobs`의 페이지 크기. 여러 페이지 순회를 시험할 때만 쓴다 */
  pendingPageSize?: number
  /** purge 슬라이스의 페이지 크기, 임대 시간, 동시 처리 수. `runPurgeSlice`가 필요로 한다. 운영 기본값은 없다 (D-11) */
  purge?: Partial<PurgeSliceConfig>
  /** 현재 시각(에폭 ms). 슬라이스 예산 계산에 쓴다. 기본은 `Date.now` */
  now?: () => number
  /** 계정 삭제의 `COGNITO` 단계가 쓰는 포트. 없으면 `runAccountSlice`가 던진다. 테스트는 가짜를 넘긴다 */
  cognito?: CognitoAdmin
}

const PUT_MAX_ATTEMPTS = 3

/**
 * 테스트용 저장소. 위 `InMemoryTable` 위에 포트 메서드를 얹는다. 지금은 `setConsent`만 구현한다.
 * 쓰기는 운영 구현과 같은 모양(트랜잭션, 같은 조건 의미)으로 보낸다.
 */
export class InMemoryRecordStore
  implements
    Pick<RecordWriter, 'setConsent' | 'putRecord' | 'deleteRecord' | 'beginPurge' | 'requestAccountDeletion'>,
    DeletionExecutor
{
  readonly table: InMemoryTable
  private readonly pendingConfig: Partial<PendingJobsConfig> | undefined
  private readonly pendingPageSize: number | undefined
  private readonly purgeConfig: Partial<PurgeSliceConfig> | undefined
  private readonly nowMs: () => number
  private readonly cognito: CognitoAdmin | undefined
  private readonly maxActivePurges: number
  private readonly putConfig: Partial<PutConfig>
  private readonly rand8: (() => string) | undefined

  constructor(table: InMemoryTable, options: InMemoryRecordStoreOptions = {}) {
    this.table = table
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

  /** 계정 삭제의 `RECORDS`와 `COGNITO` 단계. 순회와 종료 판정은 `runAccountSliceCore`가 맡고 여기서는 테이블 접근만 한다. */
  async runAccountSlice(job: PendingJob, owner: string, budgetMs: number): Promise<SliceResult> {
    if (this.cognito === undefined) throw new Error('CognitoNotConfigured')
    return runAccountSliceCore(job, owner, budgetMs, this.accountIo(), requirePurgeSliceConfig(this.purgeConfig), this.cognito, this.nowMs)
  }

  private accountIo(): AccountSliceIo {
    const table = this.table
    return {
      queryPage: async (sub, limit, exclusiveStartSk) => {
        const pk = userPk(sub)
        const out = await table.query({
          pk,
          limit,
          exclusiveStartKey: exclusiveStartSk !== undefined ? { pk, sk: exclusiveStartSk } : undefined,
        })
        return {
          sks: out.items.map((i) => i.sk).filter((sk) => sk !== SK.meta && sk !== SK.tomb),
          lastSk: out.lastEvaluatedKey?.sk,
        }
      },
      deleteItems: async (sub, sks) => {
        for (const sk of sks) await table.deleteItem({ pk: userPk(sub), sk })
      },
      listPurgeJobSks: async (sub) => {
        const sks: string[] = []
        let exclusiveStartKey: ItemKey | undefined
        do {
          const page = await table.query({ pk: PENDING_PK, skPrefix: `${SK.purgePrefix}${sub}#`, exclusiveStartKey })
          for (const item of page.items) sks.push(item.sk)
          exclusiveStartKey = page.lastEvaluatedKey
        } while (exclusiveStartKey !== undefined)
        return sks
      },
      deletePendingBySk: (sk) => table.deleteItem({ pk: PENDING_PK, sk }),
      extendLease: (job, owner, nowMs, leaseMs) => this.extendLease(job, owner, nowMs, leaseMs),
      release: async (job, owner, nowMs) => {
        try {
          await table.updateItem({ pk: PENDING_PK, sk: job.sk }, (e) => applyAccountRelease(e as Item, nowMs), {
            condition: leaseOwnerPredicate(owner),
          })
          return true
        } catch (e) {
          if (e instanceof ConditionalCheckFailedError) return false
          throw e
        }
      },
    }
  }

  /**
   * 계정 삭제 최종 정리 (design 9.6.7). `TOMB` Put + `META` Delete + `PENDING` Delete를 한 트랜잭션으로 보낸다.
   * 취소되면 `TOMB`를 읽는다. 있으면 이미 끝난 것이므로 `PENDING`만 지우고 성공한다(`TOMB`는 바꾸지 않는다).
   * 임대를 잃었으면 아무것도 하지 않고 성공한다. 그 밖의 취소는 오류이며 재시도 대상이다.
   */
  async finalizeAccount(job: PendingJob, owner: string, tombExpiresAtSec: number): Promise<void> {
    const sub = parseAccountDeleteSk(job.sk)
    if (sub === null) throw new Error('InvalidAccountDeleteJob')
    const pk = userPk(sub)
    const pendingKey = { pk: PENDING_PK, sk: job.sk }
    const tomb = buildTombItem(sub, new Date(this.nowMs()).toISOString(), tombExpiresAtSec) as unknown as Item

    for (let attempt = 0; attempt < PUT_MAX_ATTEMPTS; attempt++) {
      try {
        await this.table.transactWrite([
          { type: 'Put', item: tomb, condition: notExists },
          { type: 'Delete', key: { pk, sk: SK.meta }, condition: finalizeMetaPredicate },
          { type: 'Delete', key: pendingKey, condition: leaseOwnerPredicate(owner) },
        ])
        return
      } catch (e) {
        if (!(e instanceof TransactionCanceledError)) throw e
        if (e.hasReason('TransactionConflict')) continue
        if ((await this.table.getItem({ pk, sk: SK.tomb })) !== undefined) {
          try {
            await this.table.deleteItem(pendingKey, { condition: leaseOwnerPredicate(owner) })
          } catch (inner) {
            if (!(inner instanceof ConditionalCheckFailedError)) throw inner
          }
          return
        }
        // 임대를 잃었다. 다른 워커가 이어서 한다
        if (e.reasons[2]?.code === 'ConditionalCheckFailed') return
        throw new Error('FinalizeFailed')
      }
    }
    throw new Error('TransactionConflict')
  }

  /** purge 한 슬라이스 (design 9.6.5). 순회와 종료 판정은 `runPurgeSliceCore`가 맡고 여기서는 테이블 접근만 한다. */
  async runPurgeSlice(job: PendingJob, owner: string, budgetMs: number): Promise<SliceResult> {
    return runPurgeSliceCore(job, owner, budgetMs, this.purgeIo(), requirePurgeSliceConfig(this.purgeConfig), this.nowMs)
  }

  private purgeIo(): PurgeSliceIo {
    const table = this.table
    const pendingKey = (job: PendingJob) => ({ pk: PENDING_PK, sk: job.sk })
    return {
      readJob: (sk) => table.getItem({ pk: PENDING_PK, sk }),
      readAccount: (sub) => table.getItem({ pk: userPk(sub), sk: SK.meta }),
      queryPage: async (q) => {
        const out = await table.query({
          pk: q.pk,
          skFrom: q.skFrom,
          skTo: q.skTo,
          limit: q.limit,
          exclusiveStartKey: q.exclusiveStartSk !== undefined ? { pk: q.pk, sk: q.exclusiveStartSk } : undefined,
        })
        return {
          sks: out.items.filter((i) => typeof i.createdAt === 'string' && i.createdAt <= q.cutoff).map((i) => i.sk),
          lastSk: out.lastEvaluatedKey?.sk,
        }
      },
      deleteIfNotNewer: async (pk, sk, cutoff) => {
        try {
          await table.deleteItem({ pk, sk }, { condition: (e) => e !== undefined && typeof e.createdAt === 'string' && e.createdAt <= cutoff })
          return true
        } catch (e) {
          if (e instanceof ConditionalCheckFailedError) return false
          throw e
        }
      },
      saveProgress: async (job, owner, progress, leaseMs) => {
        try {
          await table.updateItem(pendingKey(job), (e) => applyPurgeProgress(e as Item, progress, leaseMs), {
            condition: leaseOwnerPredicate(owner),
          })
          return true
        } catch (e) {
          if (e instanceof ConditionalCheckFailedError) return false
          throw e
        }
      },
      release: async (job, owner, progress) => {
        try {
          await table.updateItem(pendingKey(job), (e) => applyPurgeRelease(e as Item, progress), {
            condition: leaseOwnerPredicate(owner),
          })
          return true
        } catch (e) {
          if (e instanceof ConditionalCheckFailedError) return false
          throw e
        }
      },
      deletePending: async (job, owner) => {
        try {
          await table.deleteItem(pendingKey(job), { condition: leaseOwnerPredicate(owner) })
        } catch (e) {
          if (e instanceof ConditionalCheckFailedError) return
          throw e
        }
      },
    }
  }

  /**
   * purge 완료 (design 9.6.7). `META` Update(`purges.<scopeKey>` 제거)와 `PENDING` Delete를 한 트랜잭션으로 보낸다.
   * 이미 끝났거나(`PENDING` 없음) 임대를 잃었으면 아무것도 하지 않고 성공한다. `META`에 그 범위가 없으면 `PENDING`만 지운다.
   */
  async completePurge(job: PendingJob, owner: string): Promise<void> {
    const ref = parsePurgeSk(job.sk)
    if (ref === null) throw new Error('InvalidPurgeJob')
    const metaKey = { pk: userPk(ref.sub), sk: SK.meta }
    const pendingKey = { pk: PENDING_PK, sk: job.sk }

    for (let attempt = 0; attempt < PUT_MAX_ATTEMPTS; attempt++) {
      try {
        await this.table.transactWrite([
          {
            type: 'Update',
            key: metaKey,
            update: (e) => removeMapEntry(e as Item, 'purges', ref.scopeKey),
            condition: purgeEntryPredicate(ref.scopeKey, job.jobId),
          },
          { type: 'Delete', key: pendingKey, condition: leaseOwnerPredicate(owner) },
        ])
        return
      } catch (e) {
        if (!(e instanceof TransactionCanceledError)) throw e
        if (e.hasReason('TransactionConflict')) continue
        // 임대를 잃었거나 이미 끝났다. 다른 워커가 마치거나 이미 마쳤다
        if (e.reasons[1]?.code === 'ConditionalCheckFailed') return
        // `META`에 그 범위가 없다(이미 제거됨). 자기 `PENDING`만 지운다
        try {
          await this.table.deleteItem(pendingKey, { condition: leaseOwnerPredicate(owner) })
        } catch (inner) {
          if (!(inner instanceof ConditionalCheckFailedError)) throw inner
        }
        return
      }
    }
    throw new Error('TransactionConflict')
  }

  /** `PENDING` 파티션 전체를 읽는다. `lastEvaluatedKey`가 없어질 때까지 모든 페이지를 순회한다. */
  async listJobs(): Promise<PendingJob[]> {
    const jobs: PendingJob[] = []
    let exclusiveStartKey: ItemKey | undefined
    do {
      const page = await this.table.query({ pk: PENDING_PK, limit: this.pendingPageSize, exclusiveStartKey })
      for (const item of page.items) {
        const job = jobFromItem(item)
        if (job) jobs.push(job)
      }
      exclusiveStartKey = page.lastEvaluatedKey
    } while (exclusiveStartKey !== undefined)
    return jobs
  }

  /** 조건부 Update로 임대를 얻는다. 이미 임대 중이거나 `nextAttemptAt` 전이면 null이다. */
  async tryAcquireLease(job: PendingJob, owner: string, nowMs: number, leaseMs: number): Promise<PendingJob | null> {
    let acquired: Item | undefined
    try {
      await this.table.updateItem(
        { pk: PENDING_PK, sk: job.sk },
        (e) => {
          acquired = applyAcquire(e as Item, owner, nowMs, leaseMs)
          return acquired
        },
        { condition: acquirePredicate(nowMs) },
      )
    } catch (e) {
      if (e instanceof ConditionalCheckFailedError || e instanceof TransactionConflictError) return null
      throw e
    }
    return acquired ? jobFromItem(acquired) : null
  }

  /** `leaseOwner`가 나일 때만 `leaseUntil`을 늘린다. 임대를 잃었으면 false이며 호출자는 작업을 즉시 중단한다. */
  async extendLease(job: PendingJob, owner: string, nowMs: number, leaseMs: number): Promise<boolean> {
    try {
      await this.table.updateItem({ pk: PENDING_PK, sk: job.sk }, (e) => applyExtend(e as Item, nowMs, leaseMs), {
        condition: leaseOwnerPredicate(owner),
      })
      return true
    } catch (e) {
      if (e instanceof ConditionalCheckFailedError) return false
      throw e
    }
  }

  /**
   * 임대 조건 아래에서 실패를 기록한다. 임대를 잃었으면(다른 워커가 인수) 아무것도 쓰지 않는다.
   * `job`은 `tryAcquireLease`가 돌려준 작업이어야 한다(`failureCount` 기준).
   */
  async recordFailure(job: PendingJob, owner: string, err: { code: string; name: string }, nowMs: number): Promise<void> {
    const plan = planFailure(job.failureCount, err, nowMs, requirePendingJobsConfig(this.pendingConfig))
    try {
      await this.table.updateItem({ pk: PENDING_PK, sk: job.sk }, (e) => applyFailure(e as Item, plan), {
        condition: leaseOwnerPredicate(owner),
      })
    } catch (e) {
      if (e instanceof ConditionalCheckFailedError) return
      throw e
    }
  }

  /**
   * 기록 생성 (design 3.7.4 `putRecord`). `META` `WRITE_GUARD` 확인과 기록 Put을 한 트랜잭션으로 보낸다.
   * 기록 Put은 `attribute_not_exists(sk)`다. 아키타입과 운세는 키에 무작위 부분이 있어 항상 새로 만들어지고,
   * 미션은 키가 결정적이라 이미 있으면 `created: false`다.
   */
  async putRecord(ctx: MemberContext, req: PutRecordRequest, now: string): Promise<PutResult> {
    const sub = ctx.userId
    const config = requirePutConfig(this.putConfig)
    const plan = planPut(sub, req, now, config, this.rand8)
    const metaKey = { pk: userPk(sub), sk: SK.meta }

    for (let attempt = 0; attempt < PUT_MAX_ATTEMPTS; attempt++) {
      try {
        await this.table.transactWrite([
          { type: 'ConditionCheck', key: metaKey, condition: writePredicate(plan.allowedVersions), returnOldOnFailure: true },
          { type: 'Put', item: plan.item, condition: notExists },
        ])
        return { ok: true, id: plan.id, created: true }
      } catch (e) {
        if (!(e instanceof TransactionCanceledError)) throw e
        const [metaReason, putReason] = e.reasons
        if (metaReason?.code === 'ConditionalCheckFailed') {
          const current = metaReason.item ?? (await this.table.getItem(metaKey))
          if (current !== undefined) return refusalFromMeta(classifyMetaItem(current, 'WRITE_GUARD', plan.allowedVersions))
          const tomb = await this.table.getItem({ pk: metaKey.pk, sk: SK.tomb })
          return { ok: false, reason: tomb !== undefined ? 'UNAUTHORIZED' : 'CONSENT_REQUIRED' }
        }
        if (putReason?.code === 'ConditionalCheckFailed') return { ok: true, id: plan.id, created: false }
        if (!e.hasReason('TransactionConflict')) throw e
      }
    }
    return { ok: false, reason: 'CONFLICT' }
  }

  /**
   * 기록 한 건 삭제 (design 3.7.4 `deleteRecord`). `META` `ACTIVE_GUARD` 확인과 기록 Delete를 한 트랜잭션으로 보낸다.
   * 저장 동의는 요구하지 않는다. 없는 항목도 성공이다(멱등).
   */
  async deleteRecord(ctx: MemberContext, kind: RecordKind, id: string): Promise<DeleteResult> {
    const sk = deleteTargetSk(kind, id)
    if (sk === null) return { ok: true }
    const sub = ctx.userId
    const metaKey = { pk: userPk(sub), sk: SK.meta }

    for (let attempt = 0; attempt < PUT_MAX_ATTEMPTS; attempt++) {
      try {
        await this.table.transactWrite([
          { type: 'ConditionCheck', key: metaKey, condition: activePredicate, returnOldOnFailure: true },
          { type: 'Delete', key: { pk: metaKey.pk, sk } },
        ])
        return { ok: true }
      } catch (e) {
        if (!(e instanceof TransactionCanceledError)) throw e
        const [metaReason] = e.reasons
        if (metaReason?.code === 'ConditionalCheckFailed') {
          const current = metaReason.item ?? (await this.table.getItem(metaKey))
          if (current !== undefined) return deleteResultFromMeta(classifyMetaItem(current, 'ACTIVE_GUARD', []))
          const tomb = await this.table.getItem({ pk: metaKey.pk, sk: SK.tomb })
          return tomb !== undefined ? { ok: false, reason: 'UNAUTHORIZED' } : { ok: true }
        }
        if (!e.hasReason('TransactionConflict')) throw e
      }
    }
    return { ok: false, reason: 'CONFLICT' }
  }

  /** 대량 삭제 시작 (design 3.7.4 `beginPurge`). 운영 구현과 같은 두 항목을 한 트랜잭션으로 쓴다. 기록은 지우지 않는다. */
  beginPurge(ctx: MemberContext, scope: PurgeScope, now: string): Promise<BeginPurgeResult> {
    const sub = ctx.userId
    const metaKey = { pk: userPk(sub), sk: SK.meta }

    return runBeginPurge(
      sub,
      scope,
      now,
      {
        write: async (plan) => {
          for (let attempt = 0; attempt < PUT_MAX_ATTEMPTS; attempt++) {
            try {
              await this.table.transactWrite([
                {
                  type: 'Update',
                  key: metaKey,
                  update: (e) => setMapEntry(e as Item, 'purges', plan.scopeKey, plan.entry),
                  condition: purgeBeginPredicate(plan.scopeKey, this.maxActivePurges),
                  returnOldOnFailure: true,
                },
                {
                  type: 'Put',
                  item: buildPurgeJobItem(sub, purgeSk(sub, plan.scopeKey), plan.entry, plan.nextAttemptAtMs) as unknown as Item,
                  condition: notExists,
                },
              ])
              return { type: 'OK' }
            } catch (e) {
              if (!(e instanceof TransactionCanceledError)) throw e
              if (e.reasons[0]?.code === 'TransactionConflict') continue
              return { type: 'FAILED', current: e.reasons[0]?.item ?? (await this.table.getItem(metaKey)) }
            }
          }
          return { type: 'CONFLICT' }
        },
        hasTomb: async () => (await this.table.getItem({ pk: metaKey.pk, sk: SK.tomb })) !== undefined,
      },
      this.maxActivePurges,
    )
  }

  /**
   * 계정 삭제 요청 (design 3.7.4 `requestAccountDeletion`). `META` Update(upsert, `DELETE_BEGIN_GUARD`), `PENDING` Put,
   * `TOMB` ConditionCheck를 한 트랜잭션으로 보낸다. 세 항목은 서로 다르다. `META`가 없으면 최소 `DELETING` 항목을 만든다.
   */
  requestAccountDeletion(ctx: MemberContext, now: string): Promise<RequestDeletionResult> {
    const sub = ctx.userId
    const pk = userPk(sub)

    return runRequestAccountDeletion(sub, now, {
      write: async (plan) => {
        for (let attempt = 0; attempt < PUT_MAX_ATTEMPTS; attempt++) {
          try {
            await this.table.transactWrite([
              {
                type: 'Update',
                key: { pk, sk: SK.meta },
                update: (e) => applyDeleteBegin(e, plan),
                condition: deleteBeginPredicate,
                returnOldOnFailure: true,
              },
              { type: 'Put', item: plan.pending as unknown as Item, condition: notExists },
              { type: 'ConditionCheck', key: { pk, sk: SK.tomb }, condition: notExists },
            ])
            return { type: 'OK' }
          } catch (e) {
            if (!(e instanceof TransactionCanceledError)) throw e
            const [metaReason, pendingReason, tombReason] = e.reasons
            if (tombReason?.code === 'ConditionalCheckFailed') return { type: 'TOMB' }
            if (pendingReason?.code === 'ConditionalCheckFailed') return { type: 'EXISTS' }
            if (metaReason?.code === 'ConditionalCheckFailed') return { type: 'BLOCKED' }
            if (!e.hasReason('TransactionConflict')) throw e
          }
        }
        return { type: 'CONFLICT' }
      },
      readPending: (sk) => this.table.getItem({ pk: PENDING_PK, sk }),
    })
  }

  setConsent(ctx: MemberContext, req: ConsentChange, now: string): Promise<ConsentChangeResult> {
    const sub = ctx.userId
    const pk = userPk(sub)
    const metaKey = { pk, sk: SK.meta }
    const tombKey = { pk, sk: SK.tomb }

    return runSetConsent(
      sub,
      req,
      now,
      {
        readMeta: () => this.table.getItem(metaKey),
        writeFirst: async (plan) => {
          try {
            await this.table.transactWrite([
              { type: 'Put', item: plan.meta as unknown as Item, condition: notExists, returnOldOnFailure: true },
              { type: 'Put', item: plan.history as unknown as Item, condition: notExists },
              { type: 'ConditionCheck', key: tombKey, condition: notExists, returnOldOnFailure: true },
            ])
            return 'OK'
          } catch (e) {
            if (!(e instanceof TransactionCanceledError)) throw e
            if (e.reasons[2]?.code === 'ConditionalCheckFailed') return 'TOMB'
            return e.reasons[0]?.code === 'ConditionalCheckFailed' ? 'META_EXISTS' : 'CONFLICT'
          }
        },
        writeUpdate: async (plan) => {
          const { purge } = plan
          const ops: TransactOp[] = [
            {
              type: 'Update',
              key: metaKey,
              update: (e) => {
                const next: Item = { ...(e as Item), [req.kind]: plan.slot, rev: plan.rev + 1 }
                return purge ? setMapEntry(next, 'purges', purge.scopeKey, purge.entry) : next
              },
              condition: purge
                ? allOf(consentUpdatePredicate(plan.rev), purgeBeginPredicate(purge.scopeKey, this.maxActivePurges))
                : consentUpdatePredicate(plan.rev),
              returnOldOnFailure: true,
            },
            { type: 'Put', item: plan.history as unknown as Item, condition: notExists },
          ]
          if (purge) {
            const sk = purgeSk(sub, purge.scopeKey)
            ops.push({
              type: 'Put',
              item: buildPurgeJobItem(sub, sk, purge.entry, Date.parse(purge.entry.cutoff) + PURGE_START_DELAY_MS) as unknown as Item,
              condition: notExists,
            })
          }
          try {
            await this.table.transactWrite(ops)
            return { type: 'OK' }
          } catch (e) {
            if (!(e instanceof TransactionCanceledError)) throw e
            if (e.reasons[0]?.code === 'TransactionConflict') return { type: 'CONFLICT' }
            const current = e.reasons[0]?.item ?? (await this.table.getItem(metaKey))
            return { type: 'FAILED', current }
          }
        },
      },
      this.maxActivePurges,
    )
  }
}
