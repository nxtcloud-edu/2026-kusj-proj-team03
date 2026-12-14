import { describe, expect, it } from 'vitest'
import { isPurposeAllowed } from '../../shared/memberConsent'
import type { ConsentPolicy } from '../../shared/memberConsent'
import { DynamoRecordStore } from '../../src/member/dynamoRecordStore'
import { InMemoryRecordStore, InMemoryTable } from '../../src/member/inMemoryRecordStore'
import type { Item } from '../../src/member/inMemoryRecordStore'
import { PURGE_START_DELAY_MS } from '../../src/member/purgeBegin'
import type { ConsentChange } from '../../src/member/recordStore'
import type { DocClientLike } from '../../src/member/transact'

// Requirements 3.5, 3.6, 3.11, 13.1, 13.8 / design 3.4, 3.5, 3.7.4 / V-M13

const SUB = 'sub-1'
const PK = 'U#sub-1'
const ctx = { userId: SUB }
const T1 = '2026-03-01T00:00:00.000Z'
const T2 = '2026-03-02T00:00:00.000Z'
const T3 = '2026-03-03T00:00:00.000Z'
const POLICY: ConsentPolicy = { minimumTextVersion: { storage: '1', analysis: '1' } }

const grant = (kind: 'storage' | 'analysis', textVersion = '1'): ConsentChange => ({ kind, granted: true, textVersion })
const withdraw = (kind: 'storage' | 'analysis', existingRecords?: 'KEEP' | 'DELETE'): ConsentChange => ({
  kind,
  granted: false,
  textVersion: '1',
  existingRecords,
})

function memory() {
  const table = new InMemoryTable()
  return { table, store: new InMemoryRecordStore(table) }
}
const metaOf = (table: InMemoryTable) => table.dump().find((i) => i.sk === 'META')
const historyOf = (table: InMemoryTable) => table.dump().filter((i) => i.sk.startsWith('CONSENT#'))

