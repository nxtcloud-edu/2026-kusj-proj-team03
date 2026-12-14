import { describe, expect, it } from 'vitest'
import type { ConsentPolicy } from '../../shared/memberConsent'
import { FORTUNE_CATEGORIES } from '../../shared/tarot/fortune'
import { createMeHandler } from '../../src/member/createMeHandler'
import type { MeEvent } from '../../src/member/createMeHandler'
import { InMemoryRecordStore, InMemoryTable } from '../../src/member/inMemoryRecordStore'
import type { Item } from '../../src/member/inMemoryRecordStore'
import { buildMetaItem } from '../../src/member/items'
import { skToId } from '../../src/member/keys'
import type { RetentionPolicy } from '../../src/member/retention'
import { createLogger } from '../../src/log/logger'

// Requirements 8, 15 / design 6.2.1, 7.4

const SUB = '11111111-2222-3333-4444-555555555555'
const T0 = Date.parse('2026-03-01T00:00:00.000Z')
const NOW = '2026-03-01T00:00:00.000Z'
const POLICY: ConsentPolicy = { minimumTextVersion: { storage: '2', analysis: '3' } }
// 테스트용 임의 값이다.
const RETENTION: RetentionPolicy = {
  archetype: { months: 12 },
  mission: { months: 6 },
  goal: { months: null },
  fortune: { months: 3 },
}

function setup() {
  const table = new InMemoryTable()
  const store = new InMemoryRecordStore(table, {
    consentPolicy: POLICY,
    knownStorageVersions: ['1', '2', '3'],
    retention: RETENTION,
    rand8: () => 'abcd1234',
  })
  const handler = createMeHandler({
    store,
    config: { tableName: 't' },
    logger: createLogger(() => {}, () => T0),
    now: () => T0,
    policy: POLICY,
  })
  return { table, handler }
}

function post(body: unknown, headers: Record<string, string> = { 'content-type': 'application/json' }): MeEvent {
  return {
    rawPath: '/me/records/fortune',
    requestContext: {
      requestId: 'req-1',
      http: { method: 'POST' },
      authorizer: { jwt: { claims: { sub: SUB, token_use: 'access' } } },
    },
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }
}
const json = (r: { body: string }) => JSON.parse(r.body)
const recordsOf = (table: InMemoryTable) => table.dump().filter((i) => i.sk.startsWith('FORT#'))

function seedMeta(table: InMemoryTable, storageGranted = true) {
  table.seed({
    ...buildMetaItem(SUB, NOW),
    storage: storageGranted
      ? { granted: true, textVersion: '2', changedAt: NOW }
      : { granted: false, textVersion: null, changedAt: null },
    rev: 1,
  } as unknown as Item)
}

describe('POST /me/records/fortune', () => {
  it('동의가 있으면 201과 { id, category, cardId, viewedAt }을 돌려주고 해석 문구 없이 저장한다', async () => {
    const { table, handler } = setup()
    seedMeta(table)
    const r = await handler(post({ category: '연애운', cardId: 6 }))
    expect(r.statusCode).toBe(201)
    expect(r.headers['Cache-Control']).toBe('no-store')

    const [item] = recordsOf(table)
    expect(json(r)).toEqual({ id: skToId('fortune', (item as Item).sk), category: '연애운', cardId: 6, viewedAt: NOW })
    expect(item).toMatchObject({
      sk: `FORT#${NOW}#abcd1234`,
      category: '연애운',
      cardId: 6,
      viewedAt: NOW,
      // 2026-03-01 + 3개월
      expiresAt: Date.parse('2026-06-01T00:00:00.000Z') / 1000,
    })
    expect(Object.keys(item as Item).sort()).toEqual(
      ['cardId', 'category', 'createdAt', 'expiresAt', 'pk', 'schemaVersion', 'sk', 'viewedAt'].sort(),
    )
  })

  it('분야 5개와 카드 0, 21을 모두 받는다', async () => {
    for (const category of FORTUNE_CATEGORIES) {
      for (const cardId of [0, 21]) {
        const { table, handler } = setup()
        seedMeta(table)
        expect((await handler(post({ category, cardId }))).statusCode).toBe(201)
        expect(recordsOf(table)).toHaveLength(1)
      }
    }
    expect(FORTUNE_CATEGORIES).toHaveLength(5)
  })

  it('본문이 올바르지 않으면 400이고 아무것도 쓰지 않는다', async () => {
    const { table, handler } = setup()
    seedMeta(table)
    const rules = async (body: unknown) =>
      json(await handler(post(body))).error.violations.map((v: { field: string; rule: string }) => `${v.field}:${v.rule}`)
    expect(await rules({ category: '건강운', cardId: 1 })).toEqual(['category:invalid_format'])
    expect(await rules({ cardId: 1 })).toEqual(['category:required'])
    expect(await rules({ category: '연애운' })).toEqual(['cardId:required'])
    expect(await rules({ category: '연애운', cardId: 22 })).toEqual(['cardId:out_of_range'])
    expect(await rules({ category: '연애운', cardId: 1, text: '해석' })).toEqual(['_body:unknown_field'])
    expect(await rules({ category: '연애운', cardId: 1, viewedAt: NOW })).toEqual(['_body:unknown_field'])
    expect(recordsOf(table)).toEqual([])
  })

  it('저장 동의가 없으면 403이고 기록을 만들지 않는다', async () => {
    const { table, handler } = setup()
    seedMeta(table, false)
    const r = await handler(post({ category: '금전운', cardId: 3 }))
    expect(r.statusCode).toBe(403)
    expect(json(r).error).toEqual({ code: 'CONSENT_REQUIRED', missing: ['storage'] })
    expect(recordsOf(table)).toEqual([])
  })

  it('Content-Type을 검사한다', async () => {
    const { handler } = setup()
    expect((await handler(post({ category: '연애운', cardId: 1 }, {}))).statusCode).toBe(415)
  })
})
