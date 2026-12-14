import { describe, expect, it } from 'vitest'
import type { ConsentPolicy } from '../../shared/memberConsent'
import { createMeHandler } from '../../src/member/createMeHandler'
import type { MeEvent } from '../../src/member/createMeHandler'
import { InMemoryRecordStore, InMemoryTable } from '../../src/member/inMemoryRecordStore'
import type { Item } from '../../src/member/inMemoryRecordStore'
import { buildMetaItem, buildTombItem } from '../../src/member/items'
import { jobIdOf, userPk } from '../../src/member/keys'
import type { RetentionPolicy } from '../../src/member/retention'
import { createLogger } from '../../src/log/logger'

// Requirements 14.10, 14.11 / design 3.7.4 쓰기 경로 추적표, 3.7.5 / T-02
// 추적표의 모든 행 x { ACTIVE, DELETING, TOMB, META 없음 }을 스토어와 핸들러 양쪽에서 대조한다.
// 한계(V-M12): 여기의 스토어는 InMemory 모사이며, DynamoDB 조건 평가 자체는 각 스토어 테스트의 요청 모양 단언이 맡는다.

const SUB = '11111111-2222-3333-4444-555555555555'
const PK = userPk(SUB)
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
const STORE_OPTIONS = {
  consentPolicy: POLICY,
  knownStorageVersions: ['1', '2', '3'],
  retention: RETENTION,
  rand8: () => 'abcd1234',
}
const ID = `${NOW}_abcd1234`
const ARCH_SK = `ARCH#${NOW}#abcd1234`
const MISSION_BODY = { date: '2026-03-01', cardId: 5, category: 'study', difficulty: 'easy', origin: 'RULE' } as const
const DELETE_JOB_ID = jobIdOf(`ACCOUNT_DELETE#${SUB}`)

type State = 'ACTIVE' | 'DELETING' | 'TOMB' | 'NONE'
const STATES: State[] = ['ACTIVE', 'DELETING', 'TOMB', 'NONE']

const storageGranted = { granted: true, textVersion: '2', changedAt: NOW }

/** DELETING에도 저장 동의를 둔다. 막는 이유가 동의가 아니라 삭제 상태임을 보이기 위해서다. */
function seedState(table: InMemoryTable, state: State) {
  if (state === 'ACTIVE') {
    table.seed({ ...buildMetaItem(SUB, NOW), storage: storageGranted, rev: 1 } as unknown as Item)
  } else if (state === 'DELETING') {
    table.seed({ ...buildMetaItem(SUB, NOW, 'DELETING'), storage: storageGranted, rev: 1 } as unknown as Item)
  } else if (state === 'TOMB') {
    table.seed(buildTombItem(SUB, NOW, Math.floor(T0 / 1000) + 3600) as unknown as Item)
  }
  if (state !== 'NONE') table.seed({ pk: PK, sk: ARCH_SK, cardId: 3, achievedAt: NOW, createdAt: NOW } as unknown as Item)
}

function setup(state: State) {
  const table = new InMemoryTable()
  seedState(table, state)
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

function event(method: string, path: string, opts: { body?: unknown; query?: Record<string, string> } = {}): MeEvent {
  return {
    rawPath: path,
    queryStringParameters: opts.query ?? null,
    requestContext: {
      requestId: 'req-1',
      http: { method },
      authorizer: { jwt: { claims: { sub: SUB, token_use: 'access' } } },
    },
    headers: opts.body === undefined ? {} : { 'content-type': 'application/json' },
    ...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) }),
  }
}
const errorCode = (r: { body: string }) => JSON.parse(r.body).error.code as string

const records = (table: InMemoryTable) => table.dump().filter((i) => i.sk.startsWith('ARCH#') || i.sk.startsWith('MSN#'))
const metaOf = (table: InMemoryTable) => table.dump().find((i) => i.sk === 'META')
const pendingOf = (table: InMemoryTable) => table.dump().filter((i) => i.pk === 'PENDING')

