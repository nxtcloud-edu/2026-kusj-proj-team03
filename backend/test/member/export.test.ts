import { describe, expect, it } from 'vitest'
import type { ConsentPolicy } from '../../shared/memberConsent'
import { createMeHandler } from '../../src/member/createMeHandler'
import type { MeEvent } from '../../src/member/createMeHandler'
import { InMemoryRecordStore, InMemoryTable } from '../../src/member/inMemoryRecordStore'
import type { Item } from '../../src/member/inMemoryRecordStore'
import { buildConsentHistoryItem, buildDeletingMetaItem, buildMetaItem, buildPendingItem, buildTombItem } from '../../src/member/items'
import { userPk } from '../../src/member/keys'
import { createLogger } from '../../src/log/logger'

// Requirements 12.1~12.3, 12.7, 11.8 / design 6.3

const SUB = '11111111-2222-3333-4444-555555555555'
const OTHER = '99999999-2222-3333-4444-555555555555'
const T0 = Date.parse('2026-03-01T00:00:00.000Z')
const NOW = '2026-03-01T00:00:00.000Z'
const POLICY: ConsentPolicy = { minimumTextVersion: { storage: '2', analysis: '3' } }

function setup() {
  const table = new InMemoryTable()
  const store = new InMemoryRecordStore(table)
  const handler = createMeHandler({
    store,
    config: { tableName: 't' },
    logger: createLogger(() => {}, () => T0),
    now: () => T0,
    policy: POLICY,
  })
  return { table, handler }
}

function get(sub = SUB): MeEvent {
  return {
    rawPath: '/me/export',
    queryStringParameters: null,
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
    storage: granted ? { granted: true, textVersion: '2', changedAt: NOW } : { granted: false, textVersion: '2', changedAt: NOW },
    rev: 1,
    ...extra,
  } as unknown as Item)
}

function seedArch(table: InMemoryTable, day: string, cardId = 1, sub = SUB, extra: Record<string, unknown> = {}) {
  const at = `${day}T00:00:00.000Z`
  table.seed({
    pk: userPk(sub),
    sk: `ARCH#${at}#aabbccdd`,
    schemaVersion: 1,
    createdAt: at,
    cardId,
    achievedAt: at,
    ...extra,
  } as unknown as Item)
}

function seedMission(table: InMemoryTable, date: string, sub = SUB) {
  table.seed({
    pk: userPk(sub),
    sk: `MSN#${date}#3#study#easy`,
    schemaVersion: 1,
    createdAt: `${date}T01:00:00.000Z`,
    date,
    cardId: 3,
    category: 'study',
    difficulty: 'easy',
    origin: 'RULE',
    status: 'COMPLETED',
    statusChangedAt: `${date}T01:00:00.000Z`,
    version: 2,
    feedback: { felt: 'FIT' },
  } as unknown as Item)
}

function seedFortune(table: InMemoryTable, day: string, sub = SUB) {
  const at = `${day}T02:00:00.000Z`
  table.seed({
    pk: userPk(sub),
    sk: `FORT#${at}#11223344`,
    schemaVersion: 1,
    createdAt: at,
    category: 'love',
    cardId: 6,
    viewedAt: at,
  } as unknown as Item)
}

