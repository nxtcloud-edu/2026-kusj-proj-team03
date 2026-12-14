import { describe, expect, it } from 'vitest'
import { ACTIVE_RECORD_KINDS } from '../../shared/memberContract'
import type { RecordKind } from '../../shared/memberContract'
import type { ConsentPolicy } from '../../shared/memberConsent'
import { createMeHandler } from '../../src/member/createMeHandler'
import type { MeEvent } from '../../src/member/createMeHandler'
import { InMemoryRecordStore, InMemoryTable } from '../../src/member/inMemoryRecordStore'
import type { Item } from '../../src/member/inMemoryRecordStore'
import { encodeCursor, skToId, userPk } from '../../src/member/keys'
import type { RetentionPolicy } from '../../src/member/retention'
import { createLogger } from '../../src/log/logger'

// Requirements 4.1~4.4, 4.12 / design 2.5, 6.2
// 계정 A가 B의 ID, 커서, 사용자 식별자를 어떤 경로로 넣어도 B의 데이터가 보이지 않고 바뀌지 않음을 모든 활성 종류와 메서드로 확인한다.
// 한계: InMemory 저장소는 DynamoDB의 파티션 격리를 모사한 것이므로, 실제 테이블에서의 격리는 키 구성(`userPk`)이 한 곳에서만 만들어진다는 정적 검사와 통합 검증(V-M12)이 맡는다.
// PATCH는 1.13(D-08 HOLD)이 끝나면 같은 순회에 추가한다.

const A = '11111111-2222-3333-4444-555555555555'
const B = '99999999-2222-3333-4444-555555555555'
const T0 = Date.parse('2026-03-01T00:00:00.000Z')
const POLICY: ConsentPolicy = { minimumTextVersion: { storage: '2', analysis: '3' } }
const RETENTION: RetentionPolicy = {
  archetype: { months: 12 },
  mission: { months: 6 },
  goal: { months: null },
  fortune: { months: 3 },
}
const JSON_HEADERS = { 'content-type': 'application/json' }

type Fixture = { skOf: (who: 'A' | 'B') => string; item: (sk: string) => Record<string, unknown>; postBody: Record<string, unknown> }

const FIXTURES: Partial<Record<RecordKind, Fixture>> = {
  archetype: {
    skOf: (w) => (w === 'A' ? 'ARCH#2026-01-05T00:00:00.000Z#aabbccdd' : 'ARCH#2026-02-07T00:00:00.000Z#11223344'),
    item: (sk) => ({ schemaVersion: 1, createdAt: sk.slice(5, 29), cardId: 5, achievedAt: sk.slice(5, 29) }),
    postBody: { cardId: 7 },
  },
  fortune: {
    skOf: (w) => (w === 'A' ? 'FORT#2026-01-05T02:00:00.000Z#aabbccdd' : 'FORT#2026-02-07T02:00:00.000Z#11223344'),
    item: (sk) => ({ schemaVersion: 1, createdAt: sk.slice(5, 29), category: 'love', cardId: 6, viewedAt: sk.slice(5, 29) }),
    postBody: { category: '학업운', cardId: 9 },
  },
  mission: {
    skOf: (w) => (w === 'A' ? 'MSN#2026-01-05#3#study#easy' : 'MSN#2026-02-07#3#study#easy'),
    item: (sk) => {
      const date = sk.slice(4, 14)
      return {
        schemaVersion: 1,
        createdAt: `${date}T01:00:00.000Z`,
        date,
        cardId: 3,
        category: 'study',
        difficulty: 'easy',
        origin: 'RULE',
        status: 'PROPOSED',
        statusChangedAt: `${date}T01:00:00.000Z`,
        version: 1,
      }
    },
    postBody: { date: '2026-03-01', cardId: 4, category: 'study', difficulty: 'easy', origin: 'RULE' },
  },
}

function fixtureOf(kind: RecordKind): Fixture {
  const f = FIXTURES[kind]
  if (!f) throw new Error(`활성 종류 ${kind}의 격리 시나리오가 없다`)
  return f
}

/** 같은 시각의 동의 이력 키가 겹치지 않도록 준비 단계 뒤에 시계를 1분 옮긴다 */
const clock = { now: T0 }

