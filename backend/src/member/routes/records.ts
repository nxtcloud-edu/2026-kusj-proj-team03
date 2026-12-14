import { isValidDateString, isValidRecordId, validateCreateBody } from '../../../shared/memberContract'
import type { MemberValidation, MemberViolation, RecordKind } from '../../../shared/memberContract'
import { MEMBER_LIMITS } from '../../../shared/memberLimits'
import { MISSION_STATUSES } from '../../../shared/memberRecords'
import type { MemberContext } from '../auth/context'
import { decodeCursor, encodeCursor, idToSk } from '../keys'
import { parseJsonEnvelope } from '../http/envelope'
import type { EnvelopeEvent } from '../http/envelope'
import { memberError } from '../http/errors'
import type { MemberErrorResponse } from '../http/errors'
import type { DeleteResult, OwnerReader, PutRecordRequest, PutResult, RecordItem, RecordWriter } from '../recordStore'

/**
 * `POST /me/records/{kind}` (design 6.2.1, 3.7.4). 본인 요청(인증된 `ctx`)만 처리한다.
 *
 * - 본문은 종류별 엄격한 스키마로 검증한다. 정의되지 않은 필드는 거부한다.
 * - 시각은 서버가 정한다(`now`). 클라이언트가 보낸 시각은 스키마에 없으므로 받지 않는다.
 * - 저장 동의와 계정 상태는 저장소가 쓰기와 같은 요청의 조건으로 확인한다. 여기서는 결과만 응답으로 바꾼다.
 * - 응답에는 기록 내용 외의 내부 값(`pk`, `sk`, `expiresAt`)을 넣지 않는다.
 *
 * 생성 경로를 여는 종류는 `ENABLED_CREATE_KINDS` 한 곳에서 정한다. 미션(1.10)은 해당 작업에서 추가한다.
 */

export const ENABLED_CREATE_KINDS: readonly RecordKind[] = ['archetype', 'fortune', 'mission']

export type RecordsRouteDeps = {
  store: Pick<RecordWriter, 'putRecord'>
  /** 이미 있는 미션을 읽을 때만 쓴다. 활성 purge 범위와 만료는 이 읽기가 걸러 준다 */
  reader: Pick<OwnerReader, 'getForOwner'>
  /** ISO 8601 UTC 현재 시각(밀리초 포함) */
  now: () => string
}

export type RecordsRequest = EnvelopeEvent & { pathKind?: string }

export type RecordsRouteResponse = { statusCode: number; headers: Record<string, string>; body: string }

const OK_HEADERS = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } as const

function refusal(result: Extract<PutResult, { ok: false }> | Extract<DeleteResult, { ok: false }>): MemberErrorResponse {
  switch (result.reason) {
    case 'CONSENT_REQUIRED':
      return memberError('CONSENT_REQUIRED', { missing: ['storage'] })
    case 'ACCOUNT_DELETING':
      return memberError('ACCOUNT_DELETING')
    case 'UNAUTHORIZED':
      return memberError('UNAUTHORIZED')
    case 'CONFLICT':
      return memberError('CONFLICT')
  }
}

function created(body: unknown): RecordsRouteResponse {
  return { statusCode: 201, headers: { ...OK_HEADERS }, body: JSON.stringify(body) }
}

/**
 * 미션 생성 (design 6.2.1). 정렬 키가 `날짜#카드#분야#난이도`로 정해지므로 같은 요청은 같은 항목이다.
 * 새로 만들면 201, 이미 있으면 기존 항목을 읽어 200이다. 초기 상태와 버전은 서버가 정하며 본문에서 받지 않는다.
 * `origin`은 저장만 하고 어떤 집계에도 쓰지 않는다 (7.4).
 */
async function postMission(deps: RecordsRouteDeps, ctx: MemberContext, input: unknown): Promise<RecordsRouteResponse> {
  const parsed = validateCreateBody('mission', input)
  if (!parsed.ok) return memberError('VALIDATION_FAILED', { violations: parsed.violations })

  const now = deps.now()
  const result = await deps.store.putRecord(ctx, { kind: 'mission', body: parsed.value }, now)
  if (!result.ok) return refusal(result)

  if (result.created) {
    return created({
      id: result.id,
      ...parsed.value,
      status: 'PROPOSED',
      statusChangedAt: now,
      version: 1,
      createdAt: now,
    })
  }

  // 이미 있다. 활성 purge 범위나 만료로 가려진 항목이면 읽기가 찾지 못한다. 그 키는 아직 쓸 수 없으므로 충돌이다.
  const existing = await deps.reader.getForOwner(ctx, 'mission', result.id)
  if (!existing.found || existing.item.kind !== 'mission') return memberError('CONFLICT', { reason: 'PURGE_IN_PROGRESS' })
  return {
    statusCode: 200,
    headers: { ...OK_HEADERS },
    body: JSON.stringify({ id: existing.item.id, ...existing.item.data, createdAt: existing.item.createdAt }),
  }
}

