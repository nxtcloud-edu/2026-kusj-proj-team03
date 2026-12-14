import { describe, expect, it } from 'vitest'
import type { ConsentPolicy } from '../../shared/memberConsent'
import { createMeHandler } from '../../src/member/createMeHandler'
import type { MeEvent } from '../../src/member/createMeHandler'
import { InMemoryRecordStore, InMemoryTable } from '../../src/member/inMemoryRecordStore'
import type { Item } from '../../src/member/inMemoryRecordStore'
import { buildMetaItem } from '../../src/member/items'
import { encodeCursor, userPk } from '../../src/member/keys'
import type { RetentionPolicy } from '../../src/member/retention'
import { createLogger } from '../../src/log/logger'

// Requirements 11.1~11.8, 12.11, 4.1 / design 6.2, 6.1

const SUB = '11111111-2222-3333-4444-555555555555'
const OTHER = '99999999-2222-3333-4444-555555555555'
const T0 = Date.parse('2026-03-01T00:00:00.000Z')
const NOW = '2026-03-01T00:00:00.000Z'
const POLICY: ConsentPolicy = { minimumTextVersion: { storage: '2', analysis: '3' } }
const RETENTION: RetentionPolicy = {
  archetype: { months: 12 },
  mission: { months: 6 },
  goal: { months: null },
  fortune: { months: 3 },
}

function setup() {
  const table = new InMemoryTable()
  const store = new InMemoryRecordStore(table, { consentPolicy: POLICY, knownStorageVersions: ['1', '2', '3'], retention: RETENTION })
  const handler = createMeHandler({
    store,
    config: { tableName: 't' },
    logger: createLogger(() => {}, () => T0),
    now: () => T0,
    policy: POLICY,
  })
  return { table, handler }
}

function get(path: string, query?: Record<string, string>, sub = SUB): MeEvent {
  return {
    rawPath: path,
    queryStringParameters: query ?? null,
    requestContext: {
      requestId: 'req-1',
      http: { method: 'GET' },
      authorizer: { jwt: { claims: { sub, token_use: 'access' } } },
    },
    headers: {},
  }
}
const json = (r: { body: string }) => JSON.parse(r.body)

function seedMeta(table: InMemoryTable, sub = SUB, extra: Record<string, unknown> = {}, granted = true) {
  table.seed({
    ...buildMetaItem(sub, NOW),
    storage: granted ? { granted: true, textVersion: '2', changedAt: NOW } : { granted: false, textVersion: null, changedAt: null },
    rev: 1,
    ...extra,
  } as unknown as Item)
}

function seedArch(table: InMemoryTable, day: string, cardId = 1, sub = SUB, extra: Record<string, unknown> = {}) {
  const at = `${day}T00:00:00.000Z`
  table.seed({ pk: userPk(sub), sk: `ARCH#${at}#aabbccdd`, createdAt: at, cardId, achievedAt: at, ...extra } as unknown as Item)
  return `ARCH#${at}#aabbccdd`
}

function seedMission(table: InMemoryTable, date: string, status: string, sub = SUB, category = 'study') {
  table.seed({
    pk: userPk(sub),
    sk: `MSN#${date}#3#${category}#easy`,
    createdAt: `${date}T01:00:00.000Z`,
    date,
    cardId: 3,
    category,
    difficulty: 'easy',
    origin: 'RULE',
    status,
    statusChangedAt: `${date}T01:00:00.000Z`,
    version: 1,
  } as unknown as Item)
}