type Refusal = 'ACCOUNT_DELETING' | 'UNAUTHORIZED' | 'CONSENT_REQUIRED'
type Expect = { ok: true } | { ok: false; reason: Refusal }
const OK: Expect = { ok: true }
const no = (reason: Refusal): Expect => ({ ok: false, reason })

const HTTP: Record<Refusal, number> = { ACCOUNT_DELETING: 409, UNAUTHORIZED: 401, CONSENT_REQUIRED: 403 }

describe('putRecord', () => {
  const expected: Record<State, Expect> = {
    ACTIVE: OK,
    DELETING: no('ACCOUNT_DELETING'),
    TOMB: no('UNAUTHORIZED'),
    NONE: no('CONSENT_REQUIRED'),
  }
  for (const state of STATES) {
    it(`${state}: 스토어와 핸들러가 표대로 응답하고, 막히면 아무것도 쓰지 않는다`, async () => {
      const s = setup(state)
      const before = s.table.dump()
      const r = await s.store.putRecord(ctx, { kind: 'mission', body: MISSION_BODY }, NOW)
      const e = expected[state]
      if (e.ok) expect(r).toMatchObject({ ok: true, created: true })
      else expect(r).toEqual({ ok: false, reason: e.reason })

      const h = setup(state)
      const res = await h.handler(event('POST', '/me/records/mission', { body: MISSION_BODY }))
      if (e.ok) expect(res.statusCode).toBe(201)
      else {
        expect(res.statusCode).toBe(HTTP[e.reason])
        expect(errorCode(res)).toBe(e.reason)
        expect(h.table.dump()).toEqual(before)
        expect(s.table.dump()).toEqual(before)
      }
    })
  }
})

describe('patchRecord', () => {
  // D-08(1.13) 해소 전이라 PATCH는 구현되어 있지 않다. 해소 뒤 위와 같은 4개 상태 행을 채운다.
  for (const state of STATES) it.todo(`${state}: patchRecord (1.13 HOLD D-08)`)
})

describe('deleteRecord', () => {
  const expected: Record<State, Expect> = { ACTIVE: OK, DELETING: no('ACCOUNT_DELETING'), TOMB: no('UNAUTHORIZED'), NONE: OK }
  for (const state of STATES) {
    it(`${state}: 스토어와 핸들러가 표대로 응답한다`, async () => {
      const s = setup(state)
      const before = s.table.dump()
      const r = await s.store.deleteRecord(ctx, 'archetype', ID)
      const e = expected[state]
      if (e.ok) expect(r).toEqual({ ok: true })
      else expect(r).toEqual({ ok: false, reason: e.reason })

      const h = setup(state)
      const res = await h.handler(event('DELETE', `/me/records/archetype/${ID}`))
      if (e.ok) {
        expect(res.statusCode).toBe(204)
        // ACTIVE만 기록이 지워지고, META가 없으면 아무것도 만들지 않는다
        expect(records(h.table)).toHaveLength(0)
        if (state === 'NONE') expect(h.table.dump()).toEqual([])
      } else {
        expect(res.statusCode).toBe(HTTP[e.reason])
        expect(errorCode(res)).toBe(e.reason)
        expect(h.table.dump()).toEqual(before)
        expect(s.table.dump()).toEqual(before)
      }
    })
  }
})

describe('beginPurge', () => {
  const expected: Record<State, Expect> = { ACTIVE: OK, DELETING: no('ACCOUNT_DELETING'), TOMB: no('UNAUTHORIZED'), NONE: OK }
  for (const state of STATES) {
    it(`${state}: 스토어와 핸들러가 표대로 응답한다`, async () => {
      const s = setup(state)
      const before = s.table.dump()
      const r = await s.store.beginPurge(ctx, { kind: 'archetype', from: null, to: null }, NOW)
      const e = expected[state]
      if (!e.ok) expect(r).toEqual({ ok: false, reason: e.reason })
      else if (state === 'NONE') expect(r).toEqual({ ok: true, job: null }) // 1.15: 쓰기 없음
      else expect(r).toMatchObject({ ok: true, job: { type: 'PURGE', status: 'QUEUED' } })

      const h = setup(state)
      const res = await h.handler(event('DELETE', '/me/records/archetype'))
      if (!e.ok) {
        expect(res.statusCode).toBe(HTTP[e.reason])
        expect(errorCode(res)).toBe(e.reason)
        expect(h.table.dump()).toEqual(before)
        expect(s.table.dump()).toEqual(before)
      } else if (state === 'NONE') {
        expect(res.statusCode).toBe(204)
        expect(h.table.dump()).toEqual([])
        expect(s.table.dump()).toEqual([])
      } else {
        expect(res.statusCode).toBe(202)
        expect(pendingOf(h.table)).toHaveLength(1)
      }
    })
  }
})