function setup() {
  clock.now = T0
  const table = new InMemoryTable()
  const store = new InMemoryRecordStore(table, { consentPolicy: POLICY, knownStorageVersions: ['1', '2', '3'], retention: RETENTION })
  const handler = createMeHandler({
    store,
    config: { tableName: 't' },
    logger: createLogger(() => {}, () => clock.now),
    now: () => clock.now,
    policy: POLICY,
  })
  for (const sub of [A, B]) {
    for (const kind of ACTIVE_RECORD_KINDS) {
      const f = fixtureOf(kind)
      const sk = f.skOf(sub === A ? 'A' : 'B')
      table.seed({ pk: userPk(sub), sk, ...f.item(sk) } as unknown as Item)
    }
  }
  return { table, handler }
}

/** 두 계정 모두 실제 동의 경로로 저장 동의를 만든다(META와 이력을 손으로 시딩하지 않는다) */
async function setupConsented() {
  const s = setup()
  for (const sub of [A, B]) {
    const r = await s.handler(call(sub, 'PUT', '/me/consent/storage', { body: { granted: true, textVersion: '2' }, headers: withJson() }))
    if (r.statusCode !== 200) throw new Error(`동의 준비 실패: ${r.statusCode}`)
  }
  clock.now += 60_000
  return s
}

function call(
  sub: string,
  method: string,
  rawPath: string,
  extra: { query?: Record<string, string>; body?: unknown; headers?: Record<string, string> } = {},
): MeEvent {
  return {
    rawPath,
    queryStringParameters: extra.query ?? null,
    requestContext: {
      requestId: 'req-1',
      http: { method },
      authorizer: { jwt: { claims: { sub, token_use: 'access' } } },
    },
    headers: extra.headers ?? {},
    ...(extra.body !== undefined ? { body: JSON.stringify(extra.body) } : {}),
  }
}

const withJson = (headers: Record<string, string> = {}) => ({ ...JSON_HEADERS, ...headers })
const itemsOf = (table: InMemoryTable, sub: string) => table.dump().filter((i) => i.pk === userPk(sub))
const bIdOf = (kind: RecordKind) => skToId(kind, fixtureOf(kind).skOf('B'))
const aIdOf = (kind: RecordKind) => skToId(kind, fixtureOf(kind).skOf('A'))

/** 응답에 B의 식별자나 B의 기록 ID가 없어야 한다 */
function expectNoBLeak(body: string) {
  expect(body).not.toContain(B)
  for (const kind of ACTIVE_RECORD_KINDS) expect(body).not.toContain(bIdOf(kind))
}

describe('격리 시나리오 준비', () => {
  it('모든 활성 종류에 A와 B의 시나리오가 있고 서로 다른 키를 쓴다', () => {
    for (const kind of ACTIVE_RECORD_KINDS) {
      const f = fixtureOf(kind)
      expect(f.skOf('A')).not.toBe(f.skOf('B'))
    }
  })
})

