import type { ConsentPolicy } from '../../shared/memberConsent'
import { parseRecordKind } from '../../shared/memberContract'
import { resolveAccountState } from './accountState'
import { isMemberFailure, requireMember } from './auth/context'
import type { MemberContext, MemberEvent } from './auth/context'
import { memberError } from './http/errors'
import type { EnvelopeEvent } from './http/envelope'
import { SK, userPk } from './keys'
import type { Logger } from '../log/logger'
import { errorNameOf } from '../log/logger'
import type { JobTicket, RecordWriter } from './recordStore'
import { createReaders } from './readers'
import type { ReadTable } from './readers'
import { deleteAccount } from './routes/account'
import { putConsent } from './routes/consent'
import { exportMe } from './routes/export'
import { getMe } from './routes/me'
import { purgeRecords } from './routes/purge'
import { deleteRecord, getRecord, listRecords, postRecord } from './routes/records'

/**
 * `MeFunction` 핸들러 팩토리 (design 5.3, 6.2). 경로와 메서드를 라우트 표로 찾아 각 라우트 함수에 연결한다.
 *
 * 처리 순서: 인증(401) → 라우트 찾기(404) → `{kind}` 게이트(400) → 계정 상태 게이트(401/409) → 라우트 실행.
 * 계정 상태 게이트는 응답을 빨리 고르기 위한 읽기다. 쓰기의 안전은 각 쓰기가 같은 요청의 조건(`META` 확인)으로 지킨다 (3.7.4).
 *
 * 라우트를 추가하려면 `buildRoutes`의 표에 항목만 넣으면 된다. 표에 없는 경로와 메서드는 `404 NOT_FOUND`다.
 * 로그에는 기존 허용 키만 쓰며 사용자 식별자, 경로 변수 값, 본문, 오류 원문을 남기지 않는다 (요구사항 15).
 */

export type MeStore = Pick<RecordWriter, 'setConsent' | 'putRecord' | 'deleteRecord' | 'beginPurge' | 'requestAccountDeletion'> & {
  readonly table: ReadTable
}

export type MeConfig = { tableName: string }

export type MeHandlerDeps = {
  store: MeStore
  config: MeConfig
  logger: Logger
  now: () => number
  policy: ConsentPolicy
  /** purge 작업이 등록되었을 때 `AccountDeletionFunction`을 비동기로 깨운다. best-effort이며 실패해도 응답은 같다 */
  onPurgeQueued?: (job: JobTicket) => Promise<void>
  /** 계정 삭제 작업이 등록되었을 때 `AccountDeletionFunction`을 비동기로 깨운다. best-effort이며 실패해도 응답은 같다 */
  onDeletionQueued?: (job: JobTicket) => Promise<void>
}

// API Gateway HTTP API(payload v2)에서 쓰는 필드만 정의한다.
export type MeEvent = EnvelopeEvent &
  MemberEvent & {
    rawPath?: string
    queryStringParameters?: Record<string, string | undefined> | null
    requestContext?: MemberEvent['requestContext'] & {
      requestId?: string
      http?: { method?: string }
    }
  }

export type MeResponse = { statusCode: number; headers: Record<string, string>; body: string }
export type MeHandler = (event: MeEvent) => Promise<MeResponse>

type PathKind = 'record' | 'recordOrAll'

type RouteContext = {
  ctx: MemberContext
  event: MeEvent
  /** 경로의 `{kind}` 자리 값 (라우트에 `{kind}`가 있을 때) */
  kind?: string
  /** 경로의 `{id}` 자리 값 (라우트에 `{id}`가 있을 때) */
  id?: string
  deps: MeHandlerDeps
}

type Route = {
  method: string
  /** 예: `/me`, `/me/consent/{kind}` */
  pattern: string
  /** 기록 종류 게이트를 적용할 `{kind}`가 있으면 지정한다. 동의 `{kind}`는 라우트 함수가 직접 검증한다 */
  recordKind?: PathKind
  /** `DELETING`에서도 허용되는 라우트 (`DELETE /me/account`) */
  allowWhileDeleting?: boolean
  run: (rc: RouteContext) => Promise<MeResponse>
}

function readersOf(deps: MeHandlerDeps) {
  return createReaders({ table: deps.store.table, policy: deps.policy, now: () => new Date(deps.now()) })
}

