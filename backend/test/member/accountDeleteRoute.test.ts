import { describe, expect, it, vi } from 'vitest'
import type { ConsentPolicy } from '../../shared/memberConsent'
import { DELETE_BEGIN_GUARD } from '../../src/member/accountState'
import { createMeHandler } from '../../src/member/createMeHandler'
import type { MeEvent } from '../../src/member/createMeHandler'
import { DynamoRecordStore } from '../../src/member/dynamoRecordStore'
import { InMemoryRecordStore, InMemoryTable } from '../../src/member/inMemoryRecordStore'
import type { Item } from '../../src/member/inMemoryRecordStore'
import { buildMetaItem } from '../../src/member/items'
import { jobIdOf, userPk } from '../../src/member/keys'
import type { JobTicket } from '../../src/member/recordStore'
import type { DocClientLike } from '../../src/member/transact'
import { createLogger } from '../../src/log/logger'

// Requirements 14.1, 14.10, 14.11 / design 6.2.4, 9.6.4, 4.3.1, 3.7.4 DELETE_BEGIN_GUARD / T-03, V-M13

const SUB = '11111111-2222-3333-4444-555555555555'
const PK = userPk(SUB)
const PENDING_SK = `ACCOUNT_DELETE#${SUB}`
const JOB_ID = jobIdOf(PENDING_SK)
const ctx = { userId: SUB }
const T0 = Date.parse('2026-03-01T00:00:00.000Z')
const NOW = '2026-03-01T00:00:00.000Z'
const LATER = '2026-03-01T01:00:00.000Z'
const POLICY: ConsentPolicy = { minimumTextVersion: { storage: '2', analysis: '3' } }

function setup(opts: { onDeletionQueued?: (job: JobTicket) => Promise<void>; clock?: () => number } = {}) {
  const table = new InMemoryTable()
  const store = new InMemoryRecordStore(table)
  const handler = createMeHandler({
    store,
    config: { tableName: 't' },
    logger: createLogger(() => {}, () => T0),
    now: opts.clock ?? (() => T0),
    policy: POLICY,
    onDeletionQueued: opts.onDeletionQueued,
  })
  return { table, store, handler }
}

function event(method: string, path: string): MeEvent {
  return {
    rawPath: path,
    queryStringParameters: null,
    requestContext: {
      requestId: 'req-1',
      http: { method },
      authorizer: { jwt: { claims: { sub: SUB, token_use: 'access' } } },
    },
    headers: {},
  }
}
const deleteAccount = () => event('DELETE', '/me/account')
const json = (r: { body: string }) => JSON.parse(r.body)

const metaOf = (table: InMemoryTable) => table.dump().find((i) => i.sk === 'META') as Item | undefined
const pending = (table: InMemoryTable) => table.dump().filter((i) => i.pk === 'PENDING')

