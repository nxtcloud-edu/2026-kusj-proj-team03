import { errorNameOf } from '../log/logger'
import type { Logger } from '../log/logger'
import { sweepPendingJobs } from './pendingJobs'
import type { SweepResult } from './pendingJobs'
import type { DeletionExecutor, JobType, PendingJob } from './recordStore'

/**
 * `AccountDeletionFunction`의 실행 흐름 (design 9.6.3, 9.6.6). 저장소 포트는 `DeletionExecutor`만 받는다.
 * 호출 경로는 두 가지이고 둘 다 같은 처리를 한다. 이벤트 내용은 읽지 않는다.
 * - 비동기 호출: `MeFunction`이 작업을 등록한 직후 깨운다(best-effort)
 * - EventBridge `rate(1 hour)` 스위퍼
 *
 * 한 호출은 `PENDING` 전체를 훑어 실행 대상 작업을 오래된 순으로 한 슬라이스씩 실행한다.
 * 슬라이스를 다 쓰고도 끝나지 않은 작업이 있으면 호출 예산(`runBudgetMs`)이 남는 동안 다시 훑는다.
 * 실패한 작업은 `nextAttemptAt`이 미래로 밀려 같은 호출의 다음 훑기에 다시 잡히지 않는다.
 *
 * 수치는 모두 주입받는다. 운영 기본값은 코드에 없다 (D-11).
 */

export type DeletionRunConfig = {
  /** 작업 한 건이 한 번의 슬라이스에 쓸 수 있는 시간(ms). `SLICE_MS` */
  sliceMs: number
  /** 한 호출 전체의 시간 예산(ms). `RUN_BUDGET_MS` */
  runBudgetMs: number
  /** 임대 시간(ms). `LEASE_MS` */
  leaseMs: number
  /**
   * 액세스 토큰과 ID 토큰의 최대 유효 시간(ms). `TOKEN_MAX_VALIDITY_MS`. 사용자 풀 설정과 같은 단일 출처의 값이다 (D-01).
   * `ACCOUNT_DELETE` 작업을 실행할 때만 필요하며, 없으면 그 작업은 실패로 기록된다.
   */
  tokenMaxValidityMs?: number
  /** `TOMB` 유지 여유(ms). `TOMB_MARGIN_MS`. 시계 오차와 TTL 계산 오차를 흡수한다 (D-11) */
  tombMarginMs?: number
}

/** 설정이 없거나 값이 올바르지 않으면 던진다. */
export function requireDeletionRunConfig(config: Partial<DeletionRunConfig> | undefined): DeletionRunConfig {
  const { sliceMs, runBudgetMs, leaseMs, tokenMaxValidityMs, tombMarginMs } = config ?? {}
  if (
    typeof sliceMs !== 'number' ||
    typeof runBudgetMs !== 'number' ||
    typeof leaseMs !== 'number' ||
    !(sliceMs > 0) ||
    !(runBudgetMs > 0) ||
    !(leaseMs > 0)
  ) {
    throw new Error('InvalidDeletionRunConfig')
  }
  const result: DeletionRunConfig = { sliceMs, runBudgetMs, leaseMs }
  // 토큰 유효 시간과 여유는 둘이 함께 있어야 한다
  if (tokenMaxValidityMs !== undefined || tombMarginMs !== undefined) {
    if (!(typeof tokenMaxValidityMs === 'number' && tokenMaxValidityMs > 0 && typeof tombMarginMs === 'number' && tombMarginMs >= 0)) {
      throw new Error('InvalidDeletionRunConfig')
    }
    result.tokenMaxValidityMs = tokenMaxValidityMs
    result.tombMarginMs = tombMarginMs
  }
  return result
}

/** `TOMB`가 남는 시간(ms). 토큰 최대 유효 시간 + 여유. 설정이 없으면 던진다. */
export function tombRetentionMsOf(config: DeletionRunConfig): number {
  const { tokenMaxValidityMs, tombMarginMs } = config
  if (tokenMaxValidityMs === undefined || tombMarginMs === undefined) throw new Error('InvalidDeletionRunConfig')
  return tokenMaxValidityMs + tombMarginMs
}

export type DeletionRunSummary = SweepResult & {
  /** 훑은 횟수 */
  rounds: number
  /** 실행 뒤에도 `NEEDS_ATTENTION`인 작업 수 */
  needsAttention: number
}

/** 한 번의 슬라이스를 실행하고 끝났으면 완료 처리까지 한다. `done`이 거짓이면 아직 남았다. */
type JobRunner = (job: PendingJob, budgetMs: number) => Promise<{ done: boolean }>

/**
 * 작업 종류별 실행기. 여기에 없는 종류는 임대를 얻지도 않는다(실패가 쌓이지 않게 한다).
 * `ACCOUNT_DELETE`는 `RECORDS`와 `COGNITO`를 한 슬라이스로 실행하고, 끝났으면 `FINALIZE`(`TOMB` 생성)를 이어서 실행한다.
 * `TOMB.expiresAt`(에폭 초)은 최종 정리 직전의 시각 + 토큰 최대 유효 시간 + 여유를 올림한 값이다 (9.6.7).
 */
