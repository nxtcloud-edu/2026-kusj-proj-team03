import type { ConsentKind, ConsentPolicy, ConsentRecord, ConsentState } from '../../../shared/memberConsent'
import { versionOk } from '../../../shared/memberConsent'
import type { MemberViolation } from '../../../shared/memberContract'
import type { MemberContext } from '../auth/context'
import { memberError } from '../http/errors'
import type { MemberErrorResponse } from '../http/errors'
import { parseJsonEnvelope } from '../http/envelope'
import type { EnvelopeEvent } from '../http/envelope'
import type { ConsentChange, ConsentChangeResult, JobTicket, RecordWriter } from '../recordStore'

/**
 * `PUT /me/consent/{kind}` (design 6.2, 3.4, 3.5, 3.7.4). `{kind}`는 `storage` 또는 `analysis`다.
 * 본인 요청(인증된 `ctx`)만 처리하며 `ctx`의 사용자 외 식별자는 받지 않는다.
 *
 * - 저장 철회는 `existingRecords`(`KEEP` | `DELETE`)가 필수다. 그 외 동의 변경에는 이 필드를 받지 않는다.
 * - `KEEP`: purge를 만들지 않는다. 기록은 남고 개인화 입력에서만 빠진다(`isPurposeAllowed`가 거짓).
 * - `DELETE`: 요청 검증을 통과하면 저장소의 `setConsent`가 한 트랜잭션으로 purge를 등록하고 `202 { job }`을 돌려준다.
 *   `job`은 `DELETE /me/records/all`(`beginPurge`)과 같은 모양이고, `PENDING` 항목도 같은 범위 키와 같은 `nextAttemptAt`(`cutoff + PURGE_START_DELAY_MS`)을 쓴다.
 *   `cutoff`는 요청 시각이므로 그 뒤의 기록(재동의 후 기록 포함)은 대상이 아니다. 같은 범위가 진행 중이면 기존 작업을 돌려준다.
 *   삭제 실행자를 깨우는 일은 `deps.onPurgeQueued`로 연결한다(1.16). 연결이 없어도 1시간 주기 재시도가 처리한다(9.6.6).
 * - 저장 철회는 분석 동의를 바꾸지 않는다(D-15, 요구사항 3.11, 13.8). 두 동의는 독립이다.
 */

export type ConsentRouteDeps = {
  store: Pick<RecordWriter, 'setConsent'>
  policy: ConsentPolicy
  /** ISO 8601 UTC 현재 시각 */
  now: () => string
  /** `DELETE` 선택으로 purge가 등록되었을 때 호출한다. best-effort이며 실패는 응답에 영향을 주지 않는다 (1.16) */
  onPurgeQueued?: (job: JobTicket) => Promise<void>
}

export type ConsentRequest = EnvelopeEvent & { pathKind?: string }

export type ConsentRouteResponse = { statusCode: number; headers: Record<string, string>; body: string }

export type ConsentBody = {
  consent: ConsentState
  changed: boolean
}

export type ConsentJobBody = ConsentBody & {
  job: {
    id: string
    type: 'PURGE'
    status: JobTicket['status']
    requestedAt: string
    cutoff: string
    scope: { kind: 'all'; from: null; to: null }
  }
}

const OK_HEADERS = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } as const

const ALLOWED_FIELDS = ['granted', 'textVersion', 'existingRecords'] as const
const TEXT_VERSION_PATTERN = /^\d+(\.\d+){0,3}$/
const TEXT_VERSION_MAX = 16

type Parsed = { ok: true; change: ConsentChange } | { ok: false; response: MemberErrorResponse }

function invalid(violations: MemberViolation[]): { ok: false; response: MemberErrorResponse } {
  return { ok: false, response: memberError('VALIDATION_FAILED', { violations }) }
}

function isConsentKind(v: unknown): v is ConsentKind {
  return v === 'storage' || v === 'analysis'
}

