import { describe, expect, it } from 'vitest'
import type { ConsentPolicy } from '../../shared/memberConsent'
import { createMeFunctionHandler } from '../../src/handlers/me'
import { createMeHandler } from '../../src/member/createMeHandler'
import type { MeEvent } from '../../src/member/createMeHandler'
import { DynamoRecordStore } from '../../src/member/dynamoRecordStore'
import { InMemoryRecordStore, InMemoryTable } from '../../src/member/inMemoryRecordStore'
import type { Item } from '../../src/member/inMemoryRecordStore'
import { buildDeletingMetaItem, buildMetaItem, buildTombItem } from '../../src/member/items'
import { skToId } from '../../src/member/keys'
import type { RetentionPolicy } from '../../src/member/retention'
import type { DocClientLike } from '../../src/member/transact'
import { createLogger } from '../../src/log/logger'

// Requirements 5, 3.7, 14.11 / design 3.7.4, 3.7.5, 4.3.3, 6.2.1

const SUB = '11111111-2222-3333-4444-555555555555'
const PK = `U#${SUB}`
const ctx = { userId: SUB }
const T0 = Date.parse('2026-03-01T00:00:00.000Z')
const NOW = '2026-03-01T00:00:00.000Z'
const POLICY: ConsentPolicy = { minimumTextVersion: { storage: '2', analysis: '3' } }
const KNOWN = ['1', '2', '3']
// 테스트용 임의 값이다. 운영 보존 기간은 D-04 확정 뒤 주입한다.
const RETENTION: RetentionPolicy = {
  archetype: { months: 12 },
  mission: { months: 6 },
  goal: { months: null },
  fortune: { months: 3 },
}
const RAND = () => 'abcd1234'
const STORE_OPTIONS = { consentPolicy: POLICY, knownStorageVersions: KNOWN, retention: RETENTION, rand8: RAND }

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

function event(method: string, rawPath: string, extra: Partial<MeEvent> = {}): MeEvent {
  return {
    rawPath,
    requestContext: {
      requestId: 'req-1',
      http: { method },
      authorizer: { jwt: { claims: { sub: SUB, token_use: 'access' } } },
    },
    ...extra,
  }
}
const JSON_HEADERS = { 'content-type': 'application/json' }
const post = (kind: string, body: unknown, headers: Record<string, string> = JSON_HEADERS) =>
  event('POST', `/me/records/${kind}`, { headers, body: typeof body === 'string' ? body : JSON.stringify(body) })
const json = (r: { body: string }) => JSON.parse(r.body)
const recordsOf = (table: InMemoryTable) => table.dump().filter((i) => i.sk.startsWith('ARCH#'))

function seedMeta(table: InMemoryTable, extra: Record<string, unknown> = {}) {
  const meta = buildMetaItem(SUB, NOW)
  table.seed({
    ...meta,
    storage: { granted: true, textVersion: '2', changedAt: NOW },
    rev: 1,
    ...extra,
  } as unknown as Item)
}

