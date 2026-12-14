import { describe, expect, it } from 'vitest'
import type { ConsentPolicy } from '../../shared/memberConsent'
import { createMeHandler } from '../../src/member/createMeHandler'
import type { MeEvent } from '../../src/member/createMeHandler'
import { DynamoRecordStore } from '../../src/member/dynamoRecordStore'
import { InMemoryRecordStore, InMemoryTable } from '../../src/member/inMemoryRecordStore'
import type { Item } from '../../src/member/inMemoryRecordStore'
import { buildDeletingMetaItem, buildMetaItem, buildTombItem } from '../../src/member/items'
import type { RetentionPolicy } from '../../src/member/retention'
import type { DocClientLike } from '../../src/member/transact'
import { createLogger } from '../../src/log/logger'

// Requirements 12.4, 12.5, 4.1 / design 3.7.4, 3.7.5, 4.4

const SUB = '11111111-2222-3333-4444-555555555555'
const OTHER = '99999999-2222-3333-4444-555555555555'
const PK = `U#${SUB}`
const ctx = { userId: SUB }
const T0 = Date.parse('2026-03-01T00:00:00.000Z')
const NOW = '2026-03-01T00:00:00.000Z'
const POLICY: ConsentPolicy = { minimumTextVersion: { storage: '2', analysis: '3' } }
const RETENTION: RetentionPolicy = {
  archetype: { months: 12 },
  mission: { months: 6 },
  goal: { months: null },
  fortune: { months: 3 },
}
const RAND = () => 'abcd1234'
const STORE_OPTIONS = { consentPolicy: POLICY, knownStorageVersions: ['1', '2', '3'], retention: RETENTION, rand8: RAND }
const ID = `${NOW}_abcd1234`
const ARCH_SK = `ARCH#${NOW}#abcd1234`

function setup() {
  const table = new InMemoryTable()
  const store = new InMemoryRecordStore(table, STORE_OPTIONS)
  const handler = createMeHandler({
    store,
    config: { tableName: 't' },
    logger: createLogger(() => {}, () => T0),
    now: () => T0,
    policy: POLICY,
  })
  return { table, store, handler }
}

function del(rawPath: string, sub = SUB): MeEvent {
  return {
    rawPath,
    requestContext: {
      requestId: 'req-1',
      http: { method: 'DELETE' },
      authorizer: { jwt: { claims: { sub, token_use: 'access' } } },
    },
  }
}

function seedMeta(table: InMemoryTable, storageGranted: boolean) {
  table.seed({
    ...buildMetaItem(SUB, NOW),
    storage: storageGranted
      ? { granted: true, textVersion: '2', changedAt: NOW }
      : { granted: false, textVersion: null, changedAt: null },
    rev: 1,
  } as unknown as Item)
}
const seedArchetype = (table: InMemoryTable, sub = SUB) =>
  table.seed({ pk: `U#${sub}`, sk: ARCH_SK, cardId: 3, achievedAt: NOW, createdAt: NOW } as unknown as Item)
const archetypes = (table: InMemoryTable) => table.dump().filter((i) => i.sk.startsWith('ARCH#'))

