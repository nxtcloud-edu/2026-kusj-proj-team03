import type { Item } from './inMemoryRecordStore'
import type { DeletionExecutor, JobStatus, JobType, PendingJob } from './recordStore'

/**
 * `PENDING` 작업의 순수 규칙 (design 9.6.2, 9.6.3). 두 저장소 구현(InMemory, Dynamo)이 같은 판정과 같은 갱신 값을 쓰도록 한 곳에 둔다.
 * 이 파일은 DynamoDB를 호출하지 않는다. 저장소가 이 규칙을 조건부 쓰기로 옮긴다.
 *
 * 수치(백오프, 연속 실패 한도)는 모두 `PendingJobsConfig`로 주입받는다. 운영 값은 코드에 두지 않는다 (D-11).
 * 임대 시간은 포트 메서드의 인자(`leaseMs`)로 받는다.
 *
 * 상태: `QUEUED`(대기), `RUNNING`(임대 중), `FAILED`(직전 실행이 오류, `nextAttemptAt` 이후 재시도),
 * `NEEDS_ATTENTION`(연속 실패가 한도 이상. 포기하지 않고 상한 간격으로 계속 재시도). 설계 문서의 `RETRY_WAIT`이 `FAILED`다.
 */

export type PendingJobsConfig = {
  /** 첫 실패 뒤 기다리는 시간(ms) */
  backoffBaseMs: number
  /** 백오프의 상한(ms). `NEEDS_ATTENTION`도 이 간격으로 계속 재시도한다 */
  backoffCapMs: number
  /** 연속 실패가 이 값 이상이면 `NEEDS_ATTENTION` */
  maxConsecutiveFailures: number
}

/** 설정이 없거나 값이 올바르지 않으면 던진다. 운영 기본값을 두지 않기 위해서다. */
export function requirePendingJobsConfig(config: Partial<PendingJobsConfig> | undefined): PendingJobsConfig {
  const { backoffBaseMs, backoffCapMs, maxConsecutiveFailures } = config ?? {}
  if (
    typeof backoffBaseMs !== 'number' ||
    typeof backoffCapMs !== 'number' ||
    typeof maxConsecutiveFailures !== 'number' ||
    !(backoffBaseMs > 0) ||
    !(backoffCapMs >= backoffBaseMs) ||
    !Number.isInteger(maxConsecutiveFailures) ||
    maxConsecutiveFailures < 1
  ) {
    throw new Error('InvalidPendingJobsConfig')
  }
  return { backoffBaseMs, backoffCapMs, maxConsecutiveFailures }
}

/** `min(BACKOFF_BASE × 2^(failures − 1), BACKOFF_CAP)`. `failures`는 이번 실패를 포함한 연속 실패 횟수다 (9.6.3 규칙 7). */
export function backoffMs(consecutiveFailures: number, config: PendingJobsConfig): number {
  const n = Math.max(1, Math.floor(consecutiveFailures))
  return Math.min(config.backoffBaseMs * 2 ** (n - 1), config.backoffCapMs)
}

// ---- 항목 ↔ 작업 ----

const JOB_STATUSES: readonly JobStatus[] = ['QUEUED', 'RUNNING', 'FAILED', 'NEEDS_ATTENTION']
const JOB_TYPES: readonly JobType[] = ['ACCOUNT_DELETE', 'PURGE']

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined)

