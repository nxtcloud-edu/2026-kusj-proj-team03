import type { ConsentRecord, ConsentState } from '../../shared/memberConsent'
import { consentStateOf } from './accountState'
import type { Item } from './inMemoryRecordStore'
import { buildConsentHistoryItem, buildMetaItem } from './items'
import type { ConsentHistoryItem, MetaItem, MetaPurgeEntry } from './items'
import { jobIdOf, purgeSk } from './keys'
import type { ConsentChange, JobTicket, PurgeScope } from './recordStore'

/**
 * `setConsent`의 순수 판정 (design 3.4, 3.5, 3.7.4). 두 저장소 구현(`InMemoryRecordStore`, `DynamoRecordStore`)이
 * 같은 계획과 같은 실패 해석을 쓰도록 한 곳에 둔다. DynamoDB를 호출하지 않는다.
 * 안전 판정은 계획을 실행하는 트랜잭션의 조건이 한다. 여기서 `META`를 읽어 세우는 계획은 **무엇을 보낼지 고르기 위한 것**이다.
 */

/** 저장 동의 철회와 삭제를 함께 고를 때의 purge 범위 (`kind: all`, 기간 제한 없음) */
export const CONSENT_PURGE_SCOPE_KEY = 'all:*:*'

export type ConsentPlan =
  /** 쓰지 않는다. `200` 변경 없음 */
  | { type: 'NOOP'; state: ConsentState }
  | { type: 'DELETING' }
  /** `META`가 없다. `META` Put + 이력 Put + `TOMB` ConditionCheck */
  | { type: 'FIRST'; meta: MetaItem; history: ConsentHistoryItem; state: ConsentState }
  /** `META`가 있다. `META` Update(`rev` 조건) + 이력 Put (+ purge) */
  | {
      type: 'UPDATE'
      rev: number
      slot: ConsentRecord
      history: ConsentHistoryItem
      purge: { scopeKey: string; entry: MetaPurgeEntry } | null
      state: ConsentState
    }

export type PlanOptions = {
  /** 같은 범위 purge가 이미 있어 purge 부분을 뺀 계획으로 다시 세울 때 true */
  skipPurge?: boolean
}

function sameValue(slot: ConsentRecord, req: ConsentChange): boolean {
  if (slot.granted !== req.granted) return false
  if (slot.textVersion === req.textVersion) return true
  // 한 번도 동의한 적 없는 항목을 철회하는 요청은 바꿀 것이 없다
  return !req.granted && slot.changedAt === null
}

/** `<kind|all>:<from|*>:<to|*>` (design 4.3.1). `beginPurge`와 `setConsent`가 같은 키를 만든다 */
export function purgeScopeKey(scope: PurgeScope): string {
  return `${scope.kind}:${scope.from ?? '*'}:${scope.to ?? '*'}`
}

/** `META.purges.<scopeKey>`의 값. `cutoff = requestedAt = now` (design 9.6.5) */
export function buildPurgeEntry(sub: string, scope: PurgeScope, now: string): { scopeKey: string; entry: MetaPurgeEntry } {
  const scopeKey = purgeScopeKey(scope)
  return {
    scopeKey,
    entry: { jobId: jobIdOf(purgeSk(sub, scopeKey)), kind: scope.kind, from: scope.from, to: scope.to, cutoff: now, requestedAt: now },
  }
}

/** `META.purges`에서 같은 범위의 진행 중 작업을 찾아 티켓으로 바꾼다. 없으면 undefined */
export function existingPurgeTicket(current: Readonly<Record<string, unknown>>, scopeKey: string, fallback: MetaPurgeEntry): JobTicket | undefined {
  const purges = typeof current.purges === 'object' && current.purges !== null ? (current.purges as Record<string, unknown>) : {}
  const found = purges[scopeKey]
  if (typeof found !== 'object' || found === null) return undefined
  const f = found as Record<string, unknown>
  return {
    id: typeof f.jobId === 'string' ? f.jobId : fallback.jobId,
    type: 'PURGE',
    status: 'QUEUED',
    requestedAt: typeof f.requestedAt === 'string' ? f.requestedAt : fallback.requestedAt,
  }
}

