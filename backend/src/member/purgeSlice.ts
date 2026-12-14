import { RECORD_KINDS } from '../../shared/memberContract'
import type { RecordKind } from '../../shared/memberContract'
import type { Item } from './inMemoryRecordStore'
import { SK, kindOfSk, userPk } from './keys'
import { scopeToSkRange } from './readers'
import type { PendingJob, SliceResult } from './recordStore'

/**
 * purge 작업 한 슬라이스의 실행 규칙 (design 9.6.3, 9.6.5, 9.6.7). 두 저장소 구현(InMemory, Dynamo)이
 * 같은 순회, 같은 재개, 같은 종료 판정을 쓰도록 한 곳에 둔다. DynamoDB를 호출하지 않으며 입출력은 `PurgeSliceIo`로 받는다.
 *
 * 슬라이스는 종류 접두사별 범위(`scopeToSkRange`)를 정렬 키 순으로 한 페이지씩 읽고,
 * 페이지마다 `createdAt <= cutoff` 조건부 삭제를 보낸 뒤 진행(`resumeSk`, `processedCount`)을 임대 조건으로 저장한다.
 * 범위 끝까지 한 번 훑으면 끝난다. 중간에서 재개한 훑기가 끝난 경우에는 처음부터 한 번 더 훑어(검증 훑기) 놓친 것이 없음을 확인한다.
 */

/** 항목별 조건부 삭제의 동시 처리 상한 (design 9.6.5 4번) */
export const MAX_PURGE_CONCURRENCY = 10

export type PurgeSliceConfig = {
  /** 한 페이지에서 읽는 항목 수(`Query`의 `Limit`). 설계 추천값은 약 100 */
  pageSize: number
  /** 페이지마다 갱신하는 임대 시간(ms) */
  leaseMs: number
  /** 조건부 삭제의 동시 처리 수. 기본과 상한은 10 */
  concurrency: number
}

/** 설정이 없거나 값이 올바르지 않으면 던진다. 운영 기본값을 두지 않기 위해서다. 동시 처리 수만 기본 10이다. */
export function requirePurgeSliceConfig(config: Partial<PurgeSliceConfig> | undefined): PurgeSliceConfig {
  const { pageSize, leaseMs } = config ?? {}
  const concurrency = config?.concurrency ?? MAX_PURGE_CONCURRENCY
  if (
    typeof pageSize !== 'number' ||
    typeof leaseMs !== 'number' ||
    !Number.isInteger(pageSize) ||
    pageSize < 1 ||
    !(leaseMs > 0) ||
    !Number.isInteger(concurrency) ||
    concurrency < 1 ||
    concurrency > MAX_PURGE_CONCURRENCY
  ) {
    throw new Error('InvalidPurgeSliceConfig')
  }
  return { pageSize, leaseMs, concurrency }
}

// ---- 작업 항목 해석 ----

/** `PURGE#<sub>#<scopeKey>`를 나눈다. `sub`에는 `#`이 없으므로 첫 `#`에서 자른다. */
export function parsePurgeSk(sk: string): { sub: string; scopeKey: string } | null {
  if (!sk.startsWith(SK.purgePrefix)) return null
  const rest = sk.slice(SK.purgePrefix.length)
  const at = rest.indexOf('#')
  if (at < 1 || at === rest.length - 1) return null
  return { sub: rest.slice(0, at), scopeKey: rest.slice(at + 1) }
}

export type PurgeJobSpec = {
  sub: string
  scopeKey: string
  kinds: readonly RecordKind[]
  from: string | null
  to: string | null
  cutoff: string
  resumeSk: string | null
  processedCount: number
  /** 현재 훑기가 범위의 처음에서 시작했는가(슬라이스를 넘어 유지된다). 값이 없으면 `resumeSk`가 없을 때만 참이다 */
  passFromStart: boolean
  /** 지금 훑는 종류. 앞선 종류에 항목이 없어도 위치가 전진하도록 `resumeSk`와 따로 저장한다 */
  scanKind: RecordKind | null
}

const isMap = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const dateOrNull = (v: unknown): string | null | undefined => (v === null ? null : typeof v === 'string' ? v : undefined)

/** 저장된 `PURGE` 작업 항목을 해석한다. 모양이 맞지 않으면 null이다. */
export function parsePurgeJob(sk: string, item: Readonly<Record<string, unknown>>): PurgeJobSpec | null {
  const ref = parsePurgeSk(sk)
  if (ref === null || item.type !== 'PURGE' || typeof item.cutoff !== 'string' || !isMap(item.scope)) return null
  const { kind } = item.scope
  const from = dateOrNull(item.scope.from)
  const to = dateOrNull(item.scope.to)
  if (from === undefined || to === undefined) return null
  const kinds = kind === 'all' ? RECORD_KINDS : RECORD_KINDS.filter((k) => k === kind)
  if (kinds.length === 0) return null
  return {
    ...ref,
    kinds,
    from,
    to,
    cutoff: item.cutoff,
    resumeSk: typeof item.resumeSk === 'string' ? item.resumeSk : null,
    processedCount: typeof item.processedCount === 'number' && Number.isFinite(item.processedCount) ? item.processedCount : 0,
    passFromStart: item.passFromStart === true,
    scanKind: kinds.find((k) => k === item.scanKind) ?? null,
  }
}

