import { describe, expect, it } from 'vitest'
import type { ConsentPolicy } from '../../shared/memberConsent'
import { createMeHandler } from '../../src/member/createMeHandler'
import type { MeEvent } from '../../src/member/createMeHandler'
import { InMemoryRecordStore, InMemoryTable } from '../../src/member/inMemoryRecordStore'
import type { Item } from '../../src/member/inMemoryRecordStore'
import { buildMetaItem } from '../../src/member/items'
import { skToId } from '../../src/member/keys'
import type { RetentionPolicy } from '../../src/member/retention'
import { ENABLED_CREATE_KINDS } from '../../src/member/routes/records'
import { createLogger } from '../../src/log/logger'

// Requirements 6.1, 6.2, 6.10, 6.12, 12.11 / design 6.2.1, 4.3.4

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
const BODY = { date: '2026-03-01', cardId: 5, category: 'study', difficulty: 'easy', origin: 'RULE' }

function setup(nowMs = T0) {
  const table = new InMemoryTable()
  const store = new InMemoryRecordStore(table, {
    consentPolicy: POLICY,
    knownStorageVersions: ['1', '2', '3'],
    retention: RETENTION,
  })
  const handler = createMeHandler({
    store,
    config: { tableName: 't' },
    logger: createLogger(() => {}, () => nowMs),
    now: () => nowMs,
    policy: POLICY,
  })
  return { table, handler }
}