describe('POST /me/records/archetype', () => {
  it('저장 동의가 있으면 201과 { id, cardId, achievedAt }을 돌려주고 기록을 만든다', async () => {
    const { table, handler } = setup()
    seedMeta(table)
    const r = await handler(post('archetype', { cardId: 17 }))
    expect(r.statusCode).toBe(201)
    expect(r.headers['Cache-Control']).toBe('no-store')

    const [item] = recordsOf(table)
    expect(item).toBeDefined()
    expect(json(r)).toEqual({ id: skToId('archetype', (item as Item).sk), cardId: 17, achievedAt: NOW })
    expect(item).toMatchObject({
      pk: PK,
      sk: `ARCH#${NOW}#abcd1234`,
      schemaVersion: 1,
      createdAt: NOW,
      cardId: 17,
      achievedAt: NOW,
      // 2026-03-01 + 12개월 = 2027-03-01T00:00:00Z
      expiresAt: Date.parse('2027-03-01T00:00:00.000Z') / 1000,
    })
    expect(Object.keys(item as Item).sort()).toEqual(
      ['achievedAt', 'cardId', 'createdAt', 'expiresAt', 'pk', 'schemaVersion', 'sk'].sort(),
    )
  })

  it('카드 0과 21을 받고 같은 카드를 다시 보내면 별도 기록이 생긴다', async () => {
    const { table } = setup()
    seedMeta(table)
    let n = 0
    const store = new InMemoryRecordStore(table, { ...STORE_OPTIONS, rand8: () => `0000000${n++}` })
    const h = createMeHandler({ store, config: { tableName: 't' }, logger: createLogger(() => {}), now: () => T0, policy: POLICY })
    expect((await h(post('archetype', { cardId: 0 }))).statusCode).toBe(201)
    expect((await h(post('archetype', { cardId: 21 }))).statusCode).toBe(201)
    expect((await h(post('archetype', { cardId: 21 }))).statusCode).toBe(201)
    expect(recordsOf(table)).toHaveLength(3)
  })

  it('시각은 서버가 정한다. 클라이언트가 보낸 시각 필드는 거부한다', async () => {
    const { table, handler } = setup()
    seedMeta(table)
    const r = await handler(post('archetype', { cardId: 3, achievedAt: '2000-01-01T00:00:00.000Z' }))
    expect(r.statusCode).toBe(400)
    expect(json(r).error).toEqual({ code: 'VALIDATION_FAILED', violations: [{ field: '_body', rule: 'unknown_field' }] })
    expect(recordsOf(table)).toEqual([])
  })

  it('본문이 올바르지 않으면 400이고 아무것도 쓰지 않는다', async () => {
    const { table, handler } = setup()
    seedMeta(table)
    const rules = async (body: unknown) =>
      json(await handler(post('archetype', body))).error.violations.map((v: { field: string; rule: string }) => `${v.field}:${v.rule}`)
    expect(await rules([])).toEqual(['_body:type'])
    expect(await rules({})).toEqual(['cardId:required'])
    expect(await rules({ cardId: '3' })).toEqual(['cardId:type'])
    expect(await rules({ cardId: 22 })).toEqual(['cardId:out_of_range'])
    expect(await rules({ cardId: -1 })).toEqual(['cardId:out_of_range'])
    expect(await rules({ cardId: 1.5 })).toEqual(['cardId:out_of_range'])
    expect(await rules({ cardId: 1, userId: 'other' })).toEqual(['_body:unknown_field'])
    expect(recordsOf(table)).toEqual([])
  })

  it('Content-Type과 JSON 형식을 검사한다', async () => {
    const { handler } = setup()
    expect((await handler(post('archetype', { cardId: 1 }, {}))).statusCode).toBe(415)
    expect(json(await handler(post('archetype', '{bad'))).error.code).toBe('INVALID_JSON')
  })

  it('비활성 kind(goal)는 400이다', async () => {
    const { table, handler } = setup()
    seedMeta(table)
    const goal = await handler(post('goal', { title: 't', source: 'MANUAL' }))
    expect(goal.statusCode).toBe(400)
    expect(json(goal).error.violations).toEqual([{ field: 'kind', rule: 'not_active' }])
    expect(table.dump().filter((i) => i.sk !== 'META')).toEqual([])
  })
})

