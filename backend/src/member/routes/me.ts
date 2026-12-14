import type { ConsentKind, ConsentPolicy, ConsentRecord, ConsentState } from '../../../shared/memberConsent'
import { RECORD_KINDS } from '../../../shared/memberContract'
import type { MemberViolation, RecordKind } from '../../../shared/memberContract'
import { consentStateOf, resolveAccountState } from '../accountState'
import type { MemberContext } from '../auth/context'
import { memberError } from '../http/errors'
import type { MemberErrorResponse } from '../http/errors'
import type { Item } from '../inMemoryRecordStore'
import { SK, userPk } from '../keys'
import type { ReadTable } from '../readers'

/**
 * `GET /me` (design 6.2, 3.3, 4.3.1). 계정 상태, 동의 요약, 요구 문구 버전, 진행 중인 purge 목록을 돌려준다.
 * 읽기만 하며 어떤 항목도 만들지 않는다. `META`가 없는 계정은 두 동의가 없는 `ACTIVE` 계정으로 응답한다 (요구사항 2.4).
 * `DELETING`이면 `409 ACCOUNT_DELETING`, `TOMB`이면 `401 UNAUTHORIZED`다 (요구사항 14.10).
 */

/** `?include=consentHistory`일 때 돌려주는 이력의 최대 건수 */
export const CONSENT_HISTORY_LIMIT = 50

export type MeActivePurge = {
  jobId: string
  kind: RecordKind | 'all'
  from: string | null
  to: string | null
  requestedAt: string
}

export type MeConsentHistoryEntry = {
  kind: ConsentKind
  granted: boolean
  textVersion: string
  changedAt: string
}

export type GetMeBody = {
  account: { state: 'ACTIVE' }
  consent: ConsentState
  requiredTextVersion: { storage: string; analysis: string }
  activePurges: MeActivePurge[]
  consentHistory?: MeConsentHistoryEntry[]
}

export type GetMeDeps = {
  table: ReadTable
  policy: ConsentPolicy
}

export type GetMeResponse = { statusCode: number; headers: Record<string, string>; body: string }

const OK_HEADERS = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } as const

type IncludeResult = { ok: true; consentHistory: boolean } | { ok: false; response: MemberErrorResponse }

/** 허용된 쿼리는 `include=consentHistory` 하나뿐이다. 나머지는 거부한다. */
function parseQuery(query: Readonly<Record<string, string | undefined>> | null | undefined): IncludeResult {
  const violations: MemberViolation[] = []
  let consentHistory = false
  for (const [name, value] of Object.entries(query ?? {})) {
    if (value === undefined) continue
    if (name !== 'include') {
      violations.push({ field: name, rule: 'unknown_field' })
    } else if (value === 'consentHistory') {
      consentHistory = true
    } else {
      violations.push({ field: 'include', rule: 'invalid_format' })
    }
  }
  if (violations.length > 0) return { ok: false, response: memberError('VALIDATION_FAILED', { violations }) }
  return { ok: true, consentHistory }
}

function isRecordKindOrAll(v: unknown): v is RecordKind | 'all' {
  return v === 'all' || (RECORD_KINDS as readonly unknown[]).includes(v)
}

/** 저장된 `purges` 맵에서 응답 모양만 뽑는다. 내부 값(`cutoff`)은 내보내지 않는다. */
function toActivePurges(raw: unknown): MeActivePurge[] {
  if (typeof raw !== 'object' || raw === null) return []
  const out: MeActivePurge[] = []
  for (const value of Object.values(raw)) {
    const p = value as Record<string, unknown> | null
    if (!p || typeof p.jobId !== 'string' || typeof p.requestedAt !== 'string' || !isRecordKindOrAll(p.kind)) continue
    out.push({
      jobId: p.jobId,
      kind: p.kind,
      from: typeof p.from === 'string' ? p.from : null,
      to: typeof p.to === 'string' ? p.to : null,
      requestedAt: p.requestedAt,
    })
  }
  return out.sort((a, b) => (a.requestedAt === b.requestedAt ? (a.jobId < b.jobId ? -1 : 1) : a.requestedAt < b.requestedAt ? -1 : 1))
}

function toHistoryEntry(row: Item): MeConsentHistoryEntry | null {
  if ((row.kind !== 'storage' && row.kind !== 'analysis') || typeof row.granted !== 'boolean') return null
  if (typeof row.textVersion !== 'string' || typeof row.changedAt !== 'string') return null
  return { kind: row.kind, granted: row.granted, textVersion: row.textVersion, changedAt: row.changedAt }
}

function slim(record: ConsentRecord): ConsentRecord {
  return { granted: record.granted, textVersion: record.textVersion, changedAt: record.changedAt }
}

export async function getMe(
  deps: GetMeDeps,
  ctx: MemberContext,
  query?: Readonly<Record<string, string | undefined>> | null,
): Promise<GetMeResponse> {
  const parsed = parseQuery(query)
  if (!parsed.ok) return parsed.response

  const pk = userPk(ctx.userId)
  const [metaItem, tomb] = await Promise.all([
    deps.table.getItem({ pk, sk: SK.meta }, { consistentRead: true }),
    deps.table.getItem({ pk, sk: SK.tomb }, { consistentRead: true }),
  ])

  const state = resolveAccountState(metaItem, tomb)
  if (state === 'TOMB') return memberError('UNAUTHORIZED')
  if (state === 'DELETING') return memberError('ACCOUNT_DELETING')

  const consent = consentStateOf(metaItem)
  const body: GetMeBody = {
    account: { state: 'ACTIVE' },
    consent: { storage: slim(consent.storage), analysis: slim(consent.analysis), rev: consent.rev },
    requiredTextVersion: { ...deps.policy.minimumTextVersion },
    activePurges: metaItem === undefined ? [] : toActivePurges(metaItem.purges),
  }

  if (parsed.consentHistory) {
    body.consentHistory = []
    // 이력은 `META`가 생긴 뒤에만 있다. 없는 계정은 읽지 않는다.
    if (metaItem !== undefined) {
      const res = await deps.table.query({
        pk,
        skPrefix: SK.consentPrefix,
        ascending: false,
        limit: CONSENT_HISTORY_LIMIT,
        consistentRead: true,
      })
      for (const row of res.items) {
        const entry = toHistoryEntry(row)
        if (entry) body.consentHistory.push(entry)
      }
    }
  }

  return { statusCode: 200, headers: { ...OK_HEADERS }, body: JSON.stringify(body) }
}
