import { describe, expect, it, vi } from 'vitest'
import type { ConsentPolicy } from '../../shared/memberConsent'
import { createMeHandler } from '../../src/member/createMeHandler'
import type { MeEvent } from '../../src/member/createMeHandler'
import { DynamoRecordStore } from '../../src/member/dynamoRecordStore'
import { InMemoryRecordStore, InMemoryTable } from '../../src/member/inMemoryRecordStore'
import type { Item } from '../../src/member/inMemoryRecordStore'
import { buildMetaItem } from '../../src/member/items'
import { userPk } from '../../src/member/keys'
import { PURGE_START_DELAY_MS } from '../../src/member/purgeBegin'
import type { JobTicket } from '../../src/member/recordStore'
import type { DocClientLike } from '../../src/member/transact'
import { createLogger } from '../../src/log/logger'

// Requirements 12.6~12.10, 13.13 / design 6.2.3, 9.6.5, 3.7.4 PURGE_BEGIN_GUARD / V-M13

const SUB = '11111111-2222-3333-4444-555555555555'
const PK = userPk(SUB)
const ctx = { userId: SUB }
const T0 = Date.parse('2026-03-01T00:00:00.000Z')
const NOW = '2026-03-01T00:00:00.000Z'
const LATER = '2026-03-01T01:00:00.000Z'
const POLICY: ConsentPolicy = { minimumTextVersion: { storage: '2', analysis: '3' } }

function setup(opts: { maxActivePurges?: number; onPurgeQueued?: (job: JobTicket) => Promise<void>; clock?: () => number } = {}) {
  const table = new InMemoryTable()
  const store = new InMemoryRecordStore(table, { maxActivePurges: opts.maxActivePurges })
  const handler = createMeHandler({
    store,
    config: { tableName: 't' },
    logger: createLogger(() => {}, () => T0),
    now: opts.clock ?? (() => T0),
    policy: POLICY,
    onPurgeQueued: opts.onPurgeQueued,
  })
  return { table, store, handler }
}

function event(method: string, path: string, query?: Record<string, string>): MeEvent {
  return {
    rawPath: path,
    queryStringParameters: query ?? null,
    requestContext: {
      requestId: 'req-1',
      http: { method },
      authorizer: { jwt: { claims: { sub: SUB, token_use: 'access' } } },
    },
    headers: {},
  }
}
const del = (kind: string, query?: Record<string, string>) => event('DELETE', `/me/records/${kind}`, query)
const json = (r: { body: string }) => JSON.parse(r.body)

function seedMeta(table: InMemoryTable, extra: Record<string, unknown> = {}) {
  table.seed({
    ...buildMetaItem(SUB, NOW),
    storage: { granted: true, textVersion: '2', changedAt: NOW },
    rev: 1,
    ...extra,
  } as unknown as Item)
}

function seedArch(table: InMemoryTable, day: string) {
  const at = `${day}T00:00:00.000Z`
  const sk = `ARCH#${at}#aabbccdd`
  table.seed({ pk: PK, sk, createdAt: at, cardId: 1, achievedAt: at } as unknown as Item)
  return sk
}

const metaOf = (table: InMemoryTable) => table.dump().find((i) => i.sk === 'META') as Item | undefined
const pending = (table: InMemoryTable) => table.dump().filter((i) => i.pk === 'PENDING')