describe('동의와 계정 상태', () => {
  it('META가 없으면 403 CONSENT_REQUIRED이고 META도 기록도 만들지 않는다', async () => {
    const { table, handler } = setup()
    const r = await handler(post('archetype', { cardId: 1 }))
    expect(r.statusCode).toBe(403)
    expect(json(r).error).toEqual({ code: 'CONSENT_REQUIRED', missing: ['storage'] })
    expect(table.dump()).toEqual([])
  })

  it('저장 동의가 없거나 철회했거나 분석 동의만 있으면 403이다', async () => {
    const cases: Array<Record<string, unknown>> = [
      { storage: { granted: false, textVersion: null, changedAt: null } },
      { storage: { granted: false, textVersion: '2', changedAt: NOW } },
      {
        storage: { granted: false, textVersion: null, changedAt: null },
        analysis: { granted: true, textVersion: '3', changedAt: NOW },
      },
    ]
    for (const extra of cases) {
      const { table, handler } = setup()
      seedMeta(table, extra)
      const r = await handler(post('archetype', { cardId: 1 }))
      expect(r.statusCode).toBe(403)
      expect(json(r).error.code).toBe('CONSENT_REQUIRED')
      expect(recordsOf(table)).toEqual([])
    }
  })

  it('요구 버전보다 낮은 문구에 대한 저장 동의는 새 기록에 쓸 수 없다', async () => {
    const { table, handler } = setup()
    seedMeta(table, { storage: { granted: true, textVersion: '1', changedAt: NOW } })
    const r = await handler(post('archetype', { cardId: 1 }))
    expect(r.statusCode).toBe(403)
    expect(recordsOf(table)).toEqual([])
  })

  it('DELETING은 409 ACCOUNT_DELETING, TOMB는 401이다 (경로 게이트와 저장소 모두)', async () => {
    const deleting = setup()
    deleting.table.seed(buildDeletingMetaItem(SUB, NOW, 'job-1') as unknown as Item)
    expect((await deleting.handler(post('archetype', { cardId: 1 }))).statusCode).toBe(409)
    // 경로 게이트를 거치지 않고 저장소에 직접 보내도 META 조건이 막는다
    expect(await deleting.store.putRecord(ctx, { kind: 'archetype', body: { cardId: 1 } }, NOW)).toEqual({
      ok: false,
      reason: 'ACCOUNT_DELETING',
    })
    expect(recordsOf(deleting.table)).toEqual([])

    const tomb = setup()
    tomb.table.seed(buildTombItem(SUB, NOW, 1_900_000_000) as unknown as Item)
    const r = await tomb.handler(post('archetype', { cardId: 1 }))
    expect(r.statusCode).toBe(401)
    expect(await tomb.store.putRecord(ctx, { kind: 'archetype', body: { cardId: 1 } }, NOW)).toEqual({ ok: false, reason: 'UNAUTHORIZED' })
    expect(recordsOf(tomb.table)).toEqual([])
  })

  it('저장소는 설정(보존 기간, 문구 버전)이 없으면 쓰지 않고 던진다', async () => {
    const table = new InMemoryTable()
    seedMeta(table)
    const store = new InMemoryRecordStore(table)
    await expect(store.putRecord(ctx, { kind: 'archetype', body: { cardId: 1 } }, NOW)).rejects.toThrow('InvalidMemberConfig')
    expect(recordsOf(table)).toEqual([])
  })

  it('다른 사용자의 파티션에는 쓰지 않는다', async () => {
    const { table, handler } = setup()
    seedMeta(table)
    await handler(post('archetype', { cardId: 5 }))
    expect(recordsOf(table).every((i) => i.pk === PK)).toBe(true)
  })

  it('설정이 없는 Lambda 환경에서는 500 INTERNAL이다', async () => {
    const h = createMeFunctionHandler({}, { logger: createLogger(() => {}) })
    expect((await h(post('archetype', { cardId: 1 }))).statusCode).toBe(500)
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
const put = (store: DynamoRecordStore) => store.putRecord(ctx, { kind: 'archetype', body: { cardId: 9 } }, NOW)
const fail = (item?: unknown) => ({ Code: 'ConditionalCheckFailed', Item: item })
const ok = { Code: 'None' }
const metaRow = (extra: Record<string, unknown>) => ({ pk: PK, sk: 'META', state: 'ACTIVE', rev: 1, ...extra })

describe('putRecord (DynamoRecordStore 요청 모양)', () => {
  it('META ConditionCheck(WRITE_GUARD)와 기록 Put을 한 트랜잭션으로 보낸다', async () => {
    const f = fakeClient({ transact: [{}] })
    expect(await put(dynamo(f.client))).toEqual({ ok: true, id: `${NOW}_abcd1234`, created: true })
    const [items] = f.transactions()
    expect(items).toHaveLength(2)
    const check = items?.[0].ConditionCheck
    expect(check).toMatchObject({
      TableName: 'tbl',
      Key: { pk: PK, sk: 'META' },
      ReturnValuesOnConditionCheckFailure: 'ALL_OLD',
    })
    expect(check.ConditionExpression).toContain('attribute_exists(sk)')
    expect(check.ConditionExpression).toContain('#state = :ACTIVE')
    expect(check.ConditionExpression).toContain('IN (:v0, :v1)')
    // 최소 버전 2 이상인 알려진 버전만 펼친다
    expect(check.ExpressionAttributeValues).toMatchObject({ ':v0': '2', ':v1': '3' })
    expect(check.ExpressionAttributeValues).not.toHaveProperty(':v2')
    expect(items?.[1].Put).toMatchObject({
      TableName: 'tbl',
      ConditionExpression: 'attribute_not_exists(sk)',
      Item: { pk: PK, sk: `ARCH#${NOW}#abcd1234`, cardId: 9, achievedAt: NOW, createdAt: NOW },
    })
    // 상태를 별도 읽기로 판정하지 않는다
    expect(f.sent.filter((s) => s.name === 'GetCommand')).toHaveLength(0)
  })

  it('META 실패의 응답은 취소 사유의 현재 값으로 고른다', async () => {
    const consentMissing = metaRow({ storage: { granted: false, textVersion: null, changedAt: null } })
    const cases: Array<[unknown, unknown]> = [
      [metaRow({ state: 'DELETING' }), { ok: false, reason: 'ACCOUNT_DELETING' }],
      [consentMissing, { ok: false, reason: 'CONSENT_REQUIRED' }],
    ]
    for (const [item, expected] of cases) {
      const f = fakeClient({ transact: [new CancelError([fail(item), ok])] })
      expect(await put(dynamo(f.client))).toEqual(expected)
      expect(f.sent.filter((s) => s.name === 'GetCommand')).toHaveLength(0)
    }
  })

  it('사유에 현재 값이 없으면 META를, 그래도 없으면 TOMB를 다시 읽어 응답만 고른다', async () => {
    const tombed = fakeClient({ get: [undefined, { pk: PK, sk: 'TOMB' }], transact: [new CancelError([fail(), ok])] })
    expect(await put(dynamo(tombed.client))).toEqual({ ok: false, reason: 'UNAUTHORIZED' })
    expect(tombed.sent.filter((s) => s.name === 'TransactWriteCommand')).toHaveLength(1)

    const none = fakeClient({ get: [undefined, undefined], transact: [new CancelError([fail(), ok])] })
    expect(await put(dynamo(none.client))).toEqual({ ok: false, reason: 'CONSENT_REQUIRED' })

    const deleting = fakeClient({ get: [metaRow({ state: 'DELETING' })], transact: [new CancelError([fail(), ok])] })
    expect(await put(dynamo(deleting.client))).toEqual({ ok: false, reason: 'ACCOUNT_DELETING' })
  })

  it('트랜잭션 충돌이 계속되면 CONFLICT이고, 예상 밖의 취소는 던진다', async () => {
    const conflict = () => new CancelError([{ Code: 'TransactionConflict' }, ok])
    const f = fakeClient({ transact: [conflict(), conflict(), conflict()] })
    expect(await put(new DynamoRecordStore({ tableName: 'tbl', client: f.client, ...STORE_OPTIONS }))).toEqual({
      ok: false,
      reason: 'CONFLICT',
    })

    const odd = fakeClient({ transact: [new CancelError([ok, { Code: 'ValidationError' }])] })
    await expect(put(dynamo(odd.client))).rejects.toThrow('TransactionCanceled')
  })

  it('설정이 없으면 AWS를 호출하기 전에 던진다', async () => {
    const f = fakeClient({ transact: [{}] })
    await expect(
      new DynamoRecordStore({ tableName: 'tbl', client: f.client }).putRecord(ctx, { kind: 'archetype', body: { cardId: 1 } }, NOW),
    ).rejects.toThrow('InvalidMemberConfig')
    expect(f.sent).toHaveLength(0)
  })
})
