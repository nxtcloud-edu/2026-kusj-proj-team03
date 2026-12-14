import type { Item } from './inMemoryRecordStore'
import { activePurgeCount, buildPurgeEntry, existingPurgeTicket } from './consentChange'
import type { MetaPurgeEntry } from './items'
import type { BeginPurgeResult, JobTicket, PurgeScope } from './recordStore'

/**
 * `beginPurge`의 순수 판정과 재시도 흐름 (design 9.6.5, 3.7.4). 두 저장소 구현이 같은 계획과 같은 실패 해석을 쓰도록 한 곳에 둔다.
 * 범위 키와 `META.purges` 항목은 `consentChange.ts`의 것을 그대로 쓴다(저장 동의 철회 후 삭제와 같은 흐름).
 * 안전 판정(`ACTIVE`, 상한, 같은 범위 없음)은 쓰기 트랜잭션의 `META` Update 조건이 한다. 여기서는 실패한 뒤 응답만 고른다.
 */

/** 대량 삭제는 쓰기가 계속 가능하므로 `cutoff` 전에 시작된 쓰기가 커밋될 시간을 준다 (design 9.6.5 3번) */
export const PURGE_START_DELAY_MS = 35_000

export type BeginPurgePlan = {
  scopeKey: string
  entry: MetaPurgeEntry
  /** `PENDING` 작업의 `nextAttemptAt`(에폭 ms) */
  nextAttemptAtMs: number
}

export function planBeginPurge(sub: string, scope: PurgeScope, now: string): BeginPurgePlan {
  const { scopeKey, entry } = buildPurgeEntry(sub, scope, now)
  return { scopeKey, entry, nextAttemptAtMs: Date.parse(now) + PURGE_START_DELAY_MS }
}

export type BeginPurgeVerdict =
  | { type: 'EXISTING'; job: JobTicket }
  | { type: 'PURGE_LIMIT' }
  | { type: 'DELETING' }
  /** `META`가 없다. `TOMB` 여부는 호출자가 읽어 정한다 */
  | { type: 'NO_META' }
  /** 원인을 알 수 없다. 다시 시도한다 */
  | { type: 'RETRY' }

export function classifyBeginPurgeFailure(
  current: Readonly<Record<string, unknown>> | undefined,
  plan: BeginPurgePlan,
  maxActivePurges: number,
): BeginPurgeVerdict {
  if (current === undefined) return { type: 'NO_META' }
  if (current.state !== 'ACTIVE') return { type: 'DELETING' }
  const existing = existingPurgeTicket(current, plan.scopeKey, plan.entry)
  if (existing) return { type: 'EXISTING', job: existing }
  if (activePurgeCount(current) >= maxActivePurges) return { type: 'PURGE_LIMIT' }
  return { type: 'RETRY' }
}

export const MAX_PURGE_ATTEMPTS = 3

export type BeginPurgeIo = {
  /** `META` Update(`PURGE_BEGIN_GUARD`) + `PENDING` Put을 한 트랜잭션으로 보낸다. 실패하면 현재 `META`를 함께 돌려준다 */
  write(plan: BeginPurgePlan): Promise<{ type: 'OK' } | { type: 'CONFLICT' } | { type: 'FAILED'; current: Readonly<Item> | undefined }>
  /** `TOMB` 존재 여부. `META`가 없을 때 응답을 고르기 위한 읽기다 */
  hasTomb(): Promise<boolean>
}

export async function runBeginPurge(
  sub: string,
  scope: PurgeScope,
  now: string,
  io: BeginPurgeIo,
  maxActivePurges: number,
): Promise<BeginPurgeResult> {
  const plan = planBeginPurge(sub, scope, now)
  const ticket: JobTicket = { id: plan.entry.jobId, type: 'PURGE', status: 'QUEUED', requestedAt: plan.entry.requestedAt }

  for (let attempt = 0; attempt < MAX_PURGE_ATTEMPTS; attempt++) {
    const r = await io.write(plan)
    if (r.type === 'OK') return { ok: true, job: ticket }
    // 트랜잭션 충돌의 재시도는 저장소의 쓰기 호출이 이미 마쳤다
    if (r.type === 'CONFLICT') return { ok: false, reason: 'CONFLICT' }
    const verdict = classifyBeginPurgeFailure(r.current, plan, maxActivePurges)
    switch (verdict.type) {
      case 'EXISTING':
        return { ok: true, job: verdict.job }
      case 'PURGE_LIMIT':
        return { ok: false, reason: 'PURGE_LIMIT' }
      case 'DELETING':
        return { ok: false, reason: 'ACCOUNT_DELETING' }
      case 'NO_META':
        return (await io.hasTomb()) ? { ok: false, reason: 'UNAUTHORIZED' } : { ok: true, job: null }
      case 'RETRY':
        break
    }
  }
  return { ok: false, reason: 'CONFLICT' }
}