export function activePurgeCount(current: Readonly<Record<string, unknown>>): number {
  return typeof current.purges === 'object' && current.purges !== null ? Object.keys(current.purges).length : 0
}

export function wantsPurge(req: ConsentChange): boolean {
  return req.kind === 'storage' && !req.granted && req.existingRecords === 'DELETE'
}

/** `META`의 현재 값(없으면 undefined)과 요청으로 실행 계획을 세운다. */
export function planConsentChange(
  sub: string,
  row: Readonly<Item> | undefined,
  req: ConsentChange,
  now: string,
  opts: PlanOptions = {},
): ConsentPlan {
  const slot: ConsentRecord = { granted: req.granted, textVersion: req.textVersion, changedAt: now }
  const history = buildConsentHistoryItem(sub, { kind: req.kind, granted: req.granted, textVersion: req.textVersion, changedAt: now })

  if (row === undefined) {
    const current = consentStateOf(undefined)
    // 철회 요청인데 `META`가 없으면 쓰지 않는다. 계정을 만들지도 않는다
    if (!req.granted) return { type: 'NOOP', state: current }
    const base = buildMetaItem(sub, now)
    const next: MetaItem = { ...base, [req.kind]: slot, rev: 1 }
    return { type: 'FIRST', meta: next, history, state: { ...current, [req.kind]: slot, rev: 1 } }
  }

  if (row.state !== 'ACTIVE') return { type: 'DELETING' }

  const current = consentStateOf(row)
  if (sameValue(current[req.kind], req)) return { type: 'NOOP', state: current }

  const purge =
    wantsPurge(req) && !opts.skipPurge
      ? buildPurgeEntry(sub, { kind: 'all', from: null, to: null }, now)
      : null
  return {
    type: 'UPDATE',
    rev: current.rev,
    slot,
    history,
    purge,
    state: { ...current, [req.kind]: slot, rev: current.rev + 1 },
  }
}

export type UpdateFailureVerdict =
  /** `META`를 다시 읽고 계획을 다시 세운다 (`rev`가 바뀌었거나 `META`가 없어졌다) */
  | { type: 'REPLAN' }
  /** 같은 범위 purge가 이미 있다. 기존 작업을 반환하고 purge 부분만 뺀다 */
  | { type: 'REPLAN_WITHOUT_PURGE'; existing: JobTicket }
  | { type: 'DELETING' }
  | { type: 'PURGE_LIMIT' }
  | { type: 'CONFLICT' }

/**
 * `UPDATE` 계획의 `META` 조건이 실패했을 때 현재 `META`로 응답을 고른다.
 * 현재 값이 계획이 기대한 값과 같은데도 실패했다면 원인을 알 수 없으므로 `CONFLICT`다.
 */
export function classifyUpdateFailure(
  current: Readonly<Record<string, unknown>> | undefined,
  plan: Extract<ConsentPlan, { type: 'UPDATE' }>,
  maxActivePurges: number,
): UpdateFailureVerdict {
  if (current === undefined) return { type: 'REPLAN' }
  if (current.state !== 'ACTIVE') return { type: 'DELETING' }
  if (current.rev !== plan.rev) return { type: 'REPLAN' }
  if (plan.purge) {
    const existing = existingPurgeTicket(current, plan.purge.scopeKey, plan.purge.entry)
    if (existing) return { type: 'REPLAN_WITHOUT_PURGE', existing }
    if (activePurgeCount(current) >= maxActivePurges) return { type: 'PURGE_LIMIT' }
  }
  return { type: 'CONFLICT' }
}