describe('setConsent (InMemory)', () => {
  it('첫 동의는 META와 이력을 만들고 사용자 입력 내용은 남기지 않는다', async () => {
    const { table, store } = memory()
    const r = await store.setConsent(ctx, { ...grant('storage', '2'), note: '자유 입력' } as ConsentChange, T1)
    expect(r).toMatchObject({ ok: true, changed: true })
    expect(metaOf(table)).toMatchObject({
      pk: PK,
      state: 'ACTIVE',
      rev: 1,
      storage: { granted: true, textVersion: '2', changedAt: T1 },
      analysis: { granted: false, textVersion: null, changedAt: null },
      purges: {},
    })
    expect(Object.hasOwn(metaOf(table) as Item, 'expiresAt')).toBe(false)
    const [h] = historyOf(table)
    expect(Object.keys(h as Item).sort()).toEqual(
      ['changedAt', 'granted', 'kind', 'pk', 'schemaVersion', 'sk', 'source', 'textVersion'].sort(),
    )
    expect(h).toMatchObject({ kind: 'storage', granted: true, textVersion: '2', changedAt: T1, source: 'USER' })
    expect(Object.hasOwn(h as Item, 'expiresAt')).toBe(false)
  })

  it('저장 동의 없이 분석 동의만 기록해도 AI_ANALYSIS는 거짓이고 저장 동의는 바뀌지 않는다', async () => {
    const { table, store } = memory()
    const r = await store.setConsent(ctx, grant('analysis'), T1)
    expect(r.ok && r.state.analysis.granted).toBe(true)
    expect(r.ok && r.state.storage.granted).toBe(false)
    if (r.ok) {
      expect(isPurposeAllowed(r.state, 'AI_ANALYSIS', POLICY)).toBe(false)
      expect(isPurposeAllowed(r.state, 'STORE_RECORD', POLICY)).toBe(false)
    }
    expect(metaOf(table)?.storage).toMatchObject({ granted: false, changedAt: null })
  })

  it('같은 값과 문구 버전의 반복은 변경 없음이며 이력과 rev를 늘리지 않는다', async () => {
    const { table, store } = memory()
    await store.setConsent(ctx, grant('storage'), T1)
    const before = table.dump()
    const r = await store.setConsent(ctx, grant('storage'), T2)
    expect(r).toMatchObject({ ok: true, changed: false })
    expect(table.dump()).toEqual(before)
  })

  it('문구 버전이 다르면 변경으로 기록한다', async () => {
    const { table, store } = memory()
    await store.setConsent(ctx, grant('storage', '1'), T1)
    const r = await store.setConsent(ctx, grant('storage', '2'), T2)
    expect(r).toMatchObject({ ok: true, changed: true })
    expect(metaOf(table)).toMatchObject({ rev: 2, storage: { textVersion: '2', changedAt: T2 } })
    expect(historyOf(table)).toHaveLength(2)
  })

  it('META가 없을 때의 철회는 아무것도 쓰지 않는다', async () => {
    const { table, store } = memory()
    const r = await store.setConsent(ctx, withdraw('storage', 'KEEP'), T1)
    expect(r).toMatchObject({ ok: true, changed: false, state: { rev: 0 } })
    expect(table.dump()).toEqual([])
    expect(table.calls.transactWrite).toBe(0)
  })

  it('한 번도 동의하지 않은 항목의 철회는 변경 없음이다', async () => {
    const { table, store } = memory()
    await store.setConsent(ctx, grant('storage'), T1)
    const r = await store.setConsent(ctx, withdraw('analysis'), T2)
    expect(r).toMatchObject({ ok: true, changed: false })
    expect(historyOf(table)).toHaveLength(1)
  })

  it('TOMB가 있으면 META를 다시 만들 수 없다', async () => {
    const { table, store } = memory()
    table.seed({ pk: PK, sk: 'TOMB', deletedAt: T1, expiresAt: 1 })
    const r = await store.setConsent(ctx, grant('storage'), T2)
    expect(r).toEqual({ ok: false, reason: 'UNAUTHORIZED' })
    expect(table.dump().map((i) => i.sk)).toEqual(['TOMB'])
  })

  it('철회(KEEP) 후 재동의가 가능하고 이력이 순서대로 쌓인다', async () => {
    const { table, store } = memory()
    await store.setConsent(ctx, grant('storage'), T1)
    const w = await store.setConsent(ctx, withdraw('storage', 'KEEP'), T2)
    expect(w).toMatchObject({ ok: true, changed: true })
    expect(metaOf(table)).toMatchObject({ rev: 2, storage: { granted: false, changedAt: T2 }, purges: {} })
    const again = await store.setConsent(ctx, grant('storage'), T3)
    expect(again).toMatchObject({ ok: true, changed: true })
    expect(metaOf(table)).toMatchObject({ rev: 3, storage: { granted: true, changedAt: T3 } })
    expect(historyOf(table).map((h) => [h.granted, h.changedAt])).toEqual([
      [true, T1],
      [false, T2],
      [true, T3],
    ])
    expect(table.dump().some((i) => i.pk === 'PENDING')).toBe(false)
  })

  it('저장 동의 철회는 분석 동의를 바꾸지 않고, 분석 철회는 저장 동의를 바꾸지 않는다', async () => {
    const { table, store } = memory()
    await store.setConsent(ctx, grant('storage'), T1)
    await store.setConsent(ctx, grant('analysis'), T1)
    await store.setConsent(ctx, withdraw('storage', 'KEEP'), T2)
    expect(metaOf(table)).toMatchObject({ storage: { granted: false }, analysis: { granted: true } })
    await store.setConsent(ctx, grant('storage', '1'), T3)
    await store.setConsent(ctx, withdraw('analysis'), T3)
    expect(metaOf(table)).toMatchObject({ storage: { granted: true }, analysis: { granted: false } })
  })

  it('DELETING 계정은 변경할 수 없다', async () => {
    const { table, store } = memory()
    await store.setConsent(ctx, grant('storage'), T1)
    table.seed({ ...(metaOf(table) as Item), state: 'DELETING' })
    const before = table.dump()
    expect(await store.setConsent(ctx, grant('analysis'), T2)).toEqual({ ok: false, reason: 'ACCOUNT_DELETING' })
    expect(table.dump()).toEqual(before)
  })

  it('저장 철회와 삭제를 함께 고르면 purges와 PENDING 작업이 같은 트랜잭션에 들어간다', async () => {
    const { table, store } = memory()
    await store.setConsent(ctx, grant('storage'), T1)
    const r = await store.setConsent(ctx, withdraw('storage', 'DELETE'), T2)
    expect(r).toMatchObject({ ok: true, changed: true, purge: { type: 'PURGE', status: 'QUEUED', requestedAt: T2 } })
    const entry = (metaOf(table)?.purges as Record<string, Record<string, unknown>>)['all:*:*']
    expect(entry).toMatchObject({ kind: 'all', from: null, to: null, cutoff: T2, requestedAt: T2 })
    const job = table.dump().find((i) => i.pk === 'PENDING')
    expect(job).toMatchObject({ sk: `PURGE#${SUB}#all:*:*`, type: 'PURGE', jobId: entry?.jobId, cutoff: T2, userId: SUB })
    expect(Object.hasOwn(job as Item, 'expiresAt')).toBe(false)
    expect(r.ok && r.purge?.id).toBe(entry?.jobId)
  })

  it('같은 범위 purge가 이미 있으면 동의 변경만 적용하고 기존 작업을 반환한다', async () => {
    const { table, store } = memory()
    await store.setConsent(ctx, grant('storage'), T1)
    const first = await store.setConsent(ctx, withdraw('storage', 'DELETE'), T2)
    await store.setConsent(ctx, grant('storage', '2'), T3)
    const second = await store.setConsent(ctx, { ...withdraw('storage', 'DELETE'), textVersion: '2' }, '2026-03-04T00:00:00.000Z')
    expect(second).toMatchObject({ ok: true, changed: true })
    expect(second.ok && second.purge).toEqual(first.ok && first.purge)
    expect((metaOf(table)?.purges as Record<string, Record<string, unknown>>)['all:*:*']?.cutoff).toBe(T2)
    expect(table.dump().filter((i) => i.pk === 'PENDING')).toHaveLength(1)
    expect(metaOf(table)).toMatchObject({ storage: { granted: false } })
  })

  it('활성 purge가 상한이면 PURGE_LIMIT이고 아무것도 바꾸지 않는다', async () => {
    const table = new InMemoryTable()
    const store = new InMemoryRecordStore(table, { maxActivePurges: 1 })
    await store.setConsent(ctx, grant('storage'), T1)
    table.seed({ ...(metaOf(table) as Item), purges: { 'mission:*:*': { jobId: 'x', kind: 'mission', from: null, to: null, cutoff: T1, requestedAt: T1 } } })
    const before = table.dump()
    expect(await store.setConsent(ctx, withdraw('storage', 'DELETE'), T2)).toEqual({ ok: false, reason: 'PURGE_LIMIT' })
    expect(table.dump()).toEqual(before)
  })

  it('동시에 두 항목을 처음 동의해도 둘 다 반영된다 (rev 경쟁)', async () => {
    const { table, store } = memory()
    const [a, b] = await Promise.all([store.setConsent(ctx, grant('storage'), T1), store.setConsent(ctx, grant('analysis'), T1)])
    expect(a.ok && b.ok).toBe(true)
    expect(metaOf(table)).toMatchObject({ rev: 2, storage: { granted: true }, analysis: { granted: true } })
    expect(historyOf(table)).toHaveLength(2)
  })
})