describe.each(ACTIVE_RECORD_KINDS.map((k) => [k] as const))('계정 A의 요청 (%s)', (kind) => {
  const f = () => fixtureOf(kind)

  it('조회: B의 커서와 B의 식별자를 넣어도 A의 기록만 보이고 B는 바뀌지 않는다', async () => {
    const { table, handler } = await setupConsented()
    const before = itemsOf(table, B)
    const bCursor = encodeCursor(f().skOf('B'))

    const plain = await handler(call(A, 'GET', `/me/records/${kind}`))
    expect(plain.statusCode).toBe(200)
    expect(JSON.parse(plain.body).items.map((i: { id: string }) => i.id)).toEqual([aIdOf(kind)])
    expectNoBLeak(plain.body)

    const variants: Array<Record<string, string>> = [
      { cursor: bCursor },
      { cursor: bCursor, limit: '1' },
      { userId: B },
      { sub: B },
      { cursor: bCursor, sub: B },
    ]
    for (const query of variants) {
      const r = await handler(call(A, 'GET', `/me/records/${kind}`, { query, headers: { 'x-user-id': B } }))
      expect([200, 400]).toContain(r.statusCode)
      expectNoBLeak(r.body)
      if (r.statusCode === 200) {
        for (const item of JSON.parse(r.body).items as Array<{ id: string }>) expect(item.id).toBe(aIdOf(kind))
      }
    }
    expect(itemsOf(table, B)).toEqual(before)
  })

  it('단건: B의 ID로 조회하면 404이고 존재 여부를 알리지 않는다', async () => {
    const { table, handler } = await setupConsented()
    const before = itemsOf(table, B)
    const missing = await handler(call(A, 'GET', `/me/records/${kind}/${aIdOf(kind).replace(/\d$/, '0')}-none`))
    const r = await handler(call(A, 'GET', `/me/records/${kind}/${bIdOf(kind)}`, { query: { sub: B }, headers: { 'x-user-id': B } }))
    expect(r.statusCode).toBe(404)
    expect(r.body).toBe(missing.body)
    expectNoBLeak(r.body)

    const own = await handler(call(A, 'GET', `/me/records/${kind}/${aIdOf(kind)}`))
    expect(own.statusCode).toBe(200)
    expect(itemsOf(table, B)).toEqual(before)
  })

  it('단건 삭제: B의 ID를 지워도 멱등 204이고 B의 기록은 남는다', async () => {
    const { table, handler } = await setupConsented()
    const before = itemsOf(table, B)
    const r = await handler(call(A, 'DELETE', `/me/records/${kind}/${bIdOf(kind)}`, { query: { sub: B }, headers: { 'x-user-id': B } }))
    expect(r.statusCode).toBe(204)
    expect(itemsOf(table, B)).toEqual(before)
    // B 자신은 여전히 읽을 수 있다
    const own = await handler(call(B, 'GET', `/me/records/${kind}/${bIdOf(kind)}`))
    expect(own.statusCode).toBe(200)
  })

  it('대량 삭제: A의 범위만 등록되고 B의 META와 기록은 바뀌지 않는다', async () => {
    const { table, handler } = await setupConsented()
    const before = itemsOf(table, B)
    const r = await handler(call(A, 'DELETE', `/me/records/${kind}`, { headers: { 'x-user-id': B } }))
    expect(r.statusCode).toBe(202)
    expectNoBLeak(r.body)
    expect(itemsOf(table, B)).toEqual(before)
    const bList = await handler(call(B, 'GET', `/me/records/${kind}`))
    expect(JSON.parse(bList.body).items.map((i: { id: string }) => i.id)).toEqual([bIdOf(kind)])

    const withSub = await handler(call(A, 'DELETE', `/me/records/${kind}`, { query: { userId: B } }))
    expect(withSub.statusCode).toBe(400)
    expect(itemsOf(table, B)).toEqual(before)
  })

  it('생성: 본문에 B의 식별자가 있으면 거부하고, 정상 요청은 A의 파티션에만 쓴다', async () => {
    const { table, handler } = await setupConsented()
    const before = itemsOf(table, B)
    const aBefore = itemsOf(table, A)

    for (const extra of [{ userId: B }, { sub: B }, { pk: userPk(B) }]) {
      const r = await handler(call(A, 'POST', `/me/records/${kind}`, { body: { ...f().postBody, ...extra }, headers: withJson() }))
      expect(r.statusCode).toBe(400)
    }
    expect(itemsOf(table, A)).toEqual(aBefore)
    expect(itemsOf(table, B)).toEqual(before)

    const ok = await handler(
      call(A, 'POST', `/me/records/${kind}`, { body: f().postBody, query: { sub: B }, headers: withJson({ 'x-user-id': B }) }),
    )
    expect(ok.statusCode).toBe(201)
    expectNoBLeak(ok.body)
    expect(itemsOf(table, A).length).toBe(aBefore.length + 1)
    expect(itemsOf(table, B)).toEqual(before)
  })

  it.todo('PATCH: 1.13(D-08) 해소 뒤 B의 ID로 수정해도 B의 기록이 바뀌지 않는다')
})