export function purgeTicket(plan: { purge: { entry: MetaPurgeEntry } }): JobTicket {
  return { id: plan.purge.entry.jobId, type: 'PURGE', status: 'QUEUED', requestedAt: plan.purge.entry.requestedAt }
}

/** 계획 재수립 상한. `rev` 경쟁에서 지면 다시 읽고 평가한다 (design 9.6.5) */
export const MAX_CONSENT_ATTEMPTS = 3

/** 두 저장소가 구현하는 입출력. 계획과 재시도 흐름은 `runSetConsent`가 한 곳에서 맡는다. */
export type ConsentIo = {
  /** `META`를 강한 일관성으로 읽는다. 계획을 고르기 위한 읽기이며 안전 판정이 아니다 */
  readMeta(): Promise<Item | undefined>
  /** `META` Put + 이력 Put + `TOMB` ConditionCheck를 한 트랜잭션으로 보낸다 */
  writeFirst(plan: Extract<ConsentPlan, { type: 'FIRST' }>): Promise<'OK' | 'TOMB' | 'META_EXISTS' | 'CONFLICT'>
  /** `META` Update + 이력 Put (+ `PENDING` Put)을 한 트랜잭션으로 보낸다. 실패하면 현재 `META`를 함께 돌려준다 */
  writeUpdate(
    plan: Extract<ConsentPlan, { type: 'UPDATE' }>,
  ): Promise<{ type: 'OK' } | { type: 'FAILED'; current: Readonly<Record<string, unknown>> | undefined } | { type: 'CONFLICT' }>
}

export type ConsentOutcome =
  | { ok: true; changed: boolean; state: ConsentState; purge?: JobTicket }
  | { ok: false; reason: 'ACCOUNT_DELETING' | 'CONFLICT' | 'UNAUTHORIZED' | 'PURGE_LIMIT' }

export async function runSetConsent(
  sub: string,
  req: ConsentChange,
  now: string,
  io: ConsentIo,
  maxActivePurges: number,
): Promise<ConsentOutcome> {
  let skipPurge = false
  let existing: JobTicket | undefined
  const withExisting = <T extends object>(r: T): T & { purge?: JobTicket } => (existing ? { ...r, purge: existing } : r)

  for (let attempt = 0; attempt < MAX_CONSENT_ATTEMPTS; attempt++) {
    const plan = planConsentChange(sub, await io.readMeta(), req, now, { skipPurge })
    if (plan.type === 'NOOP') return withExisting({ ok: true as const, changed: false, state: plan.state })
    if (plan.type === 'DELETING') return { ok: false, reason: 'ACCOUNT_DELETING' }

    if (plan.type === 'FIRST') {
      const r = await io.writeFirst(plan)
      if (r === 'OK') return withExisting({ ok: true as const, changed: true, state: plan.state })
      if (r === 'TOMB') return { ok: false, reason: 'UNAUTHORIZED' }
      continue // 그 사이 `META`가 생겼거나 충돌했다. 다시 읽는다
    }

    const r = await io.writeUpdate(plan)
    if (r.type === 'OK') {
      const purge = plan.purge ? purgeTicket({ purge: plan.purge }) : existing
      return { ok: true, changed: true, state: plan.state, ...(purge ? { purge } : {}) }
    }
    if (r.type === 'CONFLICT') continue
    const verdict = classifyUpdateFailure(r.current, plan, maxActivePurges)
    if (verdict.type === 'DELETING') return { ok: false, reason: 'ACCOUNT_DELETING' }
    if (verdict.type === 'PURGE_LIMIT') return { ok: false, reason: 'PURGE_LIMIT' }
    if (verdict.type === 'CONFLICT') return { ok: false, reason: 'CONFLICT' }
    if (verdict.type === 'REPLAN_WITHOUT_PURGE') {
      skipPurge = true
      existing = verdict.existing
    }
  }
  return { ok: false, reason: 'CONFLICT' }
}