function jobRunners(
  store: DeletionExecutor,
  owner: string,
  config: DeletionRunConfig,
  now: () => number,
): Partial<Record<JobType, JobRunner>> {
  return {
    ACCOUNT_DELETE: async (job, budgetMs) => {
      const retentionMs = tombRetentionMsOf(config)
      const slice = await store.runAccountSlice(job, owner, budgetMs)
      if (!slice.done) return slice
      await store.finalizeAccount(job, owner, Math.ceil((now() + retentionMs) / 1000))
      return slice
    },
    PURGE: async (job, budgetMs) => {
      const slice = await store.runPurgeSlice(job, owner, budgetMs)
      if (slice.done) await store.completePurge(job, owner)
      return slice
    },
  }
}

/** 한 호출 분량의 작업을 실행한다. 작업 실패는 그 작업에만 기록되고 요약에 센다. 던지지 않는다(저장소 읽기 오류는 예외). */
export async function runDeletionJobs(
  store: DeletionExecutor,
  config: DeletionRunConfig,
  opts: { owner: string; now: () => number },
): Promise<DeletionRunSummary> {
  const runners = jobRunners(store, opts.owner, config, opts.now)
  const handled = (job: PendingJob) => runners[job.type] !== undefined
  const view = {
    listJobs: async () => (await store.listJobs()).filter(handled),
    tryAcquireLease: (job: PendingJob, owner: string, nowMs: number, leaseMs: number) =>
      store.tryAcquireLease(job, owner, nowMs, leaseMs),
    recordFailure: (job: PendingJob, owner: string, err: { code: string; name: string }, nowMs: number) =>
      store.recordFailure(job, owner, err, nowMs),
  }

  const deadline = opts.now() + config.runBudgetMs
  const total: DeletionRunSummary = { ran: 0, succeeded: 0, failed: 0, skipped: 0, rounds: 0, needsAttention: 0 }
  // 무한 반복 방지. 진행이 있을 때만 다시 훑으므로 정상 경로에서는 닿지 않는다
  const MAX_ROUNDS = 10_000

  while (total.rounds < MAX_ROUNDS && opts.now() < deadline) {
    let unfinished = false
    const round = await sweepPendingJobs(view, { owner: opts.owner, leaseMs: config.leaseMs, now: opts.now }, async (job) => {
      const run = runners[job.type] as JobRunner
      const budgetMs = Math.max(0, Math.min(config.sliceMs, deadline - opts.now()))
      const result = await run(job, budgetMs)
      if (!result.done) unfinished = true
    })
    total.rounds += 1
    total.ran += round.ran
    total.succeeded += round.succeeded
    total.failed += round.failed
    total.skipped += round.skipped
    if (!unfinished) break
  }

  total.needsAttention = (await store.listJobs()).filter((j) => handled(j) && j.status === 'NEEDS_ATTENTION').length
  return total
}

export type DeletionHandlerDeps = {
  store: DeletionExecutor
  config: DeletionRunConfig
  logger: Logger
  now: () => number
  /** 호출마다 임대 소유자 ID를 만든다 */
  ownerId: () => string
}

/** 비동기 호출과 EventBridge가 같은 함수를 쓴다. 이벤트 내용은 읽지 않으며, Lambda 컨텍스트에서는 요청 ID만 쓴다. */
export type DeletionHandler = (event?: unknown, context?: { awsRequestId?: string }) => Promise<DeletionRunSummary>

const ROUTE = 'deletion'

function namedError(name: string): Error {
  const error = new Error(name)
  error.name = name
  return error
}

function safeLog(logger: Logger, event: Parameters<Logger['request']>[0]): void {
  try {
    logger.request(event)
  } catch {
    // 로깅 실패가 실행을 막지 않는다.
  }
}

/**
 * 이번 호출에서 실패한 작업이나 `NEEDS_ATTENTION` 작업이 있으면 함수를 오류로 끝낸다 (9.6.6).
 * Lambda `Errors` 지표가 경보의 입력이다. 로그에는 오류 이름만 남기고 사용자 식별자와 범위는 남기지 않는다.
 */
export function createDeletionHandler(deps: DeletionHandlerDeps): DeletionHandler {
  return async (_event, context) => {
    const startedAt = deps.now()
    const requestId = context?.awsRequestId
    let summary: DeletionRunSummary
    try {
      summary = await runDeletionJobs(deps.store, deps.config, { owner: deps.ownerId(), now: deps.now })
    } catch (error) {
      const name = errorNameOf(error)
      safeLog(deps.logger, { requestId, route: ROUTE, status: 500, durationMs: deps.now() - startedAt, errorCode: 'INTERNAL', errorName: name })
      throw namedError(name)
    }
    if (summary.failed > 0 || summary.needsAttention > 0) {
      const name = 'DeletionJobsFailed'
      safeLog(deps.logger, { requestId, route: ROUTE, status: 500, durationMs: deps.now() - startedAt, errorCode: 'INTERNAL', errorName: name })
      throw namedError(name)
    }
    safeLog(deps.logger, { requestId, route: ROUTE, status: 200, durationMs: deps.now() - startedAt })
    return summary
  }
}