describe('DELETE /me/records/{kind} (InMemory)', () => {
  it('202 { job }을 돌려주고 META.purges와 PENDING PURGE를 함께 쓰며 기록은 지우지 않는다', async () => {
    const { table, handler } = setup()
    seedMeta(table)
    const sk = seedArch(table, '2026-02-01')

    const r = await handler(del('archetype'))
    expect(r.statusCode).toBe(202)
    expect(r.headers['Cache-Control']).toBe('no-store')
    const { job } = json(r)
    expect(job).toEqual({
      id: expect.stringMatching(/^[0-9a-f]{16}$/),
      type: 'PURGE',
      status: 'QUEUED',
      requestedAt: NOW,
      cutoff: NOW,
      scope: { kind: 'archetype', from: null, to: null },
    })
    expect(metaOf(table)?.purges).toEqual({
      'archetype:*:*': { jobId: job.id, kind: 'archetype', from: null, to: null, cutoff: NOW, requestedAt: NOW },
    })
    expect(metaOf(table)?.rev).toBe(1)
    const [p] = pending(table)
    expect(p).toMatchObject({
      sk: `PURGE#${SUB}#archetype:*:*`,
      type: 'PURGE',
      status: 'QUEUED',
      jobId: job.id,
      cutoff: NOW,
      nextAttemptAt: T0 + PURGE_START_DELAY_MS,
    })
    expect(table.dump().some((i) => i.sk === sk)).toBe(true)
  })

  it('from, to 범위는 scopeKey와 scope에 반영된다', async () => {
    const { table, handler } = setup()
    seedMeta(table)
    const r = await handler(del('mission', { from: '2026-01-01', to: '2026-01-31' }))
    expect(r.statusCode).toBe(202)
    expect(json(r).job.scope).toEqual({ kind: 'mission', from: '2026-01-01', to: '2026-01-31' })
    expect(Object.keys(metaOf(table)?.purges as object)).toEqual(['mission:2026-01-01:2026-01-31'])
  })

  it('같은 범위를 반복하면 기존 작업을 돌려주고 기준 시각과 PENDING은 그대로다', async () => {
    let now = T0
    const { table, handler } = setup({ clock: () => now })
    seedMeta(table)
    const first = json(await handler(del('mission')))
    now = Date.parse(LATER)
    const second = await handler(del('mission'))
    expect(second.statusCode).toBe(202)
    expect(json(second).job).toEqual(first.job)
    expect(json(second).job.cutoff).toBe(NOW)
    expect(pending(table)).toHaveLength(1)
    expect(Object.keys(metaOf(table)?.purges as object)).toHaveLength(1)
  })

  it('범위가 다른 purge는 상한까지 동시에 허용하고 초과하면 409 PURGE_LIMIT이다', async () => {
    const { table, handler } = setup({ maxActivePurges: 2 })
    seedMeta(table)
    expect((await handler(del('mission'))).statusCode).toBe(202)
    expect((await handler(del('fortune'))).statusCode).toBe(202)
    const over = await handler(del('archetype'))
    expect(over.statusCode).toBe(409)
    expect(json(over).error).toEqual({ code: 'CONFLICT', reason: 'PURGE_LIMIT' })
    expect(pending(table)).toHaveLength(2)
    // 상한에 도달해도 이미 진행 중인 범위의 반복은 기존 작업을 돌려준다
    expect((await handler(del('mission'))).statusCode).toBe(202)
  })

  it('cutoff 이전 기록만 가려지고 cutoff 이후 기록은 가려지지 않는다', async () => {
    const { table, handler } = setup()
    seedMeta(table)
    seedArch(table, '2026-02-01')
    seedArch(table, '2026-03-05')
    expect(json(await handler(event('GET', '/me/records/archetype'))).items).toHaveLength(2)

    await handler(del('archetype'))
    const items = json(await handler(event('GET', '/me/records/archetype'))).items
    expect(items).toHaveLength(1)
    expect(items[0].id).toContain('2026-03-05')
  })

  it('{kind}=all은 confirm=all이 있어야 하고 없으면 아무것도 쓰지 않는다', async () => {
    const { table, handler } = setup()
    seedMeta(table)
    const missing = await handler(del('all'))
    expect(missing.statusCode).toBe(400)
    expect(json(missing).error.violations).toEqual([{ field: 'confirm', rule: 'required' }])
    const wrong = await handler(del('all', { confirm: 'yes' }))
    expect(json(wrong).error.violations).toEqual([{ field: 'confirm', rule: 'invalid_format' }])
    expect(pending(table)).toHaveLength(0)
    expect(metaOf(table)?.purges).toEqual({})

    const ok = await handler(del('all', { confirm: 'all' }))
    expect(ok.statusCode).toBe(202)
    expect(json(ok).job.scope).toEqual({ kind: 'all', from: null, to: null })
    expect(Object.keys(metaOf(table)?.purges as object)).toEqual(['all:*:*'])
  })

  it('쿼리를 검증한다 (형식, 순서, 알 수 없는 필드, all이 아닌 종류의 confirm)', async () => {
    const { table, handler } = setup()
    seedMeta(table)
    const rules = async (kind: string, query: Record<string, string>) =>
      json(await handler(del(kind, query))).error.violations.map((v: { field: string; rule: string }) => `${v.field}:${v.rule}`)
    expect(await rules('mission', { from: '2026-13-01' })).toEqual(['from:invalid_format'])
    expect(await rules('mission', { from: '2026-02-01', to: '2026-01-01' })).toEqual(['from:out_of_range'])
    expect(await rules('mission', { userId: 'x' })).toEqual(['userId:unknown_field'])
    expect(await rules('mission', { confirm: 'all' })).toEqual(['confirm:unknown_field'])
    expect(await rules('report', {})).toEqual(['kind:invalid_format'])
    expect(pending(table)).toHaveLength(0)
  })

  it('깨우기 훅을 호출하고, 훅이 실패해도 응답은 202다', async () => {
    const onPurgeQueued = vi.fn().mockResolvedValue(undefined)
    const a = setup({ onPurgeQueued })
    seedMeta(a.table)
    const r = await a.handler(del('mission'))
    expect(r.statusCode).toBe(202)
    expect(onPurgeQueued).toHaveBeenCalledTimes(1)
    expect(onPurgeQueued.mock.calls[0][0].id).toBe(json(r).job.id)

    const b = setup({ onPurgeQueued: () => Promise.reject(new Error('boom')) })
    seedMeta(b.table)
    expect((await b.handler(del('mission'))).statusCode).toBe(202)
  })

  it('저장 동의가 철회된 계정도 삭제할 수 있다', async () => {
    const { table, handler } = setup()
    seedMeta(table, { storage: { granted: false, textVersion: '2', changedAt: NOW } })
    expect((await handler(del('mission'))).statusCode).toBe(202)
  })

  it('DELETING 계정은 409 ACCOUNT_DELETING, TOMB는 401이고 아무것도 쓰지 않는다', async () => {
    const a = setup()
    seedMeta(a.table, { state: 'DELETING' })
    const r = await a.handler(del('mission'))
    expect(r.statusCode).toBe(409)
    expect(json(r).error.code).toBe('ACCOUNT_DELETING')
    expect(pending(a.table)).toHaveLength(0)

    const b = setup()
    b.table.seed({ pk: PK, sk: 'TOMB' } as unknown as Item)
    expect((await b.handler(del('mission'))).statusCode).toBe(401)
  })

  it('저장소: DELETING에서 직접 호출해도 거절하고, TOMB는 UNAUTHORIZED다 (게이트와 별개로 조건이 지킨다)', async () => {
    const a = setup()
    seedMeta(a.table, { state: 'DELETING' })
    expect(await a.store.beginPurge(ctx, { kind: 'mission', from: null, to: null }, NOW)).toEqual({ ok: false, reason: 'ACCOUNT_DELETING' })
    const b = setup()
    b.table.seed({ pk: PK, sk: 'TOMB' } as unknown as Item)
    expect(await b.store.beginPurge(ctx, { kind: 'mission', from: null, to: null }, NOW)).toEqual({ ok: false, reason: 'UNAUTHORIZED' })
    expect(pending(b.table)).toHaveLength(0)
  })

  it('META가 없으면 지울 기록이 없으므로 204이고 아무것도 만들지 않는다', async () => {
    const { table, handler } = setup()
    const r = await handler(del('mission'))
    expect(r.statusCode).toBe(204)
    expect(r.body).toBe('')
    expect(table.dump()).toEqual([])
  })

  it('다른 사용자의 purge나 작업에 영향을 주지 않는다', async () => {
    const { table, handler } = setup()
    seedMeta(table)
    const other = userPk('99999999-2222-3333-4444-555555555555')
    table.seed({ ...buildMetaItem('99999999-2222-3333-4444-555555555555', NOW) } as unknown as Item)
    await handler(del('mission'))
    expect(table.dump().find((i) => i.pk === other && i.sk === 'META')?.purges).toEqual({})
  })
})

