import type { Item } from './inMemoryRecordStore'
import { buildAccountDeleteJobItem, buildDeletingMetaItem } from './items'
import type { AccountDeleteJobItem, MetaItem } from './items'
import { accountDeleteSk, jobIdOf } from './keys'
import { jobFromItem } from './pendingJobs'
import type { JobTicket, RequestDeletionResult } from './recordStore'

/**
 * `requestAccountDeletion`의 계획과 재시도 흐름 (design 9.6.4, 3.7.4). 두 저장소 구현이 같은 항목과 같은 응답 선택을 쓰도록 한 곳에 둔다.
 * 안전 판정(`META`가 없거나 `ACTIVE`/`DELETING`, `TOMB` 없음, 작업 중복 없음)은 쓰기 트랜잭션의 조건이 한다.
 * 여기서는 실패한 뒤 응답만 고른다.
 */

export const MAX_DELETE_BEGIN_ATTEMPTS = 3

export type AccountDeletePlan = {
  sub: string
  /** `PENDING`의 정렬 키 `ACCOUNT_DELETE#<sub>` */
  pendingSk: string
  jobId: string
  requestedAt: string
  /** `META`가 없을 때 upsert가 만드는 최소 항목 (design 4.3.1) */
  minimalMeta: MetaItem
  pending: AccountDeleteJobItem
}

export function planAccountDeletion(sub: string, now: string): AccountDeletePlan {
  const pendingSk = accountDeleteSk(sub)
  const jobId = jobIdOf(pendingSk)
  return {
    sub,
    pendingSk,
    jobId,
    requestedAt: now,
    minimalMeta: buildDeletingMetaItem(sub, now, jobId),
    pending: buildAccountDeleteJobItem(sub, pendingSk, jobId, now, Date.parse(now)),
  }
}

/** 이미 있는 `META`에는 `state`만 `DELETING`으로 바꾸고 `deleteRequestedAt`, `deleteJobId`는 처음 값을 유지한다 (`if_not_exists`와 같은 뜻). */
export function applyDeleteBegin(existing: Item | undefined, plan: AccountDeletePlan): Item {
  if (existing === undefined) return plan.minimalMeta as unknown as Item
  return {
    ...existing,
    state: 'DELETING',
    deleteRequestedAt: existing.deleteRequestedAt ?? plan.requestedAt,
    deleteJobId: existing.deleteJobId ?? plan.jobId,
  }
}

export type DeleteBeginWrite =
  | { type: 'OK' }
  | { type: 'CONFLICT' }
  /** 삭제 표식이 있다 */
  | { type: 'TOMB' }
  /** 같은 계정의 삭제 작업이 이미 있다 */
  | { type: 'EXISTS' }
  /** `META` 조건이 실패했다(알 수 없는 상태 값 등). 안전하게 거절한다 */
  | { type: 'BLOCKED' }

export type DeleteBeginIo = {
  /** `META` Update(`DELETE_BEGIN_GUARD`, upsert) + `PENDING` Put + `TOMB` ConditionCheck를 한 트랜잭션으로 보낸다 */
  write(plan: AccountDeletePlan): Promise<DeleteBeginWrite>
  /** `PENDING`의 `ACCOUNT_DELETE` 항목을 `ConsistentRead`로 읽는다. 응답을 고르기 위한 읽기다 */
  readPending(sk: string): Promise<Readonly<Record<string, unknown>> | undefined>
}

function ticketOf(item: Readonly<Record<string, unknown>>): JobTicket | null {
  const job = jobFromItem(item)
  if (job === null || job.type !== 'ACCOUNT_DELETE') return null
  return { id: job.jobId, type: 'ACCOUNT_DELETE', status: job.status, requestedAt: job.requestedAt }
}

export async function runRequestAccountDeletion(sub: string, now: string, io: DeleteBeginIo): Promise<RequestDeletionResult> {
  const plan = planAccountDeletion(sub, now)

  for (let attempt = 0; attempt < MAX_DELETE_BEGIN_ATTEMPTS; attempt++) {
    const r = await io.write(plan)
    switch (r.type) {
      case 'OK':
        return { ok: true, job: { id: plan.jobId, type: 'ACCOUNT_DELETE', status: 'QUEUED', requestedAt: plan.requestedAt } }
      case 'CONFLICT':
      case 'BLOCKED':
        return { ok: false, reason: 'CONFLICT' }
      case 'TOMB':
        return { ok: false, reason: 'UNAUTHORIZED' }
      case 'EXISTS': {
        const item = await io.readPending(plan.pendingSk)
        const ticket = item === undefined ? null : ticketOf(item)
        if (ticket !== null) return { ok: true, job: ticket }
        // 읽는 사이에 작업이 끝났다(최종 정리). 다시 쓰면 `TOMB`로 판정된다
        break
      }
    }
  }
  return { ok: false, reason: 'CONFLICT' }
}