describe('setConsent 첫 동의 (META 없음 경로)', () => {
  const grant = { granted: true, textVersion: '2' }
  // META가 없는 상태(NONE, TOMB)가 첫 동의 경로다. ACTIVE, DELETING은 META가 있어 "이후" 경로로 간다.
  it('NONE: META와 이력을 만든다 (스토어, 핸들러)', async () => {
    const s = setup('NONE')
    expect(await s.store.setConsent(ctx, { kind: 'storage', ...grant }, NOW)).toMatchObject({ ok: true, changed: true })
    expect(metaOf(s.table)).toMatchObject({ state: 'ACTIVE', rev: 1 })

    const h = setup('NONE')
    expect((await h.handler(event('PUT', '/me/consent/storage', { body: grant }))).statusCode).toBe(200)
    expect(metaOf(h.table)).toMatchObject({ state: 'ACTIVE' })
  })

  it('NONE: 철회 요청은 아무것도 쓰지 않고 200이다', async () => {
    const withdraw = { granted: false, textVersion: '2', existingRecords: 'KEEP' as const }
    const s = setup('NONE')
    expect(await s.store.setConsent(ctx, { kind: 'storage', ...withdraw }, NOW)).toMatchObject({ ok: true, changed: false })
    expect(s.table.dump()).toEqual([])

    const h = setup('NONE')
    expect((await h.handler(event('PUT', '/me/consent/storage', { body: withdraw }))).statusCode).toBe(200)
    expect(h.table.dump()).toEqual([])
  })

  it('TOMB: META를 다시 만들지 못하고 401이다', async () => {
    const s = setup('TOMB')
    const before = s.table.dump()
    expect(await s.store.setConsent(ctx, { kind: 'storage', ...grant }, NOW)).toEqual({ ok: false, reason: 'UNAUTHORIZED' })
    expect(s.table.dump()).toEqual(before)

    const h = setup('TOMB')
    const res = await h.handler(event('PUT', '/me/consent/storage', { body: grant }))
    expect(res.statusCode).toBe(401)
    expect(errorCode(res)).toBe('UNAUTHORIZED')
    expect(h.table.dump()).toEqual(before)
    expect(metaOf(h.table)).toBeUndefined()
  })
})

describe('setConsent 이후 (META 있음 경로)', () => {
  const body = { granted: true, textVersion: '3' }
  it('ACTIVE: 분석 동의를 기록한다', async () => {
    const s = setup('ACTIVE')
    expect(await s.store.setConsent(ctx, { kind: 'analysis', ...body }, NOW)).toMatchObject({ ok: true, changed: true })
    const h = setup('ACTIVE')
    expect((await h.handler(event('PUT', '/me/consent/analysis', { body }))).statusCode).toBe(200)
  })

  it('DELETING: 409 ACCOUNT_DELETING이고 META와 이력을 바꾸지 않는다', async () => {
    const s = setup('DELETING')
    const before = s.table.dump()
    expect(await s.store.setConsent(ctx, { kind: 'analysis', ...body }, NOW)).toEqual({ ok: false, reason: 'ACCOUNT_DELETING' })
    expect(s.table.dump()).toEqual(before)

    const h = setup('DELETING')
    const res = await h.handler(event('PUT', '/me/consent/analysis', { body }))
    expect(res.statusCode).toBe(409)
    expect(errorCode(res)).toBe('ACCOUNT_DELETING')
    expect(h.table.dump()).toEqual(before)
  })

  it('DELETING: 저장 철회와 삭제 선택도 purge를 등록하지 못한다', async () => {
    const withdraw = { granted: false, textVersion: '2', existingRecords: 'DELETE' as const }
    const h = setup('DELETING')
    const before = h.table.dump()
    const res = await h.handler(event('PUT', '/me/consent/storage', { body: withdraw }))
    expect(res.statusCode).toBe(409)
    expect(errorCode(res)).toBe('ACCOUNT_DELETING')
    expect(h.table.dump()).toEqual(before)
    expect(pendingOf(h.table)).toHaveLength(0)
  })
})

