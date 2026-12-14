import { isValidDateString } from '../../../shared/memberContract'
import type { MemberViolation, RecordKind } from '../../../shared/memberContract'
import type { MemberContext } from '../auth/context'
import { memberError } from '../http/errors'
import type { MemberErrorResponse } from '../http/errors'
import type { BeginPurgeResult, JobTicket, PurgeScope, RecordWriter } from '../recordStore'

/**
 * `DELETE /me/records/{kind}` 대량 삭제 시작 (design 6.2.3, 9.6.5). `{kind}`는 기록 종류 또는 `all`이다(경로 게이트가 먼저 검증한다).
 * 요청 안에서 삭제하지 않는다. 저장소가 한 트랜잭션으로 `META.purges`와 `PENDING` 작업을 쓰고 이 라우트는 `202 { job }`만 돌려준다.
 *
 * - 쿼리: `from`, `to`(`YYYY-MM-DD`, 선택). `{kind}=all`은 `confirm=all`이 필요하다.
 * - 같은 범위가 진행 중이면 기존 작업을 `202`로 돌려준다(기준 시각 유지). 상한 초과는 `409 CONFLICT`(`reason: PURGE_LIMIT`).
 * - 삭제 실행자를 깨우는 일은 `deps.onPurgeQueued`가 맡는다. best-effort이며 실패해도 응답은 `202`다. 1시간 주기 재시도가 처리한다.
 * - 저장 동의는 요구하지 않는다(철회 뒤에도 본인 기록을 지울 수 있다).
 */

export type PurgeRouteDeps = {
  store: Pick<RecordWriter, 'beginPurge'>
  /** ISO 8601 UTC 현재 시각(밀리초 포함) */
  now: () => string
  onPurgeQueued?: (job: JobTicket) => Promise<void>
}

export type PurgeRequest = {
  pathKind?: string
  query?: Record<string, string | undefined> | null
}

export type PurgeRouteResponse = { statusCode: number; headers: Record<string, string>; body: string }

export type PurgeJobBody = {
  job: {
    id: string
    type: 'PURGE'
    status: JobTicket['status']
    requestedAt: string
    cutoff: string
    scope: PurgeScope
  }
}

const QUERY_FIELDS = ['from', 'to', 'confirm'] as const

function parseScope(kind: RecordKind | 'all', query: PurgeRequest['query']): { ok: true; scope: PurgeScope } | { ok: false; response: MemberErrorResponse } {
  const q = query ?? {}
  const violations: MemberViolation[] = []

  for (const key of Object.keys(q)) {
    if (!(QUERY_FIELDS as readonly string[]).includes(key)) violations.push({ field: key, rule: 'unknown_field' })
  }

  const { from, to, confirm } = q
  if (from !== undefined && !isValidDateString(from)) violations.push({ field: 'from', rule: 'invalid_format' })
  if (to !== undefined && !isValidDateString(to)) violations.push({ field: 'to', rule: 'invalid_format' })
  if (violations.length === 0 && from !== undefined && to !== undefined && from > to) {
    violations.push({ field: 'from', rule: 'out_of_range' })
  }

  if (kind === 'all') {
    if (confirm === undefined) violations.push({ field: 'confirm', rule: 'required' })
    else if (confirm !== 'all') violations.push({ field: 'confirm', rule: 'invalid_format' })
  } else if (confirm !== undefined && !violations.some((v) => v.field === 'confirm')) {
    violations.push({ field: 'confirm', rule: 'unknown_field' })
  }

  if (violations.length > 0) return { ok: false, response: memberError('VALIDATION_FAILED', { violations }) }
  return { ok: true, scope: { kind, from: from ?? null, to: to ?? null } }
}

function refusal(result: Extract<BeginPurgeResult, { ok: false }>): MemberErrorResponse {
  switch (result.reason) {
    case 'ACCOUNT_DELETING':
      return memberError('ACCOUNT_DELETING')
    case 'UNAUTHORIZED':
      return memberError('UNAUTHORIZED')
    case 'PURGE_LIMIT':
      return memberError('CONFLICT', { reason: 'PURGE_LIMIT' })
    case 'CONFLICT':
      return memberError('CONFLICT')
  }
}

export async function purgeRecords(deps: PurgeRouteDeps, ctx: MemberContext, req: PurgeRequest): Promise<PurgeRouteResponse> {
  const kind = req.pathKind as RecordKind | 'all'
  const parsed = parseScope(kind, req.query)
  if (!parsed.ok) return parsed.response

  const result = await deps.store.beginPurge(ctx, parsed.scope, deps.now())
  if (!result.ok) return refusal(result)

  // `META`가 없으면(첫 동의 전) 지울 기록이 있을 수 없다. 작업을 만들지 않는다.
  if (result.job === null) return { statusCode: 204, headers: { 'Cache-Control': 'no-store' }, body: '' }

  const job = result.job
  if (deps.onPurgeQueued) {
    try {
      await deps.onPurgeQueued(job)
    } catch {
      // 깨우기는 best-effort다. 실패해도 주기 재시도가 처리한다
    }
  }

  const body: PurgeJobBody = {
    job: {
      id: job.id,
      type: 'PURGE',
      status: job.status,
      requestedAt: job.requestedAt,
      cutoff: job.requestedAt,
      scope: parsed.scope,
    },
  }
  return {
    statusCode: 202,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    body: JSON.stringify(body),
  }
}