function buildRoutes(): Route[] {
  return [
    {
      method: 'GET',
      pattern: '/me',
      run: ({ ctx, event, deps }) => getMe({ table: deps.store.table, policy: deps.policy }, ctx, event.queryStringParameters),
    },
    {
      method: 'PUT',
      pattern: '/me/consent/{kind}',
      run: ({ ctx, event, kind, deps }) =>
        putConsent(
          { store: deps.store, policy: deps.policy, now: () => new Date(deps.now()).toISOString(), onPurgeQueued: deps.onPurgeQueued },
          ctx,
          { headers: event.headers, body: event.body, isBase64Encoded: event.isBase64Encoded, pathKind: kind },
        ),
    },
    {
      method: 'GET',
      pattern: '/me/export',
      run: ({ ctx, deps }) =>
        exportMe({ table: deps.store.table, reader: readersOf(deps), now: () => new Date(deps.now()).toISOString() }, ctx),
    },
    {
      method: 'POST',
      pattern: '/me/records/{kind}',
      recordKind: 'record',
      run: ({ ctx, event, kind, deps }) =>
        postRecord(
          {
            store: deps.store,
            reader: readersOf(deps),
            now: () => new Date(deps.now()).toISOString(),
          },
          ctx,
          {
            headers: event.headers,
            body: event.body,
            isBase64Encoded: event.isBase64Encoded,
            pathKind: kind,
          },
        ),
    },
    {
      method: 'GET',
      pattern: '/me/records/{kind}',
      recordKind: 'record',
      run: ({ ctx, event, kind, deps }) =>
        listRecords({ reader: readersOf(deps) }, ctx, { pathKind: kind, query: event.queryStringParameters }),
    },
    {
      method: 'GET',
      pattern: '/me/records/{kind}/{id}',
      recordKind: 'record',
      run: ({ ctx, kind, id, deps }) => getRecord({ reader: readersOf(deps) }, ctx, { pathKind: kind, pathId: id }),
    },
    {
      method: 'DELETE',
      pattern: '/me/records/{kind}/{id}',
      recordKind: 'record',
      run: ({ ctx, kind, id, deps }) => deleteRecord({ store: deps.store }, ctx, { pathKind: kind, pathId: id }),
    },
    {
      method: 'DELETE',
      pattern: '/me/records/{kind}',
      recordKind: 'recordOrAll',
      run: ({ ctx, event, kind, deps }) =>
        purgeRecords(
          { store: deps.store, now: () => new Date(deps.now()).toISOString(), onPurgeQueued: deps.onPurgeQueued },
          ctx,
          { pathKind: kind, query: event.queryStringParameters },
        ),
    },
    {
      method: 'DELETE',
      pattern: '/me/account',
      allowWhileDeleting: true,
      run: ({ ctx, deps }) =>
        deleteAccount(
          { store: deps.store, now: () => new Date(deps.now()).toISOString(), onDeletionQueued: deps.onDeletionQueued },
          ctx,
        ),
    },
  ]
}

function splitPath(path: string): string[] {
  return path.split('/').filter((s) => s.length > 0)
}

function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

type Match = { route: Route; kind?: string; id?: string }

function matchRoute(routes: readonly Route[], method: string, rawPath: string): Match | undefined {
  const actual = splitPath(rawPath)
  for (const route of routes) {
    if (route.method !== method) continue
    const expected = splitPath(route.pattern)
    if (expected.length !== actual.length) continue
    let kind: string | undefined
    let id: string | undefined
    let ok = true
    for (let i = 0; i < expected.length; i += 1) {
      if (expected[i] === '{kind}') kind = safeDecode(actual[i])
      else if (expected[i] === '{id}') id = safeDecode(actual[i])
      else if (expected[i] !== actual[i]) {
        ok = false
        break
      }
    }
    if (ok) return { route, kind, id }
  }
  return undefined
}

function errorCodeOf(response: MeResponse): string | undefined {
  try {
    const code = (JSON.parse(response.body) as { error?: { code?: unknown } })?.error?.code
    return typeof code === 'string' ? code : undefined
  } catch {
    return undefined
  }
}

export function createMeHandler(deps: MeHandlerDeps): MeHandler {
  const { store, logger, now } = deps
  const routes = buildRoutes()

  async function process(event: MeEvent): Promise<{ response: MeResponse; route: string }> {
    const member = requireMember(event)
    if (isMemberFailure(member)) return { response: member, route: 'unauthenticated' }
    const ctx = member

    const method = (event?.requestContext?.http?.method ?? '').toUpperCase()
    const match = matchRoute(routes, method, typeof event.rawPath === 'string' ? event.rawPath : '')
    if (!match) return { response: memberError('NOT_FOUND'), route: 'unmatched' }
    const { route, kind, id } = match
    const label = `${route.method} ${route.pattern}`

    if (route.recordKind) {
      const parsed = parseRecordKind(kind, { allowAll: route.recordKind === 'recordOrAll' })
      if (!parsed.ok) return { response: memberError('VALIDATION_FAILED', { violations: parsed.violations }), route: label }
    }

    const pk = userPk(ctx.userId)
    const [metaItem, tomb] = await Promise.all([
      store.table.getItem({ pk, sk: SK.meta }, { consistentRead: true }),
      store.table.getItem({ pk, sk: SK.tomb }, { consistentRead: true }),
    ])
    const state = resolveAccountState(metaItem, tomb)
    if (state === 'TOMB') return { response: memberError('UNAUTHORIZED'), route: label }
    if (state === 'DELETING' && !route.allowWhileDeleting) return { response: memberError('ACCOUNT_DELETING'), route: label }

    return { response: await route.run({ ctx, event, kind, id, deps }), route: label }
  }

  return async function handler(event: MeEvent): Promise<MeResponse> {
    const startedAt = now()
    let response: MeResponse
    let route = 'unknown'
    let errorName: string | undefined
    try {
      const out = await process(event)
      response = out.response
      route = out.route
    } catch (error) {
      errorName = errorNameOf(error)
      response = memberError('INTERNAL')
    }

    try {
      logger.request({
        requestId: event?.requestContext?.requestId,
        route,
        status: response.statusCode,
        durationMs: now() - startedAt,
        errorCode: errorCodeOf(response),
        errorName,
      })
    } catch {
      // 로깅 실패가 응답을 막지 않는다.
    }
    return response
  }
}
