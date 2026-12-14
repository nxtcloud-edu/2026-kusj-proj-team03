import { describe, expect, it, vi } from 'vitest'
import type { ConsentPolicy } from '../../shared/memberConsent'
import { createMeHandler } from '../../src/member/createMeHandler'
import type { MeEvent } from '../../src/member/createMeHandler'
import { InMemoryRecordStore, InMemoryTable } from '../../src/member/inMemoryRecordStore'
import type { Item } from '../../src/member/inMemoryRecordStore'
import { userPk } from '../../src/member/keys'
import { PURGE_START_DELAY_MS } from '../../src/member/purgeBegin'
import type { JobTicket } from '../../src/member/recordStore'
import { createLogger } from '../../src/log/logger'

// Requirements 13.3, 13.13, 12.10 / design 6.2, 9.6.5, 3.7.4

const SUB = '11111111-2222-3333-4444-555555555555'
const PK = userPk(SUB)
const T0 = Date.parse('2026-03-01T00:00:00.000Z')
const POLICY: ConsentPolicy = { minimumTextVersion: { storage: '2', analysis: '3' } }
const JSON_HEADERS = { 'content-type': 'application/json' }

function setup(onPurgeQueued?: (job: JobTicket) => Promise<void>) {
  const clock = { ms: T0 }
  const table = new InMemoryTable()
  const store = new InMemoryRecordStore(table)
  const handler = createMeHandler({
    store,
    config: { tableName: 't' },
    logger: createLogger(() => {}, () => clock.ms),
    now: () => clock.ms,
    policy: POLICY,
    onPurgeQueued,
  })
  return { table, clock, handler }
}

function event(method: string, path: string, opts: { body?: unknown; query?: Record<string, string> } = {}): MeEvent {
  return {
    rawPath: path,
    queryStringParameters: opts.query ?? null,
    requestContext: {
      requestId: 'req-1',
      http: { method },
      authorizer: { jwt: { claims: { sub: SUB, token_use: 'access' } } },
    },
    headers: opts.body === undefined ? {} : JSON_HEADERS,
    ...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) }),
  }
}
const consent = (kind: string, body: unknown) => event('PUT', `/me/consent/${kind}`, { body })
const json = (r: { body: string }) => JSON.parse(r.body)
const pending = (table: InMemoryTable) => table.dump().filter((i) => i.pk === 'PENDING')
const metaOf = (table: InMemoryTable) => table.dump().find((i) => i.sk === 'META') as Item
const WITHDRAW = { granted: false, existingRecords: 'DELETE' }

function seedArch(table: InMemoryTable, iso: string, cardId: number) {
  table.seed({ pk: PK, sk: `ARCH#${iso}#aabbccdd`, createdAt: iso, cardId, achievedAt: iso } as unknown as Item)
}
const cards = async (handler: ReturnType<typeof setup>['handler']) =>
  json(await handler(event('GET', '/me/records/archetype'))).items.map((i: { cardId: number }) => i.cardId)

describe('저장 동의 철회 existingRecords: DELETE', () => {
  it('beginPurge와 같은 202 { job } 계약과 같은 PENDING 항목을 쓴다', async () => {
    const queued = vi.fn(async () => {})
    const a = setup(queued)
    await a.handler(consent('storage', { granted: true, textVersion: '2' }))
    a.clock.ms = T0 + 1000
    const withdrawn = await a.handler(consent('storage', WITHDRAW))

    const b = setup()
    await b.handler(consent('storage', { granted: true, textVersion: '2' }))
    b.clock.ms = T0 + 1000
    const direct = await b.handler(event('DELETE', '/me/records/all', { query: { confirm: 'all' } }))

    expect(withdrawn.statusCode).toBe(202)
    expect(direct.statusCode).toBe(202)
    expect(json(withdrawn).job).toEqual(json(direct).job)
    expect(Object.keys(json(withdrawn).job).sort()).toEqual(['cutoff', 'id', 'requestedAt', 'scope', 'status', 'type'])
    expect(json(withdrawn).consent.storage.granted).toBe(false)

    const [pa] = pending(a.table)
    const [pb] = pending(b.table)
    expect(pa).toEqual(pb)
    expect(pa).toMatchObject({ type: 'PURGE', status: 'QUEUED', nextAttemptAt: T0 + 1000 + PURGE_START_DELAY_MS })
    expect(metaOf(a.table).purges).toEqual(metaOf(b.table).purges)

    expect(queued).toHaveBeenCalledTimes(1)
    expect(queued).toHaveBeenCalledWith(expect.objectContaining({ id: json(withdrawn).job.id, type: 'PURGE' }))
  })

  it('요청 시각 이전 기록만 숨기고, 재동의 뒤 새 기록은 보인다', async () => {
    const { table, clock, handler } = setup()
    await handler(consent('storage', { granted: true, textVersion: '2' }))
    seedArch(table, '2026-02-01T00:00:00.000Z', 1)
    clock.ms = T0 + 60_000
    const r = await handler(consent('storage', WITHDRAW))
    expect(json(r).job.cutoff).toBe(new Date(clock.ms).toISOString())
    expect(await cards(handler)).toEqual([])

    // 기록은 요청 안에서 지우지 않는다
    expect(table.dump().filter((i) => i.sk.startsWith('ARCH#'))).toHaveLength(1)

    clock.ms = T0 + 120_000
    await handler(consent('storage', { granted: true, textVersion: '2' }))
    seedArch(table, new Date(clock.ms + 1000).toISOString(), 2)
    expect(await cards(handler)).toEqual([2])
  })

  it('같은 범위 purge가 이미 있으면 기존 작업을 돌려주고 기준 시각을 유지한다', async () => {
    const queued = vi.fn(async () => {})
    const { table, clock, handler } = setup(queued)
    await handler(consent('storage', { granted: true, textVersion: '2' }))
    clock.ms = T0 + 1000
    const first = json(await handler(event('DELETE', '/me/records/all', { query: { confirm: 'all' } })))

    clock.ms = T0 + 5000
    const r = await handler(consent('storage', WITHDRAW))
    expect(r.statusCode).toBe(202)
    expect(json(r).job).toEqual(first.job)
    expect(pending(table)).toHaveLength(1)
    expect(Object.keys(metaOf(table).purges as object)).toEqual(['all:*:*'])
    expect(queued).toHaveBeenCalledTimes(2)
  })

  it('KEEP은 purge와 PENDING을 만들지 않는다', async () => {
    const queued = vi.fn(async () => {})
    const { table, clock, handler } = setup(queued)
    await handler(consent('storage', { granted: true, textVersion: '2' }))
    clock.ms = T0 + 1000
    const r = await handler(consent('storage', { granted: false, existingRecords: 'KEEP' }))
    expect(r.statusCode).toBe(200)
    expect(json(r).job).toBeUndefined()
    expect(pending(table)).toEqual([])
    expect(queued).not.toHaveBeenCalled()
  })
})
