import type { MemberContext } from '../auth/context'
import { memberError } from '../http/errors'
import type { JobTicket, RecordWriter } from '../recordStore'

/**
 * `DELETE /me/account` 계정 삭제 요청 (design 6.2.4, 9.6.4). 요청 안에서 삭제하지 않는다.
 * 저장소가 한 트랜잭션으로 `META`(`DELETING`)와 `PENDING` 작업을 쓰고, 이 라우트는 `202 { job }`만 돌려준다.
 *
 * - 삭제 중(`DELETING`)에도 허용되는 유일한 회원 API다. 반복 호출은 같은 작업의 현재 상태를 돌려준다.
 * - `META`가 없는 계정도 처리한다(저장소가 최소 `DELETING` `META`를 만든다).
 * - 삭제 표식(`TOMB`)이 있으면 `401`이다.
 * - 깨우기(`onDeletionQueued`)는 best-effort다. 실패해도 응답은 `202`이며 1시간 주기 재시도가 처리한다.
 */

export type AccountRouteDeps = {
  store: Pick<RecordWriter, 'requestAccountDeletion'>
  /** ISO 8601 UTC 현재 시각(밀리초 포함) */
  now: () => string
  onDeletionQueued?: (job: JobTicket) => Promise<void>
}

export type AccountRouteResponse = { statusCode: number; headers: Record<string, string>; body: string }

export type AccountJobBody = {
  job: { id: string; type: 'ACCOUNT_DELETE'; status: JobTicket['status']; requestedAt: string }
}

export async function deleteAccount(deps: AccountRouteDeps, ctx: MemberContext): Promise<AccountRouteResponse> {
  const result = await deps.store.requestAccountDeletion(ctx, deps.now())
  if (!result.ok) return memberError(result.reason === 'UNAUTHORIZED' ? 'UNAUTHORIZED' : 'CONFLICT')

  const { job } = result
  if (deps.onDeletionQueued) {
    try {
      await deps.onDeletionQueued(job)
    } catch {
      // 깨우기는 best-effort다. 실패해도 주기 재시도가 처리한다
    }
  }

  const body: AccountJobBody = {
    job: { id: job.id, type: 'ACCOUNT_DELETE', status: job.status, requestedAt: job.requestedAt },
  }
  return {
    statusCode: 202,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    body: JSON.stringify(body),
  }
}