function parseBody(kind: ConsentKind, input: unknown, policy: ConsentPolicy): Parsed {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return invalid([{ field: '_body', rule: 'type' }])
  const body = input as Record<string, unknown>
  const violations: MemberViolation[] = []

  if (Object.keys(body).some((k) => !(ALLOWED_FIELDS as readonly string[]).includes(k))) {
    violations.push({ field: '_body', rule: 'unknown_field' })
  }

  const granted = Object.hasOwn(body, 'granted') ? body.granted : undefined
  if (granted === undefined) violations.push({ field: 'granted', rule: 'required' })
  else if (typeof granted !== 'boolean') violations.push({ field: 'granted', rule: 'type' })

  const rawVersion = Object.hasOwn(body, 'textVersion') ? body.textVersion : undefined
  let textVersion: string | undefined
  if (rawVersion === undefined) {
    // 동의에는 사용자가 본 문구 버전이 필요하다. 철회는 현재 요구 버전을 기록한다
    if (granted === true) violations.push({ field: 'textVersion', rule: 'required' })
  } else if (typeof rawVersion !== 'string') {
    violations.push({ field: 'textVersion', rule: 'type' })
  } else if (rawVersion.length > TEXT_VERSION_MAX) {
    violations.push({ field: 'textVersion', rule: 'too_long' })
  } else if (!TEXT_VERSION_PATTERN.test(rawVersion)) {
    violations.push({ field: 'textVersion', rule: 'invalid_format' })
  } else {
    textVersion = rawVersion
  }

  const rawExisting = Object.hasOwn(body, 'existingRecords') ? body.existingRecords : undefined
  const isStorageWithdrawal = kind === 'storage' && granted === false
  let existingRecords: 'KEEP' | 'DELETE' | undefined
  if (rawExisting === undefined) {
    if (isStorageWithdrawal) violations.push({ field: 'existingRecords', rule: 'required' })
  } else if (rawExisting !== 'KEEP' && rawExisting !== 'DELETE') {
    violations.push({ field: 'existingRecords', rule: typeof rawExisting === 'string' ? 'invalid_format' : 'type' })
  } else if (!isStorageWithdrawal && typeof granted === 'boolean') {
    // 저장 철회가 아닌 요청에 삭제 선택을 실어 보내지 못하게 한다
    violations.push({ field: 'existingRecords', rule: 'unknown_field' })
  } else {
    existingRecords = rawExisting
  }

  if (violations.length > 0) return invalid(violations)

  if (granted === true) {
    // 서버의 최소 버전보다 낮은 문구에 대한 동의는 받지 않는다 (요구사항 3.14)
    if (!versionOk(textVersion ?? null, policy.minimumTextVersion[kind])) {
      return { ok: false, response: memberError('CONSENT_VERSION_MISMATCH') }
    }
  }

  const change: ConsentChange = {
    kind,
    granted: granted as boolean,
    textVersion: textVersion ?? policy.minimumTextVersion[kind],
    ...(existingRecords ? { existingRecords } : {}),
  }
  return { ok: true, change }
}

function slim(record: ConsentRecord): ConsentRecord {
  return { granted: record.granted, textVersion: record.textVersion, changedAt: record.changedAt }
}

function slimState(state: ConsentState): ConsentState {
  return { storage: slim(state.storage), analysis: slim(state.analysis), rev: state.rev }
}

function refusal(result: Extract<ConsentChangeResult, { ok: false }>): MemberErrorResponse {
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

export async function putConsent(deps: ConsentRouteDeps, ctx: MemberContext, req: ConsentRequest): Promise<ConsentRouteResponse> {
  if (!isConsentKind(req.pathKind)) return memberError('VALIDATION_FAILED', { violations: [{ field: 'kind', rule: 'invalid_format' }] })
  const kind = req.pathKind

  const envelope = parseJsonEnvelope(req)
  if (!envelope.ok) return envelope.response

  const parsed = parseBody(kind, envelope.value, deps.policy)
  if (!parsed.ok) return parsed.response

  const result = await deps.store.setConsent(ctx, parsed.change, deps.now())
  if (!result.ok) return refusal(result)

  const base: ConsentBody = { consent: slimState(result.state), changed: result.changed }

  if (result.purge) {
    const job = result.purge
    if (deps.onPurgeQueued) {
      try {
        await deps.onPurgeQueued(job)
      } catch {
        // 깨우기는 best-effort다. 실패해도 주기 재시도가 처리한다
      }
    }
    const body: ConsentJobBody = {
      ...base,
      job: {
        id: job.id,
        type: 'PURGE',
        status: job.status,
        requestedAt: job.requestedAt,
        cutoff: job.requestedAt,
        scope: { kind: 'all', from: null, to: null },
      },
    }
    return { statusCode: 202, headers: { ...OK_HEADERS }, body: JSON.stringify(body) }
  }

  return { statusCode: 200, headers: { ...OK_HEADERS }, body: JSON.stringify(base) }
}