/** 저장된 `resumeSk`가 이 범위 안에 있을 때만 쓴다. `resumeSk`는 최적화일 뿐이므로 어긋나면 처음부터 시작한다. */
function usableResume(spec: PurgeJobSpec): string | null {
  const sk = spec.resumeSk
  if (sk === null) return null
  const kind = kindOfSk(sk)
  if (kind === null || !spec.kinds.includes(kind)) return null
  const { skFrom, skTo } = scopeToSkRange(kind, spec.from, spec.to)
  return sk >= skFrom && sk <= skTo ? sk : null
}

// ---- 입출력 ----

export type PurgePageQuery = {
  pk: string
  skFrom: string
  skTo: string
  limit: number
  /** 이 정렬 키 다음부터 읽는다 */
  exclusiveStartSk?: string
  /** `createdAt <= cutoff`인 항목만 `sks`에 담는다 */
  cutoff: string
}

export type PurgePage = {
  /** 필터를 통과한 항목의 정렬 키 */
  sks: string[]
  /** 다음 페이지가 있으면 이번 페이지에서 마지막으로 평가한 항목의 정렬 키 */
  lastSk?: string
}

export type PurgeProgress = {
  resumeSk: string | null
  processedCount: number
  passFromStart: boolean
  scanKind: RecordKind
  nowMs: number
}

export interface PurgeSliceIo {
  /** `PENDING` 항목을 `ConsistentRead`로 읽는다. 없으면 undefined */
  readJob(sk: string): Promise<Readonly<Record<string, unknown>> | undefined>
  /** 사용자의 계정 항목을 `ConsistentRead`로 읽는다. 없으면 undefined */
  readAccount(sub: string): Promise<Readonly<Record<string, unknown>> | undefined>
  /** `ConsistentRead` `Query` 한 페이지 */
  queryPage(q: PurgePageQuery): Promise<PurgePage>
  /** `createdAt <= cutoff` 조건부 삭제. 지웠으면 true, 조건이 실패하면(없거나 cutoff 뒤에 다시 만든 기록) false */
  deleteIfNotNewer(pk: string, sk: string, cutoff: string): Promise<boolean>
  /** 임대 조건으로 진행과 임대를 저장하고 `consecutiveFailures`를 0으로 되돌린다. 임대를 잃었으면 false */
  saveProgress(job: PendingJob, owner: string, progress: PurgeProgress, leaseMs: number): Promise<boolean>
  /** 임대 조건으로 진행을 저장하고 임대를 풀며 `QUEUED`로 돌린다. 임대를 잃었으면 false */
  release(job: PendingJob, owner: string, progress: PurgeProgress): Promise<boolean>
  /** 임대 조건으로 `PENDING` 항목만 지운다. 조건이 실패해도 던지지 않는다 */
  deletePending(job: PendingJob, owner: string): Promise<void>
}

async function deletePage(io: PurgeSliceIo, pk: string, sks: readonly string[], cutoff: string, concurrency: number): Promise<number> {
  let deleted = 0
  for (let i = 0; i < sks.length; i += concurrency) {
    const results = await Promise.all(sks.slice(i, i + concurrency).map((sk) => io.deleteIfNotNewer(pk, sk, cutoff)))
    deleted += results.filter(Boolean).length
  }
  return deleted
}

/**
 * purge 한 슬라이스. `budgetMs`를 넘기면 현재 페이지까지 저장하고 임대를 풀어 `QUEUED`로 돌린다(`done: false`).
 * 한 페이지는 항상 처리하므로 예산이 0이어도 진행한다. 임대를 잃으면 즉시 멈춘다(`done: false`).
 * `done: true`이면 호출자가 `completePurge`를 실행한다.
 *
 * 사용자 계정이 삭제 중이거나 없으면 계정 삭제가 이 기록들을 지우므로 자기 `PENDING` 항목만 지우고 끝낸다 (9.6.7).
 */