describe('DELETE /me/records/{kind}/{id} (InMemoryRecordStore)', () => {
  it('기록을 지우고 빈 본문의 204를 돌려준다', async () => {
    const { table, handler } = setup()
    seedMeta(table, true)
    seedArchetype(table)
    const r = await handler(del(`/me/records/archetype/${ID}`))
    expect(r.statusCode).toBe(204)
    expect(r.body).toBe('')
    expect(r.headers['Cache-Control']).toBe('no-store')
    expect(archetypes(table)).toHaveLength(0)
  })

  it('저장 동의를 철회한 계정도 보관된 기록을 지울 수 있다', async () => {
    const { table, handler } = setup()
    seedMeta(table, false)
    seedArchetype(table)
    expect((await handler(del(`/me/records/archetype/${ID}`))).statusCode).toBe(204)
    expect(archetypes(table)).toHaveLength(0)
  })

  it('두 번 지워도 같은 204다(멱등)', async () => {
    const { table, handler } = setup()
    seedMeta(table, true)
    seedArchetype(table)
    expect((await handler(del(`/me/records/archetype/${ID}`))).statusCode).toBe(204)
    expect((await handler(del(`/me/records/archetype/${ID}`))).statusCode).toBe(204)
  })

  it('없는 항목, 형식이 틀린 ID, META가 없는 계정도 204이고 아무것도 만들지 않는다', async () => {
    const { table, handler } = setup()
    expect((await handler(del(`/me/records/archetype/${ID}`))).statusCode).toBe(204)
    expect((await handler(del('/me/records/archetype/not-an-id'))).statusCode).toBe(204)
    expect(table.dump()).toHaveLength(0)
    seedMeta(table, true)
    expect((await handler(del(`/me/records/mission/${ID}`))).statusCode).toBe(204)
    expect(table.dump().map((i) => i.sk)).toEqual(['META'])
  })

  it('다른 사용자의 ID는 같은 204이고 그 사용자의 기록은 지워지지 않는다', async () => {
    const { table, handler } = setup()
    seedMeta(table, true)
    seedArchetype(table, OTHER)
    const r = await handler(del(`/me/records/archetype/${ID}`))
    expect(r.statusCode).toBe(204)
    expect(archetypes(table)).toHaveLength(1)
  })

  it('종류가 다르면 지우지 않는다', async () => {
    const { table, handler } = setup()
    seedMeta(table, true)
    seedArchetype(table)
    expect((await handler(del(`/me/records/fortune/${ID}`))).statusCode).toBe(204)
    expect(archetypes(table)).toHaveLength(1)
  })

  it('잘못된 {kind}는 400이다', async () => {
    const { handler } = setup()
    expect((await handler(del(`/me/records/bogus/${ID}`))).statusCode).toBe(400)
  })

  it('DELETING 계정은 409, TOMB는 401이며 기록이 남는다', async () => {
    const deleting = setup()
    deleting.table.seed({ ...buildDeletingMetaItem(SUB, NOW, 'job1') } as unknown as Item)
    seedArchetype(deleting.table)
    expect((await deleting.handler(del(`/me/records/archetype/${ID}`))).statusCode).toBe(409)
    expect(archetypes(deleting.table)).toHaveLength(1)

    const tomb = setup()
    tomb.table.seed({ ...buildTombItem(SUB, NOW, 9999999999) } as unknown as Item)
    expect((await tomb.handler(del(`/me/records/archetype/${ID}`))).statusCode).toBe(401)
  })

  it('저장소 수준에서도 META 상태가 지우기를 막는다', async () => {
    const a = setup()
    a.table.seed({ ...buildDeletingMetaItem(SUB, NOW, 'job1') } as unknown as Item)
    seedArchetype(a.table)
    expect(await a.store.deleteRecord(ctx, 'archetype', ID)).toEqual({ ok: false, reason: 'ACCOUNT_DELETING' })
    expect(archetypes(a.table)).toHaveLength(1)

    const b = setup()
    b.table.seed({ ...buildTombItem(SUB, NOW, 9999999999) } as unknown as Item)
    expect(await b.store.deleteRecord(ctx, 'archetype', ID)).toEqual({ ok: false, reason: 'UNAUTHORIZED' })

    const c = setup()
    expect(await c.store.deleteRecord(ctx, 'archetype', ID)).toEqual({ ok: true })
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
const dynamo = (client: DocClientLike) => new DynamoRecordStore({ tableName: 'tbl', client, ...STORE_OPTIONS })
const fail = (item?: unknown) => ({ Code: 'ConditionalCheckFailed', Item: item })
const ok = { Code: 'None' }
const metaRow = (state: string) => ({ pk: PK, sk: 'META', state, rev: 1 })

describe('deleteRecord (DynamoRecordStore 요청 모양)', () => {
  it('META ConditionCheck(ACTIVE_GUARD)와 기록 Delete를 한 트랜잭션으로 보내고 동의를 조건에 넣지 않는다', async () => {
    const f = fakeClient({ transact: [{}] })
    expect(await dynamo(f.client).deleteRecord(ctx, 'archetype', ID)).toEqual({ ok: true })
    const [items] = f.transactions()
    expect(items).toHaveLength(2)
    expect(items[0].ConditionCheck.Key).toEqual({ pk: PK, sk: 'META' })
    expect(items[0].ConditionCheck.ConditionExpression).toBe('attribute_exists(sk) AND #state = :ACTIVE')
    expect(JSON.stringify(items[0].ConditionCheck)).not.toContain('storage')
    expect(items[1].Delete.Key).toEqual({ pk: PK, sk: ARCH_SK })
    expect(items[1].Delete.ConditionExpression).toBeUndefined()
    expect(f.sent.filter((s) => s.name === 'GetCommand')).toHaveLength(0)
  })

  it('형식이 틀린 ID는 아무것도 보내지 않고 성공이다', async () => {
    const f = fakeClient({})
    expect(await dynamo(f.client).deleteRecord(ctx, 'archetype', 'bad id')).toEqual({ ok: true })
    expect(f.sent).toHaveLength(0)
  })

  it('META가 DELETING이면 ACCOUNT_DELETING이다', async () => {
    const f = fakeClient({ transact: [new CancelError([fail(metaRow('DELETING')), ok])] })
    expect(await dynamo(f.client).deleteRecord(ctx, 'archetype', ID)).toEqual({ ok: false, reason: 'ACCOUNT_DELETING' })
  })

  it('META도 TOMB도 없으면 204 대상이고, TOMB가 있으면 UNAUTHORIZED다', async () => {
    const none = fakeClient({ get: [undefined, undefined], transact: [new CancelError([fail(), ok])] })
    expect(await dynamo(none.client).deleteRecord(ctx, 'archetype', ID)).toEqual({ ok: true })

    const tomb = fakeClient({ get: [undefined, { pk: PK, sk: 'TOMB' }], transact: [new CancelError([fail(), ok])] })
    expect(await dynamo(tomb.client).deleteRecord(ctx, 'archetype', ID)).toEqual({ ok: false, reason: 'UNAUTHORIZED' })
  })

  it('TransactionConflict가 반복되면 CONFLICT다', async () => {
    const conflict = () => new CancelError([{ Code: 'TransactionConflict' }, ok])
    const f = fakeClient({ transact: [conflict(), conflict(), conflict()] })
    expect(await dynamo(f.client).deleteRecord(ctx, 'archetype', ID)).toEqual({ ok: false, reason: 'CONFLICT' })
    expect(f.transactions()).toHaveLength(3)
  })
})