// ---- 조회 (design 6.1, 6.2) ----

export type ReadRouteDeps = { reader: Pick<OwnerReader, 'listForOwner' | 'getForOwner'> }

export type ListRequest = {
  pathKind?: string
  query?: Record<string, string | undefined> | null
}

export type GetRequest = { pathKind?: string; pathId?: string }

/** 상태 필터 때문에 한 요청이 이어 읽는 페이지 수의 상한(시간 예산 대용) */
const MAX_FILTER_PAGES = 20

const QUERY_FIELDS = ['from', 'to', 'status', 'cursor', 'limit'] as const

/** 응답용 항목. 내부 키와 만료 값은 읽기 계층이 이미 뺐다. 미션은 생성 응답(200)과 같은 모양이다. */
function publicItem(item: RecordItem): Record<string, unknown> {
  if (item.kind === 'mission') return { id: item.id, ...item.data, createdAt: item.createdAt }
  return { id: item.id, ...item.data }
}

function ok(body: unknown): RecordsRouteResponse {
  return { statusCode: 200, headers: { ...OK_HEADERS }, body: JSON.stringify(body) }
}

type ListParams = {
  kind: RecordKind
  from?: string
  to?: string
  status?: string
  limit: number
  cursor?: string
}

function parseListQuery(kind: RecordKind, query: ListRequest['query']): MemberValidation<ListParams> {
  const q = query ?? {}
  const violations: MemberViolation[] = []

  for (const key of Object.keys(q)) {
    if (!(QUERY_FIELDS as readonly string[]).includes(key)) violations.push({ field: key, rule: 'unknown_field' })
  }

  const from = q.from
  const to = q.to
  if (from !== undefined && !isValidDateString(from)) violations.push({ field: 'from', rule: 'invalid_format' })
  if (to !== undefined && !isValidDateString(to)) violations.push({ field: 'to', rule: 'invalid_format' })
  if (violations.length === 0 && from !== undefined && to !== undefined && from > to) {
    violations.push({ field: 'from', rule: 'out_of_range' })
  }

  let status: string | undefined
  if (q.status !== undefined) {
    if (kind !== 'mission') violations.push({ field: 'status', rule: 'not_active' })
    else if (!(MISSION_STATUSES as readonly string[]).includes(q.status)) violations.push({ field: 'status', rule: 'invalid_format' })
    else status = q.status
  }

  let limit: number = MEMBER_LIMITS.pageLimitDefault
  if (q.limit !== undefined) {
    if (!/^\d{1,4}$/.test(q.limit)) violations.push({ field: 'limit', rule: 'invalid_format' })
    else {
      limit = Number(q.limit)
      if (limit < MEMBER_LIMITS.pageLimitMin || limit > MEMBER_LIMITS.pageLimitMax) violations.push({ field: 'limit', rule: 'out_of_range' })
    }
  }

  // 커서는 다른 검증이 통과했을 때만 해독한다. 어긋나면 쿼리를 실행하지 않는다.
  if (q.cursor !== undefined && decodeCursor(q.cursor, kind, { from, to }) === null) {
    violations.push({ field: 'cursor', rule: 'invalid_format' })
  }

  if (violations.length > 0) return { ok: false, violations }
  return { ok: true, value: { kind, from, to, status, limit, cursor: q.cursor } }
}

/**
 * `GET /me/records/{kind}` (design 6.2). 동의를 요구하지 않는다. 철회 뒤에도 본인 기록을 볼 수 있다 (3.2).
 * 만료와 활성 purge 범위의 기록은 읽기 계층이 거른다. 상태 필터는 키 조건이 아니므로 `limit`을 채우도록 페이지를 이어 읽는다.
 */