export async function runPurgeSliceCore(
  job: PendingJob,
  owner: string,
  budgetMs: number,
  io: PurgeSliceIo,
  config: PurgeSliceConfig,
  now: () => number,
): Promise<SliceResult> {
  const stored = await io.readJob(job.sk)
  if (stored === undefined) return { done: true, deleted: 0 }
  const spec = parsePurgeJob(job.sk, stored)
  if (spec === null) throw new Error('InvalidPurgeJob')

  const account = await io.readAccount(spec.sub)
  if (account === undefined || account.state !== 'ACTIVE') {
    await io.deletePending(job, owner)
    return { done: true, deleted: 0 }
  }

  const pk = userPk(spec.sub)
  const startedAt = now()
  let deleted = 0
  let processed = spec.processedCount
  let cursor = usableResume(spec)
  // 처음부터 시작한 훑기만 "범위 전체를 한 번 훑었다"를 보장한다. 슬라이스를 넘어 이어지는 훑기도 시작 지점을 기억한다
  let fromStart = cursor === null || spec.passFromStart
  let kindIndex = 0
  if (spec.scanKind !== null) kindIndex = spec.kinds.indexOf(spec.scanKind)
  else if (cursor !== null) kindIndex = Math.max(0, spec.kinds.indexOf(kindOfSk(cursor) as RecordKind))
  // `resumeSk`는 같은 종류를 훑고 있을 때만 시작 위치로 쓴다
  let startSk: string | undefined = cursor !== null && kindOfSk(cursor) === spec.kinds[kindIndex] ? cursor : undefined

  for (;;) {
    const kind = spec.kinds[kindIndex] as RecordKind
    const { skFrom, skTo } = scopeToSkRange(kind, spec.from, spec.to)
    const page = await io.queryPage({ pk, skFrom, skTo, limit: config.pageSize, exclusiveStartSk: startSk, cutoff: spec.cutoff })
    const n = await deletePage(io, pk, page.sks, spec.cutoff, config.concurrency)
    deleted += n
    processed += n

    if (page.lastSk !== undefined) cursor = page.lastSk
    else if (page.sks.length > 0) cursor = page.sks[page.sks.length - 1] as string

    let moreInPass = true
    if (page.lastSk !== undefined) {
      startSk = page.lastSk
    } else if (kindIndex + 1 < spec.kinds.length) {
      kindIndex += 1
      startSk = undefined
    } else {
      moreInPass = false
    }
    let restart = false
    if (!moreInPass && !fromStart) {
      restart = true
      fromStart = true
      kindIndex = 0
      startSk = undefined
      cursor = null
    }
    const finished = !moreInPass && !restart

    const progress: PurgeProgress = { resumeSk: cursor, processedCount: processed, passFromStart: fromStart, scanKind: spec.kinds[kindIndex] as RecordKind, nowMs: now() }
    if (!(await io.saveProgress(job, owner, progress, config.leaseMs))) return { done: false, deleted }
    if (finished) return { done: true, deleted }

    if (now() - startedAt >= budgetMs) {
      await io.release(job, owner, { ...progress, nowMs: now() })
      return { done: false, deleted }
    }
  }
}

// ---- 조건과 갱신 (InMemory). Dynamo는 같은 뜻의 식을 쓴다 ----

type Existing = Readonly<Record<string, unknown>> | undefined

/** 완료 트랜잭션의 `META` 조건: `purges.<scopeKey>`가 있고 `jobId`가 같다 (9.6.7). */
export function purgeEntryPredicate(scopeKey: string, jobId: string): (existing: Existing) => boolean {
  return (e) => {
    if (e === undefined || !isMap(e.purges)) return false
    const entry = e.purges[scopeKey]
    return isMap(entry) && entry.jobId === jobId
  }
}

const isoOf = (ms: number) => new Date(ms).toISOString()

/** 페이지 진행 저장 뒤의 항목. 임대를 늘리고 연속 실패를 0으로 되돌린다 (9.6.3 규칙 3, 7). */
export function applyPurgeProgress(item: Item, p: PurgeProgress, leaseMs: number): Item {
  return {
    ...item,
    resumeSk: p.resumeSk,
    processedCount: p.processedCount,
    passFromStart: p.passFromStart,
    scanKind: p.scanKind,
    consecutiveFailures: 0,
    leaseUntil: p.nowMs + leaseMs,
    updatedAt: isoOf(p.nowMs),
  }
}

/** 슬라이스 종료(시간 예산 소진) 뒤의 항목. 임대를 풀고 `QUEUED`로 돌린다 (9.6.3 규칙 4). */
export function applyPurgeRelease(item: Item, p: PurgeProgress): Item {
  const next: Item = {
    ...item,
    status: 'QUEUED',
    resumeSk: p.resumeSk,
    processedCount: p.processedCount,
    passFromStart: p.passFromStart,
    scanKind: p.scanKind,
    updatedAt: isoOf(p.nowMs),
  }
  delete next.leaseOwner
  delete next.leaseUntil
  return next
}