describe('GET /me/records/{kind}', () => {
  it('최신순으로 { items, nextCursor }를 돌려주고 내부 키를 노출하지 않는다', async () => {
    const { table, handler } = setup()
    seedMeta(table)
    seedArch(table, '2026-01-01', 1)
    seedArch(table, '2026-02-01', 2)
    const r = await handler(get('/me/records/archetype'))
    expect(r.statusCode).toBe(200)
    const body = json(r)
    expect(body.nextCursor).toBeNull()
    expect(body.items.map((i: { cardId: number }) => i.cardId)).toEqual([2, 1])
    for (const i of body.items) {
      expect(Object.keys(i).sort()).toEqual(['achievedAt', 'cardId', 'id'])
    }
    expect(r.headers['Cache-Control']).toBe('no-store')
  })

  it('저장 동의가 없어도(철회 뒤에도) 조회할 수 있다', async () => {
    const { table, handler } = setup()
    seedMeta(table, SUB, {}, false)
    seedArch(table, '2026-01-01')
    const r = await handler(get('/me/records/archetype'))
    expect(r.statusCode).toBe(200)
    expect(json(r).items).toHaveLength(1)
  })

  it('META가 없으면 빈 목록이다', async () => {
    const { handler } = setup()
    const r = await handler(get('/me/records/fortune'))
    expect(r.statusCode).toBe(200)
    expect(json(r)).toEqual({ items: [], nextCursor: null })
  })

  it('limit과 cursor로 이어 읽으며 중복 없이 모두 돌려준다', async () => {
    const { table, handler } = setup()
    seedMeta(table)
    for (let d = 1; d <= 5; d++) seedArch(table, `2026-02-0${d}`, d)
    const seen: number[] = []
    let cursor: string | null = null
    for (let n = 0; n < 5; n++) {
      const query: Record<string, string> = { limit: '2' }
      if (cursor) query.cursor = cursor
      const body = json(await handler(get('/me/records/archetype', query)))
      seen.push(...body.items.map((i: { cardId: number }) => i.cardId))
      cursor = body.nextCursor
      if (!cursor) break
    }
    expect(seen).toEqual([5, 4, 3, 2, 1])
  })

  it('from, to는 양끝 포함 날짜 범위다', async () => {
    const { table, handler } = setup()
    seedMeta(table)
    seedArch(table, '2026-01-31', 1)
    seedArch(table, '2026-02-01', 2)
    seedArch(table, '2026-02-02', 3)
    seedArch(table, '2026-02-03', 4)
    const r = await handler(get('/me/records/archetype', { from: '2026-02-01', to: '2026-02-02' }))
    expect(json(r).items.map((i: { cardId: number }) => i.cardId)).toEqual([3, 2])
  })

  it('status 필터는 미션에서 limit을 채우도록 이어 읽는다', async () => {
    const { table, handler } = setup()
    seedMeta(table)
    for (let d = 1; d <= 6; d++) seedMission(table, `2026-02-0${d}`, d % 3 === 0 ? 'COMPLETED' : 'PROPOSED')
    const r = await handler(get('/me/records/mission', { status: 'PROPOSED', limit: '3' }))
    const body = json(r)
    expect(body.items.map((i: { date: string }) => i.date)).toEqual(['2026-02-05', '2026-02-04', '2026-02-02'])
    expect(body.items.every((i: { status: string }) => i.status === 'PROPOSED')).toBe(true)
    const next = json(await handler(get('/me/records/mission', { status: 'PROPOSED', limit: '3', cursor: body.nextCursor })))
    expect(next.items.map((i: { date: string }) => i.date)).toEqual(['2026-02-01'])
    expect(next.nextCursor).toBeNull()
  })

  it('만료된 기록과 활성 purge 범위의 기록은 제외한다', async () => {
    const { table, handler } = setup()
    seedMeta(table, SUB, { purges: { p1: { kind: 'archetype', from: null, to: '2026-01-31', cutoff: NOW } } })
    seedArch(table, '2026-01-10', 1)
    seedArch(table, '2026-02-10', 2)
    seedArch(table, '2026-02-11', 3, SUB, { expiresAt: Math.floor(T0 / 1000) - 1 })
    const r = await handler(get('/me/records/archetype'))
    expect(json(r).items.map((i: { cardId: number }) => i.cardId)).toEqual([2])
  })

  it('다른 사용자의 기록은 보이지 않는다', async () => {
    const { table, handler } = setup()
    seedMeta(table)
    seedMeta(table, OTHER)
    seedArch(table, '2026-02-01', 7, OTHER)
    const r = await handler(get('/me/records/archetype'))
    expect(json(r).items).toEqual([])
  })

  it('잘못된 쿼리는 400 VALIDATION_FAILED다', async () => {
    const { table, handler } = setup()
    seedMeta(table)
    const bad: Array<[Record<string, string>, string]> = [
      [{ limit: '0' }, 'limit'],
      [{ limit: '101' }, 'limit'],
      [{ limit: 'abc' }, 'limit'],
      [{ from: '2026-02-30' }, 'from'],
      [{ from: '2026-03-02', to: '2026-03-01' }, 'from'],
      [{ status: 'PROPOSED' }, 'status'],
      [{ foo: 'x' }, 'foo'],
    ]
    for (const [query, field] of bad) {
      const r = await handler(get('/me/records/archetype', query))
      expect(r.statusCode, JSON.stringify(query)).toBe(400)
      expect(json(r).error.violations.map((v: { field: string }) => v.field)).toContain(field)
    }
    const r = await handler(get('/me/records/mission', { status: 'DONE' }))
    expect(r.statusCode).toBe(400)
  })

  it('비활성 종류(goal)는 400이다', async () => {
    const { handler } = setup()
    const r = await handler(get('/me/records/goal'))
    expect(r.statusCode).toBe(400)
  })
})