// ---- Dynamo 요청 모양 ----

type Sent = { name: string; input: any }
class CancelError extends Error {
  CancellationReasons: unknown[]
  constructor(reasons: unknown[]) {
    super('canceled')
    this.name = 'TransactionCanceledException'
    this.CancellationReasons = reasons
  }
}

function fakeClient(script: { get?: unknown[]; transact?: Array<unknown | Error> }) {
  const sent: Sent[] = []
  const gets = [...(script.get ?? [])]
  const transacts = [...(script.transact ?? [])]
  const client: DocClientLike = {
    async send(command: any) {
      const name = command.constructor.name as string
      sent.push({ name, input: command.input })
      const next = name === 'GetCommand' ? gets.shift() : transacts.shift()
      if (next instanceof Error) throw next
      return name === 'GetCommand' ? { Item: next } : (next ?? {})
    },
  }
  return { client, sent, transactions: () => sent.filter((s) => s.name === 'TransactWriteCommand').map((s) => s.input.TransactItems as any[]) }
}
const dynamo = (client: DocClientLike) => new DynamoRecordStore({ tableName: 'tbl', client })
const activeMeta = (extra: Record<string, unknown> = {}) => ({
  pk: PK,
  sk: 'META',
  state: 'ACTIVE',
  rev: 1,
  purges: {},
  ...extra,
})
const fail = (item?: unknown) => ({ Code: 'ConditionalCheckFailed', Item: item })
const ok = { Code: 'None' }
const scope = { kind: 'mission' as const, from: '2026-01-01', to: null }
const SCOPE_KEY = 'mission:2026-01-01:*'