describe('DELETE /me/account (InMemory)', () => {
  it('META가 없어도 최소 DELETING META와 ACCOUNT_DELETE 작업을 만들고 202 { job }을 돌려준다 (T-03)', async () => {
    const { table, handler } = setup()
    const r = await handler(deleteAccount())
    expect(r.statusCode).toBe(202)
    expect(r.headers['Cache-Control']).toBe('no-store')
    expect(json(r)).toEqual({ job: { id: JOB_ID, type: 'ACCOUNT_DELETE', status: 'QUEUED', requestedAt: NOW } })

    expect(metaOf(table)).toEqual({
      pk: PK,
      sk: 'META',
      schemaVersion: 1,
      createdAt: NOW,
      state: 'DELETING',
      storage: { granted: false, textVersion: null, changedAt: null },
      analysis: { granted: false, textVersion: null, changedAt: null },
      rev: 0,
      purges: {},
      deleteRequestedAt: NOW,
      deleteJobId: JOB_ID,
    })
    const [p] = pending(table)
    expect(p).toMatchObject({
      sk: PENDING_SK,
      type: 'ACCOUNT_DELETE',
      status: 'QUEUED',
      jobId: JOB_ID,
      userId: SUB,
      phase: 'RECORDS',
      nextAttemptAt: T0,
      requestedAt: NOW,
    })
    expect(Object.hasOwn(p as object, 'expiresAt')).toBe(false)
  })

  it('ACTIVE META에서는 state와 삭제 표시만 바꾸고 동의와 rev는 그대로 둔다', async () => {
    const { table, handler } = setup()
    const consent = { granted: true, textVersion: '2', changedAt: NOW }
    table.seed({ ...buildMetaItem(SUB, '2026-01-01T00:00:00.000Z'), storage: consent, rev: 4 } as unknown as Item)
    expect((await handler(deleteAccount())).statusCode).toBe(202)
    expect(metaOf(table)).toMatchObject({
      createdAt: '2026-01-01T00:00:00.000Z',
      state: 'DELETING',
      storage: consent,
      rev: 4,
      deleteRequestedAt: NOW,
      deleteJobId: JOB_ID,
    })
  })

  it('반복 호출은 같은 jobId와 현재 상태를 돌려주고 아무것도 바꾸지 않는다 (DELETING 중에도 허용)', async () => {
    let now = T0
    const { table, handler } = setup({ clock: () => now })
    const first = json(await handler(deleteAccount()))
    const before = table.dump()

    now = Date.parse(LATER)
    table.seed({ ...(pending(table)[0] as Item), status: 'RUNNING' })
    const second = await handler(deleteAccount())
    expect(second.statusCode).toBe(202)
    expect(json(second).job).toEqual({ ...first.job, status: 'RUNNING' })
    expect(json(second).job.id).toBe(first.job.id)
    expect(metaOf(table)?.deleteRequestedAt).toBe(NOW)
    expect(pending(table)).toHaveLength(1)
    expect(table.dump().map((i) => i.sk)).toEqual(before.map((i) => i.sk))
  })

  it('삭제 중에는 다른 회원 API가 409 ACCOUNT_DELETING이다', async () => {
    const { handler } = setup()
    await handler(deleteAccount())
    const r = await handler(event('GET', '/me'))
    expect(r.statusCode).toBe(409)
    expect(json(r).error.code).toBe('ACCOUNT_DELETING')
  })

  it('TOMB가 있으면 401이고 아무것도 쓰지 않는다', async () => {
    const { table, handler } = setup()
    table.seed({ pk: PK, sk: 'TOMB' } as unknown as Item)
    const r = await handler(deleteAccount())
    expect(r.statusCode).toBe(401)
    expect(pending(table)).toHaveLength(0)
    expect(metaOf(table)).toBeUndefined()
  })

  it('저장소: TOMB는 UNAUTHORIZED다 (게이트와 별개로 조건이 지킨다)', async () => {
    const { table, store } = setup()
    table.seed({ pk: PK, sk: 'TOMB' } as unknown as Item)
    expect(await store.requestAccountDeletion(ctx, NOW)).toEqual({ ok: false, reason: 'UNAUTHORIZED' })
  })

  it('깨우기 훅을 호출하고, 훅이 실패해도 응답은 202다', async () => {
    const onDeletionQueued = vi.fn().mockResolvedValue(undefined)
    const a = setup({ onDeletionQueued })
    const r = await a.handler(deleteAccount())
    expect(r.statusCode).toBe(202)
    expect(onDeletionQueued).toHaveBeenCalledTimes(1)
    expect(onDeletionQueued.mock.calls[0][0].id).toBe(json(r).job.id)

    const b = setup({ onDeletionQueued: () => Promise.reject(new Error('boom')) })
    expect((await b.handler(deleteAccount())).statusCode).toBe(202)
  })

  it('다른 사용자의 항목에 영향을 주지 않는다', async () => {
    const { table, handler } = setup()
    const other = '99999999-2222-3333-4444-555555555555'
    table.seed(buildMetaItem(other, NOW) as unknown as Item)
    await handler(deleteAccount())
    expect(table.dump().find((i) => i.pk === userPk(other) && i.sk === 'META')?.state).toBe('ACTIVE')
    expect(pending(table)).toHaveLength(1)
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
  return {
    client,
    sent,
    transactions: () => sent.filter((s) => s.name === 'TransactWriteCommand').map((s) => s.input.TransactItems as any[]),
    gets: () => sent.filter((s) => s.name === 'GetCommand').map((s) => s.input),
  }
}
const dynamo = (client: DocClientLike) => new DynamoRecordStore({ tableName: 'tbl', client })
const fail = { Code: 'ConditionalCheckFailed' }
const ok = { Code: 'None' }

describe('requestAccountDeletion (DynamoRecordStore 요청 모양)', () => {
  it('META Update(DELETE_BEGIN_GUARD, upsert), PENDING Put, TOMB ConditionCheck가 서로 다른 항목이다', async () => {
    const f = fakeClient({ transact: [{}] })
    const r = await dynamo(f.client).requestAccountDeletion(ctx, NOW)
    expect(r).toEqual({ ok: true, job: { id: JOB_ID, type: 'ACCOUNT_DELETE', status: 'QUEUED', requestedAt: NOW } })

    const [items] = f.transactions()
    expect(items).toHaveLength(3)
    const u = items?.[0].Update
    expect(u).toMatchObject({
      TableName: 'tbl',
      Key: { pk: PK, sk: 'META' },
      ConditionExpression: DELETE_BEGIN_GUARD.ConditionExpression,
      ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
    })
    expect(u.UpdateExpression).toContain('#state = :DELETING')
    expect(u.UpdateExpression).toContain('#deleteRequestedAt = if_not_exists(#deleteRequestedAt, :requestedAt)')
    expect(u.UpdateExpression).toContain('#deleteJobId = if_not_exists(#deleteJobId, :jobId)')
    expect(u.UpdateExpression).toContain('#rev = if_not_exists(#rev, :zero)')
    expect(u.ExpressionAttributeNames).toMatchObject(DELETE_BEGIN_GUARD.ExpressionAttributeNames)
    expect(u.ExpressionAttributeValues).toMatchObject({
      ...DELETE_BEGIN_GUARD.ExpressionAttributeValues,
      ':requestedAt': NOW,
      ':jobId': JOB_ID,
      ':zero': 0,
      ':noPurges': {},
      ':noConsent': { granted: false, textVersion: null, changedAt: null },
    })

    // 모든 이름과 값 자리 표시자가 식에서 쓰인다 (DynamoDB는 쓰이지 않는 자리 표시자를 거부한다)
    const expression = `${u.UpdateExpression} ${u.ConditionExpression}`
    for (const name of Object.keys(u.ExpressionAttributeNames)) expect(expression).toContain(name)
    for (const value of Object.keys(u.ExpressionAttributeValues)) expect(expression).toContain(value)

    expect(items?.[1].Put).toMatchObject({
      TableName: 'tbl',
      ConditionExpression: 'attribute_not_exists(sk)',
      Item: { pk: 'PENDING', sk: PENDING_SK, type: 'ACCOUNT_DELETE', status: 'QUEUED', jobId: JOB_ID, nextAttemptAt: T0 },
    })
    expect(Object.hasOwn(items?.[1].Put.Item, 'expiresAt')).toBe(false)
    expect(items?.[2].ConditionCheck).toMatchObject({
      TableName: 'tbl',
      Key: { pk: PK, sk: 'TOMB' },
      ConditionExpression: 'attribute_not_exists(sk)',
    })
    const keys = items?.map((i) => JSON.stringify(i.Update?.Key ?? i.Put?.Item?.sk ?? i.ConditionCheck?.Key))
    expect(new Set(keys).size).toBe(3)
  })

  it('PENDING이 이미 있으면 작업을 읽어 같은 id와 현재 상태를 돌려준다', async () => {
    const existing = {
      pk: 'PENDING',
      sk: PENDING_SK,
      type: 'ACCOUNT_DELETE',
      jobId: JOB_ID,
      status: 'NEEDS_ATTENTION',
      requestedAt: NOW,
    }
    const f = fakeClient({ get: [existing], transact: [new CancelError([ok, fail, ok])] })
    const r = await dynamo(f.client).requestAccountDeletion(ctx, LATER)
    expect(r).toEqual({ ok: true, job: { id: JOB_ID, type: 'ACCOUNT_DELETE', status: 'NEEDS_ATTENTION', requestedAt: NOW } })
    expect(f.transactions()).toHaveLength(1)
    expect(f.gets()).toEqual([{ TableName: 'tbl', Key: { pk: 'PENDING', sk: PENDING_SK }, ConsistentRead: true }])
  })

  it('TOMB 조건이 실패하면 UNAUTHORIZED다 (PENDING 실패와 함께여도 TOMB가 우선)', async () => {
    const f = fakeClient({ transact: [new CancelError([ok, fail, fail])] })
    expect(await dynamo(f.client).requestAccountDeletion(ctx, NOW)).toEqual({ ok: false, reason: 'UNAUTHORIZED' })
    expect(f.gets()).toHaveLength(0)
  })

  it('읽는 사이에 작업이 사라졌으면 다시 쓰고 TOMB로 판정한다', async () => {
    const f = fakeClient({
      get: [undefined],
      transact: [new CancelError([ok, fail, ok]), new CancelError([ok, ok, fail])],
    })
    expect(await dynamo(f.client).requestAccountDeletion(ctx, NOW)).toEqual({ ok: false, reason: 'UNAUTHORIZED' })
    expect(f.transactions()).toHaveLength(2)
  })

  it('META 조건 실패(알 수 없는 상태)는 CONFLICT다', async () => {
    const f = fakeClient({ transact: [new CancelError([fail, ok, ok])] })
    expect(await dynamo(f.client).requestAccountDeletion(ctx, NOW)).toEqual({ ok: false, reason: 'CONFLICT' })
  })

  it('트랜잭션 충돌은 다시 보내고, 계속되면 CONFLICT다', async () => {
    const conflict = () => new CancelError([{ Code: 'TransactionConflict' }, ok, ok])
    const a = fakeClient({ transact: [conflict(), {}] })
    expect(await dynamo(a.client).requestAccountDeletion(ctx, NOW)).toMatchObject({ ok: true })
    expect(a.transactions()).toHaveLength(2)
    const b = fakeClient({ transact: [conflict(), conflict(), conflict()] })
    expect(await dynamo(b.client).requestAccountDeletion(ctx, NOW)).toEqual({ ok: false, reason: 'CONFLICT' })
  })

  it('예상하지 못한 취소 사유는 던진다', async () => {
    const f = fakeClient({ transact: [new CancelError([{ Code: 'ValidationError' }, ok, ok])] })
    await expect(dynamo(f.client).requestAccountDeletion(ctx, NOW)).rejects.toThrow('TransactionCanceled:ValidationError,None,None')
  })
})