// ---- DynamoDB 요청 모양 (가짜 클라이언트, AWS 호출 없음) ----

type Sent = { name: string; input: any }
class CancelError extends Error {
  CancellationReasons: unknown[]
  constructor(reasons: unknown[]) {
    super('canceled')
    this.name = 'TransactionCanceledException'
    this.CancellationReasons = reasons
  }
}

/** `get`은 GetCommand 응답, `transact`는 TransactWriteCommand 응답(Error면 던진다)을 차례로 돌려준다. */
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
  storage: { granted: true, textVersion: '1', changedAt: T1 },
  analysis: { granted: false, textVersion: null, changedAt: null },
  purges: {},
  ...extra,
})
const fail = (item?: unknown) => ({ Code: 'ConditionalCheckFailed', Item: item })
const ok = { Code: 'None' }

describe('setConsent (DynamoRecordStore 요청 모양)', () => {
  it('첫 동의: META Put + 이력 Put + TOMB ConditionCheck, 같은 항목에 작업이 둘 이상 없다', async () => {
    const f = fakeClient({ get: [undefined], transact: [{}] })
    const r = await dynamo(f.client).setConsent(ctx, grant('storage'), T1)
    expect(r).toMatchObject({ ok: true, changed: true, state: { rev: 1 } })
    expect(f.sent[0]?.input).toMatchObject({ TableName: 'tbl', Key: { pk: PK, sk: 'META' }, ConsistentRead: true })
    const [items] = f.transactions()
    expect(items).toHaveLength(3)
    expect(items?.[0].Put).toMatchObject({
      TableName: 'tbl',
      ConditionExpression: 'attribute_not_exists(sk)',
      ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
      Item: { pk: PK, sk: 'META', state: 'ACTIVE', rev: 1, storage: { granted: true, textVersion: '1', changedAt: T1 } },
    })
    expect(items?.[1].Put).toMatchObject({ Item: { sk: `CONSENT#${T1}#storage`, source: 'USER' }, ConditionExpression: 'attribute_not_exists(sk)' })
    expect(items?.[2].ConditionCheck).toMatchObject({ Key: { pk: PK, sk: 'TOMB' }, ConditionExpression: 'attribute_not_exists(sk)' })
    const keys = (items ?? []).map((i) => {
      const b = i.Put ?? i.ConditionCheck ?? i.Update
      const k = b.Key ?? { pk: b.Item.pk, sk: b.Item.sk }
      return `${k.pk}|${k.sk}`
    })
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('첫 동의가 TOMB 때문에 취소되면 UNAUTHORIZED이고 다시 보내지 않는다', async () => {
    const f = fakeClient({ get: [undefined], transact: [new CancelError([ok, ok, fail({ pk: PK, sk: 'TOMB' })])] })
    expect(await dynamo(f.client).setConsent(ctx, grant('storage'), T1)).toEqual({ ok: false, reason: 'UNAUTHORIZED' })
    expect(f.transactions()).toHaveLength(1)
  })

  it('META가 먼저 생겼다면 다시 읽고 Update 경로로 처리한다', async () => {
    const f = fakeClient({
      get: [undefined, activeMeta({ rev: 1, storage: { granted: true, textVersion: '1', changedAt: T1 } })],
      transact: [new CancelError([fail(activeMeta()), ok, ok]), {}],
    })
    const r = await dynamo(f.client).setConsent(ctx, grant('analysis'), T2)
    expect(r).toMatchObject({ ok: true, changed: true, state: { rev: 2 } })
    const [, second] = f.transactions()
    expect(second?.[0].Update).toBeDefined()
  })

  it('이후 변경: META Update는 자기 ConditionExpression에 상태와 rev를 걸고, 같은 항목의 ConditionCheck는 없다', async () => {
    const f = fakeClient({ get: [activeMeta()], transact: [{}] })
    const r = await dynamo(f.client).setConsent(ctx, grant('analysis', '3'), T2)
    expect(r).toMatchObject({ ok: true, changed: true, state: { rev: 2 } })
    const [items] = f.transactions()
    expect(items).toHaveLength(2)
    const u = items?.[0].Update
    expect(u).toMatchObject({
      TableName: 'tbl',
      Key: { pk: PK, sk: 'META' },
      UpdateExpression: 'SET #kind = :slot, #rev = :newRev',
      ConditionExpression: '#state = :ACTIVE AND #rev = :rev',
      ExpressionAttributeNames: { '#state': 'state', '#rev': 'rev', '#kind': 'analysis' },
      ExpressionAttributeValues: { ':ACTIVE': 'ACTIVE', ':rev': 1, ':newRev': 2, ':slot': { granted: true, textVersion: '3', changedAt: T2 } },
      ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
    })
    expect(items?.[1].Put.Item).toMatchObject({ sk: `CONSENT#${T2}#analysis`, kind: 'analysis', textVersion: '3' })
    expect(items?.some((i) => i.ConditionCheck)).toBe(false)
  })

  it('저장 철회와 삭제: 같은 Update에서 rev와 purges를 바꾸고 PENDING Put을 더한다 (부모 맵은 항상 존재)', async () => {
    const f = fakeClient({ get: [activeMeta()], transact: [{}] })
    const r = await dynamo(f.client).setConsent(ctx, withdraw('storage', 'DELETE'), T2)
    expect(r).toMatchObject({ ok: true, changed: true, purge: { type: 'PURGE', requestedAt: T2 } })
    const [items] = f.transactions()
    expect(items).toHaveLength(3)
    const u = items?.[0].Update
    expect(u.UpdateExpression).toBe('SET #kind = :slot, #rev = :newRev, #purges.#scopeKey = :purge')
    expect(u.ConditionExpression).toBe(
      '#state = :ACTIVE AND #rev = :rev AND #state = :ACTIVE AND size(#purges) < :max AND attribute_not_exists(#purges.#scopeKey)',
    )
    expect(u.ExpressionAttributeNames).toMatchObject({ '#kind': 'storage', '#purges': 'purges', '#scopeKey': 'all:*:*' })
    expect(u.ExpressionAttributeValues).toMatchObject({ ':max': 5, ':purge': { kind: 'all', from: null, to: null, cutoff: T2, requestedAt: T2 } })
    expect(items?.[2].Put).toMatchObject({
      ConditionExpression: 'attribute_not_exists(sk)',
      Item: { pk: 'PENDING', sk: `PURGE#${SUB}#all:*:*`, type: 'PURGE', status: 'QUEUED', cutoff: T2, nextAttemptAt: Date.parse(T2) + PURGE_START_DELAY_MS },
    })
    expect(Object.hasOwn(items?.[2].Put.Item, 'expiresAt')).toBe(false)
  })

  it('같은 값의 반복은 트랜잭션을 보내지 않는다', async () => {
    const f = fakeClient({ get: [activeMeta()] })
    expect(await dynamo(f.client).setConsent(ctx, grant('storage'), T2)).toMatchObject({ ok: true, changed: false })
    expect(f.transactions()).toHaveLength(0)
  })

  it('철회 요청인데 META가 없으면 트랜잭션을 보내지 않는다', async () => {
    const f = fakeClient({ get: [undefined] })
    expect(await dynamo(f.client).setConsent(ctx, withdraw('storage', 'KEEP'), T1)).toMatchObject({ ok: true, changed: false })
    expect(f.transactions()).toHaveLength(0)
  })

  it('취소 사유의 META가 DELETING이면 ACCOUNT_DELETING이다', async () => {
    const f = fakeClient({ get: [activeMeta()], transact: [new CancelError([fail(activeMeta({ state: 'DELETING' })), ok])] })
    expect(await dynamo(f.client).setConsent(ctx, grant('analysis'), T2)).toEqual({ ok: false, reason: 'ACCOUNT_DELETING' })
  })

  it('rev가 바뀌어 취소되면 다시 읽고 새 rev로 다시 보낸다', async () => {
    const f = fakeClient({
      get: [activeMeta({ rev: 1 }), activeMeta({ rev: 2 })],
      transact: [new CancelError([fail(activeMeta({ rev: 2 })), ok]), {}],
    })
    const r = await dynamo(f.client).setConsent(ctx, grant('analysis'), T2)
    expect(r).toMatchObject({ ok: true, state: { rev: 3 } })
    const tx = f.transactions()
    expect(tx[0]?.[0].Update.ExpressionAttributeValues[':rev']).toBe(1)
    expect(tx[1]?.[0].Update.ExpressionAttributeValues[':rev']).toBe(2)
  })

  it('취소 사유에 현재 값이 없으면 META를 다시 읽어 응답을 고른다', async () => {
    const f = fakeClient({
      get: [activeMeta(), activeMeta({ state: 'DELETING' })],
      transact: [new CancelError([fail(undefined), ok])],
    })
    expect(await dynamo(f.client).setConsent(ctx, grant('analysis'), T2)).toEqual({ ok: false, reason: 'ACCOUNT_DELETING' })
    expect(f.sent.filter((s) => s.name === 'GetCommand')).toHaveLength(2)
  })

  it('같은 범위 purge가 이미 있으면 purge를 뺀 트랜잭션으로 다시 보내고 기존 작업을 반환한다', async () => {
    const existing = { jobId: 'abc', kind: 'all', from: null, to: null, cutoff: T1, requestedAt: T1 }
    const withPurge = activeMeta({ purges: { 'all:*:*': existing } })
    const f = fakeClient({ get: [activeMeta(), withPurge], transact: [new CancelError([fail(withPurge), ok, ok]), {}] })
    const r = await dynamo(f.client).setConsent(ctx, withdraw('storage', 'DELETE'), T2)
    expect(r).toMatchObject({ ok: true, changed: true, purge: { id: 'abc', requestedAt: T1 } })
    const [, second] = f.transactions()
    expect(second).toHaveLength(2)
    expect(second?.[0].Update.UpdateExpression).toBe('SET #kind = :slot, #rev = :newRev')
  })

  it('활성 purge가 상한이면 PURGE_LIMIT이다', async () => {
    const purges = Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`mission:${n}:*`, { jobId: `j${n}` }]))
    const full = activeMeta({ purges })
    const f = fakeClient({ get: [activeMeta()], transact: [new CancelError([fail(full), ok, ok])] })
    expect(await dynamo(f.client).setConsent(ctx, withdraw('storage', 'DELETE'), T2)).toEqual({ ok: false, reason: 'PURGE_LIMIT' })
  })

  it('TransactionConflict가 계속되면 CONFLICT이고, 알 수 없는 취소는 오류로 던진다', async () => {
    const conflict = () => new CancelError([{ Code: 'TransactionConflict' }, ok])
    const f = fakeClient({ get: [activeMeta(), activeMeta(), activeMeta()], transact: [conflict(), conflict(), conflict(), conflict(), conflict(), conflict(), conflict(), conflict(), conflict()] })
    const store = new DynamoRecordStore({ tableName: 'tbl', client: f.client })
    expect(await store.setConsent(ctx, grant('analysis'), T2)).toEqual({ ok: false, reason: 'CONFLICT' })

    const g = fakeClient({ get: [activeMeta()], transact: [new CancelError([{ Code: 'ValidationError' }, ok])] })
    await expect(dynamo(g.client).setConsent(ctx, grant('analysis'), T2)).rejects.toThrow(/TransactionCanceled/)
  })
})