describe('GET /me/records/{kind}: 커서 검증', () => {
  const tampered = (sk: string) => encodeCursor(sk)
  const cases: Array<[string, string]> = [
    ['다른 종류의 접두사', tampered('FORT#2026-02-01T00:00:00.000Z#aabbccdd')],
    ['META', tampered('META')],
    ['다른 사용자의 파티션 키', tampered('U#99999999-2222-3333-4444-555555555555')],
    ['본문 형식 불일치', tampered('ARCH#not-a-time')],
    ['base64url이 아닌 문자', 'ARCH#2026+/='],
    ['빈 문자열', ''],
    ['너무 긴 값', 'A'.repeat(300)],
    ['표준 형태가 아닌 인코딩', `${tampered('ARCH#2026-02-01T00:00:00.000Z#aabbccdd')}AA`],
  ]
  for (const [name, cursor] of cases) {
    it(`변조된 커서를 거부한다: ${name}`, async () => {
      const { table, handler } = setup()
      seedMeta(table)
      seedArch(table, '2026-02-01')
      const r = await handler(get('/me/records/archetype', { cursor }))
      expect(r.statusCode).toBe(400)
      expect(json(r).error.violations).toEqual([{ field: 'cursor', rule: 'invalid_format' }])
    })
  }

  it('from, to 범위 밖 커서를 거부한다', async () => {
    const { table, handler } = setup()
    seedMeta(table)
    const cursor = tampered('ARCH#2026-02-01T00:00:00.000Z#aabbccdd')
    const r = await handler(get('/me/records/archetype', { cursor, from: '2026-03-01' }))
    expect(r.statusCode).toBe(400)
  })
})

describe('GET /me/records/{kind}/{id}', () => {
  it('본인 기록을 돌려준다', async () => {
    const { table, handler } = setup()
    seedMeta(table)
    seedMission(table, '2026-02-01', 'PROPOSED')
    const list = json(await handler(get('/me/records/mission')))
    const id = list.items[0].id
    const r = await handler(get(`/me/records/mission/${encodeURIComponent(id)}`))
    expect(r.statusCode).toBe(200)
    expect(json(r)).toEqual(list.items[0])
    expect(json(r).status).toBe('PROPOSED')
  })

  it('없음, 형식 오류, 만료, 활성 purge 범위, 다른 사용자 기록은 모두 같은 404다', async () => {
    const { table, handler } = setup()
    seedMeta(table, SUB, { purges: { p1: { kind: 'archetype', from: null, to: '2026-01-31', cutoff: NOW } } })
    seedMeta(table, OTHER)
    const purged = seedArch(table, '2026-01-10')
    const expired = seedArch(table, '2026-02-10', 2, SUB, { expiresAt: Math.floor(T0 / 1000) - 1 })
    const others = seedArch(table, '2026-02-12', 3, OTHER)
    const idOf = (sk: string) => sk.slice('ARCH#'.length).replaceAll('#', '_')
    const ids = [idOf(purged), idOf(expired), idOf(others), 'nope', 'a b', 'x'.repeat(100)]
    const bodies = new Set<string>()
    for (const id of ids) {
      const r = await handler(get(`/me/records/archetype/${encodeURIComponent(id)}`))
      expect(r.statusCode, id).toBe(404)
      bodies.add(r.body)
    }
    expect(bodies.size).toBe(1)
  })

  it('저장 동의가 없어도 조회할 수 있다', async () => {
    const { table, handler } = setup()
    seedMeta(table, SUB, {}, false)
    const sk = seedArch(table, '2026-02-01', 4)
    const r = await handler(get(`/me/records/archetype/${sk.slice('ARCH#'.length).replaceAll('#', '_')}`))
    expect(r.statusCode).toBe(200)
    expect(json(r).cardId).toBe(4)
  })
})