/** 저장 항목을 작업으로 바꾼다. 알아볼 수 없는 항목은 null이다(한 항목이 목록 전체를 막지 않게 건너뛴다). */
export function jobFromItem(item: Readonly<Record<string, unknown>>): PendingJob | null {
  const sk = str(item.sk)
  const type = JOB_TYPES.find((t) => t === item.type)
  const status = JOB_STATUSES.find((s) => s === item.status)
  const jobId = str(item.jobId)
  const requestedAt = str(item.requestedAt)
  if (sk === undefined || type === undefined || status === undefined || jobId === undefined || requestedAt === undefined) return null
  const job: PendingJob = { type, sk, jobId, status, requestedAt }
  const leaseOwner = str(item.leaseOwner)
  const leaseUntilMs = num(item.leaseUntil)
  const failureCount = num(item.consecutiveFailures)
  const nextAttemptAtMs = num(item.nextAttemptAt)
  const updatedAt = str(item.updatedAt)
  if (leaseOwner !== undefined) job.leaseOwner = leaseOwner
  if (leaseUntilMs !== undefined) job.leaseUntilMs = leaseUntilMs
  if (failureCount !== undefined) job.failureCount = failureCount
  if (nextAttemptAtMs !== undefined) job.nextAttemptAtMs = nextAttemptAtMs
  if (updatedAt !== undefined) job.updatedAt = updatedAt
  return job
}

/**
 * 실행 대상 판정 (9.6.3 규칙 1). `nextAttemptAt <= now`이고 임대가 없거나 만료(`leaseUntil < now`)다.
 * `nextAttemptAt`이 없는 항목은 조건부 쓰기의 조건과 같게 실행 대상이 아니다.
 */
export function isRunnable(job: PendingJob, nowMs: number): boolean {
  if (job.nextAttemptAtMs === undefined || job.nextAttemptAtMs > nowMs) return false
  return job.leaseUntilMs === undefined || job.leaseUntilMs < nowMs
}

/** 실행 대상만 `updatedAt`이 오래된 순으로 고른다. 입력은 바꾸지 않는다. 개수를 제한하지 않는다. */
export function selectRunnableJobs(jobs: readonly PendingJob[], nowMs: number): PendingJob[] {
  return jobs
    .filter((j) => isRunnable(j, nowMs))
    .sort((a, b) => {
      const au = a.updatedAt ?? ''
      const bu = b.updatedAt ?? ''
      if (au !== bu) return au < bu ? -1 : 1
      return a.sk < b.sk ? -1 : a.sk > b.sk ? 1 : 0
    })
}

// ---- 조건 (InMemory). Dynamo는 아래 식 상수가 같은 뜻이다 ----

type Existing = Readonly<Record<string, unknown>> | undefined

/** 임대 획득 조건: 항목이 있고 `nextAttemptAt <= now`이며 임대가 없거나 만료되었다. */
export function acquirePredicate(nowMs: number): (existing: Existing) => boolean {
  return (e) => {
    if (e === undefined) return false
    const next = num(e.nextAttemptAt)
    if (next === undefined || next > nowMs) return false
    const until = num(e.leaseUntil)
    return until === undefined || until < nowMs
  }
}

/** 임대 소유 조건: 항목이 있고 `leaseOwner`가 나다. */
export function leaseOwnerPredicate(owner: string): (existing: Existing) => boolean {
  return (e) => e !== undefined && e.leaseOwner === owner
}

// ---- 조건식 (Dynamo) ----

export const ACQUIRE_CONDITION =
  'attribute_exists(sk) AND nextAttemptAt <= :now AND (attribute_not_exists(leaseUntil) OR leaseUntil < :now)'
export const LEASE_OWNER_CONDITION = 'attribute_exists(sk) AND leaseOwner = :me'

// ---- 갱신 값 ----

const isoOf = (ms: number) => new Date(ms).toISOString()

/** 임대 획득 뒤의 항목. `attempts`를 올리고 `RUNNING`, `leaseOwner`, `leaseUntil`을 쓴다. */
export function applyAcquire(item: Item, owner: string, nowMs: number, leaseMs: number): Item {
  return {
    ...item,
    status: 'RUNNING',
    leaseOwner: owner,
    leaseUntil: nowMs + leaseMs,
    attempts: (num(item.attempts) ?? 0) + 1,
    updatedAt: isoOf(nowMs),
  }
}

/** 임대 연장 뒤의 항목. 진행 저장(`resumeSk` 등)은 별도 작업이 같은 조건으로 쓴다. */
export function applyExtend(item: Item, nowMs: number, leaseMs: number): Item {
  return { ...item, leaseUntil: nowMs + leaseMs, updatedAt: isoOf(nowMs) }
}