export async function listRecords(deps: ReadRouteDeps, ctx: MemberContext, req: ListRequest): Promise<RecordsRouteResponse> {
  const kind = req.pathKind as RecordKind
  const parsed = parseListQuery(kind, req.query)
  if (!parsed.ok) return memberError('VALIDATION_FAILED', { violations: parsed.violations })
  const { from, to, status, limit } = parsed.value

  const items: Record<string, unknown>[] = []
  let cursor = parsed.value.cursor
  let nextCursor: string | null = null

  for (let call = 0; call < MAX_FILTER_PAGES; call++) {
    const page = await deps.reader.listForOwner(ctx, { kind, from, to, limit, cursor })
    nextCursor = page.nextCursor

    for (let i = 0; i < page.items.length; i++) {
      const item = page.items[i]
      if (status !== undefined && (item.data as { status?: string }).status !== status) continue
      items.push(publicItem(item))
      if (items.length === limit) {
        // 채웠다. 이 항목 뒤에서 이어 읽도록 커서를 다시 만든다.
        const more = i < page.items.length - 1 || page.nextCursor !== null
        const sk = idToSk(kind, item.id)
        return ok({ items, nextCursor: more && sk !== null ? encodeCursor(sk) : null })
      }
    }
    if (nextCursor === null) break
    cursor = nextCursor
  }
  return ok({ items, nextCursor })
}

/** `GET /me/records/{kind}/{id}`. 없음, 만료, 활성 purge 범위, 형식 오류는 모두 같은 404다. */
export async function getRecord(deps: ReadRouteDeps, ctx: MemberContext, req: GetRequest): Promise<RecordsRouteResponse> {
  const kind = req.pathKind as RecordKind
  if (!isValidRecordId(req.pathId)) return memberError('NOT_FOUND')
  const found = await deps.reader.getForOwner(ctx, kind, req.pathId)
  if (!found.found) return memberError('NOT_FOUND')
  return ok(publicItem(found.item))
}

export type DeleteRouteDeps = { store: Pick<RecordWriter, 'deleteRecord'> }

/**
 * `DELETE /me/records/{kind}/{id}` (design 6.2, 3.7.4). 멱등 `204`이며 저장 동의를 요구하지 않는다.
 * 없는 항목, 만료된 항목, 다른 사용자의 ID, 형식이 맞지 않는 ID가 모두 같은 `204`다(존재 여부를 알리지 않는다).
 * 경로는 본인의 파티션만 가리키므로 다른 사용자의 기록은 애초에 지워지지 않는다.
 * 계정 상태(`DELETING`, `TOMB`)는 저장소가 쓰기와 같은 트랜잭션의 조건으로 확인한다.
 */
export async function deleteRecord(deps: DeleteRouteDeps, ctx: MemberContext, req: GetRequest): Promise<RecordsRouteResponse> {
  const kind = req.pathKind as RecordKind
  const result = await deps.store.deleteRecord(ctx, kind, typeof req.pathId === 'string' ? req.pathId : '')
  if (!result.ok) return refusal(result)
  return { statusCode: 204, headers: { 'Cache-Control': 'no-store' }, body: '' }
}

export async function postRecord(deps: RecordsRouteDeps, ctx: MemberContext, req: RecordsRequest): Promise<RecordsRouteResponse> {
  const kind = req.pathKind as RecordKind
  // 경로의 단계 게이트(`parseRecordKind`)가 먼저 지나간 값이다. 아직 생성 경로가 없는 종류는 없는 경로로 취급한다.
  if (!ENABLED_CREATE_KINDS.includes(kind)) return memberError('NOT_FOUND')

  const envelope = parseJsonEnvelope(req)
  if (!envelope.ok) return envelope.response

  if (kind === 'mission') return postMission(deps, ctx, envelope.value)

  if (kind === 'fortune') {
    // 해석 문구는 저장하지 않는다. cardId는 범위 검증만 하며 개인화 근거로 쓰지 않는다.
    const parsed = validateCreateBody('fortune', envelope.value)
    if (!parsed.ok) return memberError('VALIDATION_FAILED', { violations: parsed.violations })

    const now = deps.now()
    const result = await deps.store.putRecord(ctx, { kind: 'fortune', body: parsed.value }, now)
    if (!result.ok) return refusal(result)

    return created({ id: result.id, category: parsed.value.category, cardId: parsed.value.cardId, viewedAt: now })
  }

  const parsed = validateCreateBody('archetype', envelope.value)
  if (!parsed.ok) return memberError('VALIDATION_FAILED', { violations: parsed.violations })

  const request: PutRecordRequest = { kind: 'archetype', body: parsed.value }
  const now = deps.now()
  const result = await deps.store.putRecord(ctx, request, now)
  if (!result.ok) return refusal(result)

  return created({ id: result.id, cardId: parsed.value.cardId, achievedAt: now })
}