describe('GET /me/export', () => {
  it('design 6.3 형식으로 모든 종류와 동의를 돌려주고 내부 값과 이메일을 넣지 않는다', async () => {
    const { table, handler } = setup()
    seedMeta(table)
    table.seed(buildConsentHistoryItem(SUB, { kind: 'storage', granted: true, textVersion: '2', changedAt: NOW }) as unknown as Item)
    seedArch(table, '2026-01-01', 5, SUB, { expiresAt: 4102444800 })
    seedMission(table, '2026-02-01')
    seedFortune(table, '2026-02-02')

    const r = await handler(get())
    expect(r.statusCode).toBe(200)
    expect(r.headers['Cache-Control']).toBe('no-store')
    const body = json(r)
    expect(Object.keys(body).sort()).toEqual(['archetypes', 'consent', 'exportVersion', 'exportedAt', 'fortunes', 'goals', 'missions'])
    expect(body.exportVersion).toBe(1)
    expect(body.exportedAt).toBe(NOW)
    expect(body.consent.storage).toEqual({ granted: true, textVersion: '2', changedAt: NOW })
    expect(body.consent.analysis).toEqual({ granted: false, textVersion: null, changedAt: null })
    expect(body.consent.history).toEqual([{ kind: 'storage', granted: true, textVersion: '2', changedAt: NOW }])
    expect(body.archetypes).toHaveLength(1)
    expect(body.archetypes[0]).toMatchObject({ cardId: 5, cardName: '교황', achievedAt: '2026-01-01T00:00:00.000Z' })
    expect(body.missions[0]).toMatchObject({ date: '2026-02-01', cardId: 3, cardName: '여황제', status: 'COMPLETED', feedback: { felt: 'FIT' } })
    expect(body.fortunes[0]).toMatchObject({ category: 'love', cardId: 6, cardName: '연인' })
    expect(body.goals).toEqual([])

    const text = r.body
    for (const banned of ['"pk"', '"sk"', '"expiresAt"', '"schemaVersion"', 'email', 'TOMB', 'PENDING']) {
      expect(text).not.toContain(banned)
    }
  })

  it('META가 없는 계정은 빈 기록과 두 동의 없음으로 응답한다', async () => {
    const { handler } = setup()
    const r = await handler(get())
    expect(r.statusCode).toBe(200)
    const body = json(r)
    expect(body.archetypes).toEqual([])
    expect(body.missions).toEqual([])
    expect(body.goals).toEqual([])
    expect(body.fortunes).toEqual([])
    expect(body.consent.history).toEqual([])
    expect(body.consent.storage.granted).toBe(false)
  })

  it('저장 동의를 철회했어도 기록을 내보낸다', async () => {
    const { table, handler } = setup()
    seedMeta(table, SUB, {}, false)
    seedArch(table, '2026-01-01', 2)
    const r = await handler(get())
    expect(r.statusCode).toBe(200)
    expect(json(r).archetypes).toHaveLength(1)
  })

  it('활성 purge 범위의 기록과 만료된 기록, 다른 사용자의 기록은 제외한다', async () => {
    const { table, handler } = setup()
    seedMeta(table, SUB, { purges: { p1: { kind: 'archetype', from: null, to: '2026-01-31', cutoff: NOW } } })
    seedMeta(table, OTHER)
    seedArch(table, '2026-01-10', 1)
    seedArch(table, '2026-02-10', 2)
    seedArch(table, '2026-02-11', 3, SUB, { expiresAt: 1000 })
    seedArch(table, '2026-02-12', 4, OTHER)
    const r = await handler(get())
    const ids = json(r).archetypes.map((a: { cardId: number }) => a.cardId)
    expect(ids).toEqual([2])
  })

  it('동의 이력이 여러 건이어도 모두 오래된 순으로 담는다', async () => {
    const { table, handler } = setup()
    seedMeta(table)
    for (let i = 0; i < 120; i++) {
      const changedAt = new Date(Date.parse('2026-01-01T00:00:00.000Z') + i * 1000).toISOString()
      table.seed(buildConsentHistoryItem(SUB, { kind: 'storage', granted: i % 2 === 0, textVersion: '2', changedAt }) as unknown as Item)
    }
    const history = json(await handler(get())).consent.history as Array<{ changedAt: string }>
    expect(history).toHaveLength(120)
    expect(history[0].changedAt < history[119].changedAt).toBe(true)
  })

  it('PENDING 항목은 내보내지 않고, DELETING과 TOMB 계정은 거절하며, 인증이 없으면 401이다', async () => {
    const { table, handler } = setup()
    seedMeta(table)
    table.seed(buildPendingItem({ sk: `PURGE#${SUB}#p1`, type: 'PURGE', jobId: 'j1', requestedAt: NOW }) as unknown as Item)
    expect(JSON.stringify(json(await handler(get())))).not.toContain('j1')

    const del = setup()
    del.table.seed(buildDeletingMetaItem(SUB, NOW, 'job-1') as unknown as Item)
    expect((await del.handler(get())).statusCode).toBe(409)

    const tomb = setup()
    tomb.table.seed(buildTombItem(SUB, NOW, 4102444800) as unknown as Item)
    expect((await tomb.handler(get())).statusCode).toBe(401)

    const anon = await handler({ ...get(), requestContext: { requestId: 'r', http: { method: 'GET' } } })
    expect(anon.statusCode).toBe(401)
  })
})