function post(body: unknown, headers: Record<string, string> = { 'content-type': 'application/json' }): MeEvent {
  return {
    rawPath: '/me/records/mission',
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
const recordsOf = (table: InMemoryTable) => table.dump().filter((i) => i.sk !== 'META' && !i.sk.startsWith('PURGE#'))

function seedMeta(table: InMemoryTable, extra: Record<string, unknown> = {}, storageGranted = true) {
  table.seed({
    ...buildMetaItem(SUB, NOW),
    storage: storageGranted
      ? { granted: true, textVersion: '2', changedAt: NOW }
      : { granted: false, textVersion: null, changedAt: null },
    rev: 1,
    ...extra,
  } as unknown as Item)
}

const purge = (over: Record<string, unknown>) => ({
  purges: { p1: { kind: 'mission', from: null, to: null, cutoff: NOW, ...over } },
})

describe('POST /me/records/mission', () => {
  it('새로 만들면 201이고 상태는 PROPOSED, version은 1이다', async () => {
    const { table, handler } = setup()
    seedMeta(table)
    const r = await handler(post(BODY))
    expect(r.statusCode).toBe(201)
    expect(r.headers['Cache-Control']).toBe('no-store')

    const [item] = recordsOf(table)
    expect(item).toMatchObject({
      sk: expect.stringContaining('2026-03-01#5#study#easy'),
      ...BODY,
      status: 'PROPOSED',
      statusChangedAt: NOW,
      version: 1,
      createdAt: NOW,
      // 2026-03-01 + 6개월
      expiresAt: Date.parse('2026-09-01T00:00:00.000Z') / 1000,
    })
    expect(json(r)).toEqual({
      id: skToId('mission', (item as Item).sk),
      ...BODY,
      status: 'PROPOSED',
      statusChangedAt: NOW,
      version: 1,
      createdAt: NOW,
    })
    expect(json(r)).not.toHaveProperty('pk')
    expect(json(r)).not.toHaveProperty('sk')
    expect(json(r)).not.toHaveProperty('expiresAt')
  })

  it('같은 날 같은 요청을 반복하면 200과 기존 항목을 돌려주고 새 항목을 만들지 않는다', async () => {
    const first = setup()
    seedMeta(first.table)
    const created = await first.handler(post(BODY))

    // 두 번째 요청은 한참 뒤이고 origin도 다르지만 기존 항목이 그대로 남는다.
    const later = createMeHandler({
      store: new InMemoryRecordStore(first.table, {
        consentPolicy: POLICY,
        knownStorageVersions: ['1', '2', '3'],
        retention: RETENTION,
      }),
      config: { tableName: 't' },
      logger: createLogger(() => {}, () => T0 + 3_600_000),
      now: () => T0 + 3_600_000,
      policy: POLICY,
    })
    const again = await later(post({ ...BODY, origin: 'AI' }))
    expect(again.statusCode).toBe(200)
    expect(json(again)).toEqual(json(created))
    expect(json(again).origin).toBe('RULE')
    expect(recordsOf(first.table)).toHaveLength(1)
  })

  it('날짜, 카드, 분야, 난이도 중 하나라도 다르면 다른 항목이다', async () => {
    const { table, handler } = setup()
    seedMeta(table)
    for (const body of [
      BODY,
      { ...BODY, date: '2026-03-02' },
      { ...BODY, cardId: 6 },
      { ...BODY, category: 'health' },
      { ...BODY, difficulty: 'hard' },
    ]) {
      expect((await handler(post(body))).statusCode).toBe(201)
    }
    expect(recordsOf(table)).toHaveLength(5)
  })

  it('이미 있는 항목이 활성 purge 범위이면 409 CONFLICT(PURGE_IN_PROGRESS)이다', async () => {
    const { table, handler } = setup()
    seedMeta(table)
    expect((await handler(post(BODY))).statusCode).toBe(201)

    // 기록이 생긴 뒤 purge가 시작됐고 기록의 createdAt은 cutoff 이하다.
    seedMeta(table, purge({ cutoff: NOW }))
    const r = await handler(post(BODY))
    expect(r.statusCode).toBe(409)
    expect(json(r).error).toEqual({ code: 'CONFLICT', reason: 'PURGE_IN_PROGRESS' })
    expect(recordsOf(table)).toHaveLength(1)
  })

  it('날짜 범위가 다른 purge이거나 cutoff 뒤에 만들어진 항목은 가려지지 않아 200이다', async () => {
    const { table, handler } = setup()
    seedMeta(table)
    await handler(post(BODY))

    // 범위 밖
    seedMeta(table, purge({ from: '2026-04-01', to: '2026-04-30' }))
    expect((await handler(post(BODY))).statusCode).toBe(200)
    // 다른 종류
    seedMeta(table, purge({ kind: 'fortune' }))
    expect((await handler(post(BODY))).statusCode).toBe(200)
    // cutoff 뒤에 만들어진 항목(purge 시작 뒤 재생성)
    seedMeta(table, purge({ cutoff: '2026-02-28T23:59:59.999Z' }))
    const r = await handler(post(BODY))
    expect(r.statusCode).toBe(200)
    expect(json(r)).toMatchObject({ ...BODY, status: 'PROPOSED', version: 1 })
  })

  it('purge 범위의 다른 키는 새로 만들 수 있다', async () => {
    const { table, handler } = setup()
    seedMeta(table, purge({ from: '2026-03-01', to: '2026-03-01' }))
    expect((await handler(post({ ...BODY, date: '2026-03-05' }))).statusCode).toBe(201)
  })

  it('본문이 올바르지 않으면 400이고 아무것도 쓰지 않는다', async () => {
    const { table, handler } = setup()
    seedMeta(table)
    const rules = async (body: unknown) =>
      json(await handler(post(body))).error.violations.map((v: { field: string; rule: string }) => `${v.field}:${v.rule}`)
    expect(await rules({ ...BODY, category: 'Study' })).toEqual(['category:invalid_format'])
    expect(await rules({ ...BODY, difficulty: 'x'.repeat(25) })).toEqual(['difficulty:invalid_format'])
    expect(await rules({ ...BODY, origin: 'USER' })).toEqual(['origin:invalid_format'])
    expect(await rules({ ...BODY, date: '2026-02-30' })).toEqual(['date:invalid_format'])
    expect(await rules({ ...BODY, cardId: 22 })).toEqual(['cardId:out_of_range'])
    expect(await rules({ date: BODY.date })).toContain('cardId:required')
    // 클라이언트가 초기 상태나 버전을 정할 수 없다
    expect(await rules({ ...BODY, status: 'COMPLETED' })).toEqual(['_body:unknown_field'])
    expect(await rules({ ...BODY, version: 9 })).toEqual(['_body:unknown_field'])
    expect(recordsOf(table)).toEqual([])
  })

  it('저장 동의가 없으면 403이고 기록을 만들지 않는다', async () => {
    const { table, handler } = setup()
    seedMeta(table, {}, false)
    const r = await handler(post(BODY))
    expect(r.statusCode).toBe(403)
    expect(json(r).error).toEqual({ code: 'CONSENT_REQUIRED', missing: ['storage'] })
    expect(recordsOf(table)).toEqual([])
  })

  it('Content-Type을 검사한다', async () => {
    const { handler } = setup()
    expect((await handler(post(BODY, {}))).statusCode).toBe(415)
  })

  it('생성 가능한 종류 목록에 mission이 있고 goal은 없다', () => {
    expect(ENABLED_CREATE_KINDS).toContain('mission')
    expect(ENABLED_CREATE_KINDS).not.toContain('goal')
  })
})