describe('종류와 무관한 메서드', () => {
  it('내보내기: A의 데이터만 담기고 쿼리와 헤더의 B 식별자는 무시된다', async () => {
    const { table, handler } = await setupConsented()
    const before = itemsOf(table, B)
    const r = await handler(call(A, 'GET', '/me/export', { query: { sub: B, userId: B }, headers: { 'x-user-id': B } }))
    expect(r.statusCode).toBe(200)
    expectNoBLeak(r.body)
    const body = JSON.parse(r.body)
    expect(body.archetypes).toHaveLength(1)
    expect(body.missions).toHaveLength(1)
    expect(body.fortunes).toHaveLength(1)
    expect(body.consent.history).toHaveLength(1)
    expect(itemsOf(table, B)).toEqual(before)
  })

  it('내 정보 조회: B의 식별자를 넣어도 A의 상태만 돌려준다', async () => {
    const { handler } = await setupConsented()
    const r = await handler(call(A, 'GET', '/me', { query: { sub: B, userId: B }, headers: { 'x-user-id': B } }))
    // 알 수 없는 쿼리는 거부되거나 무시된다. 어느 쪽이든 B의 데이터는 나오지 않는다
    expect([200, 400]).toContain(r.statusCode)
    expectNoBLeak(r.body)
    const plain = await handler(call(A, 'GET', '/me', { headers: { 'x-user-id': B } }))
    expect(plain.statusCode).toBe(200)
    expectNoBLeak(plain.body)
  })

  it('동의: 본문의 B 식별자는 거부되고, 정상 변경과 저장 철회(KEEP, DELETE)는 B의 동의와 기록을 바꾸지 않는다', async () => {
    const { table, handler } = await setupConsented()
    const before = itemsOf(table, B)

    // 저장 철회는 선택마다 새 계정 상태에서 시도한다 (이미 철회한 계정은 다시 철회할 수 없다)
    for (const existingRecords of ['KEEP', 'DELETE']) {
      const fresh = await setupConsented()
      const freshBefore = itemsOf(fresh.table, B)
      const r = await fresh.handler(
        call(A, 'PUT', '/me/consent/storage', { body: { granted: false, textVersion: '2', existingRecords }, headers: withJson() }),
      )
      expect([200, 202], r.body).toContain(r.statusCode)
      expectNoBLeak(r.body)
      expect(itemsOf(fresh.table, B)).toEqual(freshBefore)
      const bExport = await fresh.handler(call(B, 'GET', '/me/export'))
      expect(JSON.parse(bExport.body).consent.storage.granted).toBe(true)
      expect(JSON.parse(bExport.body).archetypes).toHaveLength(1)
    }

    const bad = await handler(call(A, 'PUT', '/me/consent/analysis', { body: { granted: true, textVersion: '3', userId: B }, headers: withJson() }))
    expect(bad.statusCode).toBe(400)
    expect(itemsOf(table, B)).toEqual(before)

    const grant = await handler(
      call(A, 'PUT', '/me/consent/analysis', { body: { granted: true, textVersion: '3' }, query: { sub: B }, headers: withJson({ 'x-user-id': B }) }),
    )
    expect(grant.statusCode).toBe(200)
    expectNoBLeak(grant.body)
    expect(itemsOf(table, B)).toEqual(before)

  })

  it('전체 삭제(all)와 계정 삭제: A만 삭제 상태가 되고 B는 그대로 쓸 수 있다', async () => {
    const { table, handler } = await setupConsented()
    const before = itemsOf(table, B)

    const all = await handler(call(A, 'DELETE', '/me/records/all', { query: { confirm: 'all' }, headers: { 'x-user-id': B } }))
    expect(all.statusCode).toBe(202)
    expect(itemsOf(table, B)).toEqual(before)

    const del = await handler(call(A, 'DELETE', '/me/account', { query: { sub: B, userId: B }, headers: { 'x-user-id': B } }))
    expect(del.statusCode).toBe(202)
    expectNoBLeak(del.body)
    expect(itemsOf(table, B)).toEqual(before)

    const aAfter = await handler(call(A, 'GET', '/me'))
    expect(aAfter.statusCode).toBe(409)
    const bAfter = await handler(call(B, 'GET', '/me'))
    expect(bAfter.statusCode).toBe(200)
    expect(JSON.parse(bAfter.body).account).toEqual({ state: 'ACTIVE' })
    for (const kind of ACTIVE_RECORD_KINDS) {
      const r = await handler(call(B, 'GET', `/me/records/${kind}/${bIdOf(kind)}`))
      expect(r.statusCode).toBe(200)
    }
  })
})