describe('requestAccountDeletion', () => {
  it('ACTIVE: META를 DELETING으로 바꾸고 작업을 만든다', async () => {
    const s = setup('ACTIVE')
    expect(await s.store.requestAccountDeletion(ctx, NOW)).toMatchObject({ ok: true, job: { id: DELETE_JOB_ID, type: 'ACCOUNT_DELETE' } })
    expect(metaOf(s.table)).toMatchObject({ state: 'DELETING' })

    const h = setup('ACTIVE')
    expect((await h.handler(event('DELETE', '/me/account'))).statusCode).toBe(202)
    expect(pendingOf(h.table)).toHaveLength(1)
  })

  it('DELETING: 허용되는 유일한 회원 API이며 같은 작업을 돌려준다', async () => {
    const first = setup('DELETING')
    const a = await first.store.requestAccountDeletion(ctx, NOW)
    const b = await first.store.requestAccountDeletion(ctx, NOW)
    expect(a).toMatchObject({ ok: true })
    expect(b).toEqual(a)
    expect(pendingOf(first.table)).toHaveLength(1)

    const h = setup('DELETING')
    const r1 = await h.handler(event('DELETE', '/me/account'))
    const r2 = await h.handler(event('DELETE', '/me/account'))
    expect(r1.statusCode).toBe(202)
    expect(JSON.parse(r2.body).job.id).toBe(JSON.parse(r1.body).job.id)
    expect(pendingOf(h.table)).toHaveLength(1)
  })

  it('TOMB: 401이고 아무것도 쓰지 않는다', async () => {
    const s = setup('TOMB')
    const before = s.table.dump()
    expect(await s.store.requestAccountDeletion(ctx, NOW)).toEqual({ ok: false, reason: 'UNAUTHORIZED' })
    expect(s.table.dump()).toEqual(before)

    const h = setup('TOMB')
    const res = await h.handler(event('DELETE', '/me/account'))
    expect(res.statusCode).toBe(401)
    expect(h.table.dump()).toEqual(before)
  })

  it('NONE: 최소 DELETING META를 만들고 작업을 등록한다 (1.20)', async () => {
    const s = setup('NONE')
    expect(await s.store.requestAccountDeletion(ctx, NOW)).toMatchObject({ ok: true, job: { id: DELETE_JOB_ID } })
    expect(metaOf(s.table)).toMatchObject({ state: 'DELETING', deleteJobId: DELETE_JOB_ID, rev: 0 })
    expect(pendingOf(s.table)).toHaveLength(1)

    const h = setup('NONE')
    expect((await h.handler(event('DELETE', '/me/account'))).statusCode).toBe(202)
    expect(metaOf(h.table)).toMatchObject({ state: 'DELETING' })
  })
})

describe('DELETING 이후 어떤 쓰기 경로도 기록을 만들지 못한다', () => {
  it('차단된 쓰기를 모두 실행해도 테이블이 그대로다', async () => {
    const h = setup('DELETING')
    const before = h.table.dump()
    const calls: MeEvent[] = [
      event('POST', '/me/records/mission', { body: MISSION_BODY }),
      event('DELETE', `/me/records/archetype/${ID}`),
      event('DELETE', '/me/records/archetype'),
      event('PUT', '/me/consent/analysis', { body: { granted: true, textVersion: '3' } }),
    ]
    for (const c of calls) expect((await h.handler(c)).statusCode).toBe(409)
    expect(h.table.dump()).toEqual(before)
  })
})