describe('beginPurge (DynamoRecordStore 요청 모양)', () => {
  it('META Update(PURGE_BEGIN_GUARD)와 PENDING Put 둘뿐이고, 같은 항목의 ConditionCheck와 rev 변경이 없다', async () => {
    const f = fakeClient({ transact: [{}] })
    const r = await dynamo(f.client).beginPurge(ctx, scope, NOW)
    expect(r).toMatchObject({ ok: true, job: { type: 'PURGE', status: 'QUEUED', requestedAt: NOW } })

    const [items] = f.transactions()
    expect(items).toHaveLength(2)
    expect(items?.some((i) => i.ConditionCheck)).toBe(false)
    const u = items?.[0].Update
    expect(u).toMatchObject({
      TableName: 'tbl',
      Key: { pk: PK, sk: 'META' },
      UpdateExpression: 'SET #purges.#scopeKey = :purge',
      ConditionExpression: '#state = :ACTIVE AND size(#purges) < :max AND attribute_not_exists(#purges.#scopeKey)',
      ExpressionAttributeNames: { '#state': 'state', '#purges': 'purges', '#scopeKey': SCOPE_KEY },
      ExpressionAttributeValues: {
        ':ACTIVE': 'ACTIVE',
        ':max': 5,
        ':purge': { kind: 'mission', from: '2026-01-01', to: null, cutoff: NOW, requestedAt: NOW },
      },
      ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
    })
    expect(items?.[1].Put).toMatchObject({
      TableName: 'tbl',
      ConditionExpression: 'attribute_not_exists(sk)',
      Item: {
        pk: 'PENDING',
        sk: `PURGE#${SUB}#${SCOPE_KEY}`,
        type: 'PURGE',
        status: 'QUEUED',
        cutoff: NOW,
        nextAttemptAt: T0 + PURGE_START_DELAY_MS,
      },
    })
    expect(Object.hasOwn(items?.[1].Put.Item, 'expiresAt')).toBe(false)
    expect(items?.[1].Put.Item.jobId).toBe(items?.[0].Update.ExpressionAttributeValues[':purge'].jobId)
  })

  it('같은 범위가 이미 있으면 기존 작업을 돌려준다 (기준 시각 유지)', async () => {
    const existing = { jobId: 'abc0123456789def', kind: 'mission', from: '2026-01-01', to: null, cutoff: NOW, requestedAt: NOW }
    const f = fakeClient({ transact: [new CancelError([fail(activeMeta({ purges: { [SCOPE_KEY]: existing } })), ok])] })
    const r = await dynamo(f.client).beginPurge(ctx, scope, LATER)
    expect(r).toEqual({ ok: true, job: { id: 'abc0123456789def', type: 'PURGE', status: 'QUEUED', requestedAt: NOW } })
    expect(f.transactions()).toHaveLength(1)
  })

  it('상한이면 PURGE_LIMIT, DELETING이면 ACCOUNT_DELETING이다', async () => {
    const full = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`goal:*:${i}`, {}]))
    const a = fakeClient({ transact: [new CancelError([fail(activeMeta({ purges: full })), ok])] })
    expect(await dynamo(a.client).beginPurge(ctx, scope, NOW)).toEqual({ ok: false, reason: 'PURGE_LIMIT' })
    const b = fakeClient({ transact: [new CancelError([fail(activeMeta({ state: 'DELETING' })), ok])] })
    expect(await dynamo(b.client).beginPurge(ctx, scope, NOW)).toEqual({ ok: false, reason: 'ACCOUNT_DELETING' })
  })

  it('취소 사유에 항목이 없으면 다시 읽고, META도 TOMB도 없으면 job 없이 성공한다', async () => {
    const f = fakeClient({ get: [undefined, undefined], transact: [new CancelError([fail(), ok])] })
    expect(await dynamo(f.client).beginPurge(ctx, scope, NOW)).toEqual({ ok: true, job: null })
    const t = fakeClient({ get: [undefined, { pk: PK, sk: 'TOMB' }], transact: [new CancelError([fail(), ok])] })
    expect(await dynamo(t.client).beginPurge(ctx, scope, NOW)).toEqual({ ok: false, reason: 'UNAUTHORIZED' })
  })

  it('트랜잭션 충돌은 다시 보내고, 계속되면 CONFLICT다', async () => {
    const conflict = () => new CancelError([{ Code: 'TransactionConflict' }, ok])
    const a = fakeClient({ transact: [conflict(), {}] })
    expect(await dynamo(a.client).beginPurge(ctx, scope, NOW)).toMatchObject({ ok: true })
    expect(a.transactions()).toHaveLength(2)
    const b = fakeClient({ transact: [conflict(), conflict(), conflict()] })
    expect(await dynamo(b.client).beginPurge(ctx, scope, NOW)).toEqual({ ok: false, reason: 'CONFLICT' })
    expect(b.transactions()).toHaveLength(3)
  })

  it('예상하지 못한 취소 사유는 던진다', async () => {
    const f = fakeClient({ transact: [new CancelError([{ Code: 'ValidationError' }, ok])] })
    await expect(dynamo(f.client).beginPurge(ctx, scope, NOW)).rejects.toThrow('TransactionCanceled:ValidationError,None')
  })
})