export type FailurePlan = {
  consecutiveFailures: number
  nextAttemptAt: number
  status: 'FAILED' | 'NEEDS_ATTENTION'
  lastError: { code: string; name: string; at: string }
  updatedAt: string
}

const clip = (s: string) => (s.length > 80 ? s.slice(0, 80) : s)

/**
 * 실패 기록 계획 (9.6.3 규칙 6, 7). 오류 메시지 본문은 담지 않고 코드와 이름만 남긴다.
 * `previousFailures`는 `tryAcquireLease`가 돌려준 작업의 `failureCount`다.
 */
export function planFailure(
  previousFailures: number | undefined,
  err: { code: string; name: string },
  nowMs: number,
  config: PendingJobsConfig,
): FailurePlan {
  const consecutiveFailures = (previousFailures ?? 0) + 1
  return {
    consecutiveFailures,
    nextAttemptAt: nowMs + backoffMs(consecutiveFailures, config),
    status: consecutiveFailures >= config.maxConsecutiveFailures ? 'NEEDS_ATTENTION' : 'FAILED',
    lastError: { code: clip(err.code), name: clip(err.name), at: isoOf(nowMs) },
    updatedAt: isoOf(nowMs),
  }
}

/** 실패 뒤의 항목. 임대를 풀고 상태와 다음 시도 시각을 바꾼다. */
export function applyFailure(item: Item, plan: FailurePlan): Item {
  const next: Item = { ...item, ...plan }
  delete next.leaseOwner
  delete next.leaseUntil
  return next
}

// ---- 한 번의 훑기 (앞쪽 작업의 반복 실패가 뒤쪽을 막지 않는다, T-06) ----

/** 오류에서 코드와 이름만 꺼낸다. 메시지, 스택, 요청 내용은 옮기지 않는다. */
export function describeError(error: unknown): { code: string; name: string } {
  const o = typeof error === 'object' && error !== null ? (error as { name?: unknown; code?: unknown }) : {}
  const name = typeof o.name === 'string' && o.name.length > 0 ? o.name : 'UnknownError'
  const code = typeof o.code === 'string' && o.code.length > 0 ? o.code : name
  return { code, name }
}

export type SweepResult = {
  /** 임대를 얻어 실행한 작업 수 */
  ran: number
  succeeded: number
  failed: number
  /** 실행 대상이었지만 임대 경쟁에서 진 작업 수 */
  skipped: number
}

/**
 * `PENDING` 전체를 읽고 실행 대상을 오래된 순으로 하나씩 실행한다.
 * 작업마다 `try/catch`로 감싸 실패를 그 항목에만 기록하고 다음 작업으로 계속한다 (9.6.3 규칙 5).
 * 실패한 작업은 `nextAttemptAt`이 미래로 밀리므로 다음 호출에서도 뒤의 작업을 막지 않는다.
 * 작업 본문(`run`)은 호출자가 넘긴다. 시간 예산과 슬라이스는 이 함수의 범위가 아니다.
 */
export async function sweepPendingJobs(
  store: Pick<DeletionExecutor, 'listJobs' | 'tryAcquireLease' | 'recordFailure'>,
  opts: { owner: string; leaseMs: number; now: () => number },
  run: (job: PendingJob) => Promise<void>,
): Promise<SweepResult> {
  const result: SweepResult = { ran: 0, succeeded: 0, failed: 0, skipped: 0 }
  const jobs = selectRunnableJobs(await store.listJobs(), opts.now())
  for (const candidate of jobs) {
    const job = await store.tryAcquireLease(candidate, opts.owner, opts.now(), opts.leaseMs)
    if (job === null) {
      result.skipped += 1
      continue
    }
    result.ran += 1
    try {
      await run(job)
      result.succeeded += 1
    } catch (error) {
      result.failed += 1
      await store.recordFailure(job, opts.owner, describeError(error), opts.now())
    }
  }
  return result
}
