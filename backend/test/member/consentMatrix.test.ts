import { describe, expect, it } from 'vitest'
import { isProcessAllowed } from '../../shared/memberConsent'
import type { ConsentPolicy, ConsentProcess, ConsentState } from '../../shared/memberConsent'
import { createLogger } from '../../src/log/logger'
import { createMeHandler } from '../../src/member/createMeHandler'
import type { MeEvent } from '../../src/member/createMeHandler'
import { InMemoryRecordStore, InMemoryTable } from '../../src/member/inMemoryRecordStore'
import type { Item } from '../../src/member/inMemoryRecordStore'
import { buildMetaItem } from '../../src/member/items'
import { createReaders } from '../../src/member/readers'
import type { RetentionPolicy } from '../../src/member/retention'

// Requirements 3.2, 3.4, 3.11, 13.8 / design 3.2
// 저장 동의와 AI 분석 동의는 서로 다른 동의이며, 처리마다 요건표대로만 허용된다.
// 핸들러(쓰기, 조회, 삭제), 리더(개인화), 순수 판정 함수 세 수준에서 같은 기대표를 단언한다.

const SUB = '11111111-2222-3333-4444-555555555555'
const ctx = { userId: SUB }
const NOW = '2026-03-01T00:00:00.000Z'
const T0 = Date.parse(NOW)
const POLICY: ConsentPolicy = { minimumTextVersion: { storage: '2', analysis: '3' } }
const RETENTION: RetentionPolicy = {
  archetype: { months: 12 },
  mission: { months: 6 },
  goal: { months: null },
  fortune: { months: 3 },
}
// 서버가 아는 저장 동의 문구 버전. '1'은 최소 버전(2) 미만의 구버전이다.
const STORE_OPTIONS = {
  consentPolicy: POLICY,
  knownStorageVersions: ['1', '2', '3'],
  retention: RETENTION,
  rand8: () => 'abcd1234',
}

type Grant = { granted: boolean; textVersion: string | null }
type Scenario = {
  name: string
  meta: { storage: Grant; analysis: Grant } | null
  store: boolean
  rule: boolean
  ai: boolean
}
const yes = (v: string): Grant => ({ granted: true, textVersion: v })
const no: Grant = { granted: false, textVersion: null }

const SCENARIOS: Scenario[] = [
  { name: '동의 없음(META 없음)', meta: null, store: false, rule: false, ai: false },
  { name: '저장만', meta: { storage: yes('2'), analysis: no }, store: true, rule: true, ai: false },
  { name: '저장+분석', meta: { storage: yes('2'), analysis: yes('3') }, store: true, rule: true, ai: true },
  { name: '분석만(저장 없음)', meta: { storage: no, analysis: yes('3') }, store: false, rule: false, ai: false },
  { name: '구버전 동의', meta: { storage: yes('1'), analysis: yes('1') }, store: false, rule: false, ai: false },
]

function setup(meta: Scenario['meta'] = null) {
  const table = new InMemoryTable()
  const store = new InMemoryRecordStore(table, STORE_OPTIONS)
  // 동의 이력 키가 시각이므로 요청마다 1ms씩 흐르게 한다
  let tick = 0
  const handler = createMeHandler({
    store,
    config: { tableName: 't' },
    logger: createLogger(() => {}, () => T0),
    now: () => T0 + tick++,
    policy: POLICY,
  })
  const readers = createReaders({ table, policy: POLICY, now: () => new Date(T0) })
  if (meta) seedMeta(table, meta)
  return { table, store, handler, readers }
}

function seedMeta(table: InMemoryTable, meta: NonNullable<Scenario['meta']>) {
  table.seed({
    ...buildMetaItem(SUB, NOW),
    storage: { ...meta.storage, changedAt: NOW },
    analysis: { ...meta.analysis, changedAt: NOW },
    rev: 1,
  } as unknown as Item)
}

function event(method: string, rawPath: string, body?: unknown, query?: Record<string, string>): MeEvent {
  return {
    rawPath,
    queryStringParameters: query ?? null,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    requestContext: {
      requestId: 'req-1',
      http: { method },
      authorizer: { jwt: { claims: { sub: SUB, token_use: 'access' } } },
    },
  }
}
const json = (r: { body: string }) => JSON.parse(r.body)
const records = (table: InMemoryTable) => table.dump().filter((i) => /^(ARCH|MSN|GOAL|FORT)#/.test(i.sk))

const WRITES: Array<[string, unknown]> = [
  ['archetype', { cardId: 3 }],
  ['fortune', { category: '연애운', cardId: 3 }],
  ['mission', { date: '2026-03-01', cardId: 5, category: 'study', difficulty: 'easy', origin: 'RULE' }],
]

const consentOf = async (handler: ReturnType<typeof setup>['handler']) => json(await handler(event('GET', '/me'))).consent as ConsentState

describe('동의 시나리오 × 처리 기대표', () => {
  for (const s of SCENARIOS) {
    describe(s.name, () => {
      it('STORE_RECORD: 모든 쓰기 경로가 저장 동의가 유효할 때만 성공한다', async () => {
        for (const [kind, body] of WRITES) {
          const { table, handler } = setup(s.meta)
          const r = await handler(event('POST', `/me/records/${kind}`, body))
          if (s.store) {
            expect(r.statusCode, kind).toBe(201)
            expect(records(table), kind).toHaveLength(1)
          } else {
            expect(r.statusCode, kind).toBe(403)
            expect(json(r).error, kind).toEqual({ code: 'CONSENT_REQUIRED', missing: ['storage'] })
            expect(records(table), kind).toHaveLength(0)
          }
        }
      })

      it('RULE_PERSONALIZATION, AI_ANALYSIS: 리더가 요건표대로 허용하고 거부 시 기록을 읽지 않는다', async () => {
        for (const [purpose, expected] of [
          ['RULE_PERSONALIZATION', s.rule],
          ['AI_ANALYSIS', s.ai],
        ] as const) {
          const { table, readers } = setup(s.meta)
          if (s.meta) {
            table.seed({ pk: `U#${SUB}`, sk: `FORT#${NOW}#abcd1234`, createdAt: NOW, category: '연애운', cardId: 3, viewedAt: NOW } as unknown as Item)
          }
          const r = await readers.listForPersonalization(ctx, purpose, {})
          expect(r.ok, purpose).toBe(expected)
          if (!r.ok) expect(table.calls.query, purpose).toBe(0)
        }
      })

      it('순수 판정 함수도 같은 표를 따른다. 조회, 내보내기, 삭제는 항상 허용된다', async () => {
        const { handler } = setup(s.meta)
        const state = await consentOf(handler)
        const expected: Record<ConsentProcess, boolean> = {
          STORE_RECORD: s.store,
          RULE_PERSONALIZATION: s.rule,
          AI_ANALYSIS: s.ai,
          READ: true,
          EXPORT: true,
          DELETE: true,
        }
        for (const [process, allowed] of Object.entries(expected)) {
          expect(isProcessAllowed(state, process as ConsentProcess, POLICY), process).toBe(allowed)
        }
      })

      it('조회와 삭제는 동의와 상관없이 가능하다', async () => {
        const { table, handler } = setup(s.meta)
        table.seed({ pk: `U#${SUB}`, sk: `ARCH#${NOW}#abcd1234`, createdAt: NOW, cardId: 3, achievedAt: NOW } as unknown as Item)
        const list = await handler(event('GET', '/me/records/archetype'))
        expect(list.statusCode).toBe(200)
        // META가 없는 계정은 기록이 있어도 비어 있는 것으로 본다 (readers.test.ts)
        expect(json(list).items).toHaveLength(s.meta ? 1 : 0)
        expect((await handler(event('GET', '/me/export'))).statusCode).toBe(200)
        const del = await handler(event('DELETE', `/me/records/archetype/${NOW}_abcd1234`))
        expect(del.statusCode).toBe(204)
        expect(records(table)).toHaveLength(s.meta ? 0 : 1)
      })
    })
  }

})

describe('PATCH (1.13 이후)', () => {
  it.todo('미션 PATCH가 저장 동의 없이 403 CONSENT_REQUIRED로 거부된다')
})

describe('회원가입과 로그인 자체는 동의가 아니다', () => {
  it('GET /me는 META 없이 두 동의 모두 false이고 아무것도 만들지 않는다', async () => {
    const { table, handler } = setup()
    const r = await handler(event('GET', '/me'))
    expect(r.statusCode).toBe(200)
    expect(json(r).consent.storage).toEqual({ granted: false, textVersion: null, changedAt: null })
    expect(json(r).consent.analysis).toEqual({ granted: false, textVersion: null, changedAt: null })
    expect(table.dump()).toEqual([])
    expect(table.calls.transactWrite + table.calls.singleWrite).toBe(0)
  })

  it('조회, 내보내기, 삭제 호출도 동의를 만들지 않는다', async () => {
    const { table, handler } = setup()
    await handler(event('GET', '/me/records/all'))
    await handler(event('GET', '/me/export'))
    await handler(event('DELETE', `/me/records/archetype/${NOW}_abcd1234`))
    const consent = await consentOf(handler)
    expect(consent.storage.granted).toBe(false)
    expect(consent.analysis.granted).toBe(false)
    expect(table.dump().filter((i) => i.sk === 'META' || i.sk.startsWith('CONSENT#'))).toEqual([])
  })
})

describe('한 동의의 상태가 다른 동의를 바꾸지 않는다', () => {
  const put = (handler: ReturnType<typeof setup>['handler'], kind: string, body: unknown) =>
    handler(event('PUT', `/me/consent/${kind}`, body))

  it('분석 동의만 하면 저장 동의는 false로 남고 AI 분석은 허용되지 않는다', async () => {
    const { handler, readers } = setup()
    expect((await put(handler, 'analysis', { granted: true, textVersion: '3' })).statusCode).toBe(200)
    const state = await consentOf(handler)
    expect(state.storage.granted).toBe(false)
    expect(isProcessAllowed(state, 'AI_ANALYSIS', POLICY)).toBe(false)
    expect(isProcessAllowed(state, 'STORE_RECORD', POLICY)).toBe(false)
    expect((await readers.listForPersonalization(ctx, 'AI_ANALYSIS', {})).ok).toBe(false)
    expect((await handler(event('POST', '/me/records/archetype', { cardId: 1 }))).statusCode).toBe(403)
  })

  it('저장 동의만 하면 분석 동의는 false로 남는다', async () => {
    const { handler } = setup()
    await put(handler, 'storage', { granted: true, textVersion: '2' })
    const state = await consentOf(handler)
    expect(state.storage.granted).toBe(true)
    expect(state.analysis).toEqual({ granted: false, textVersion: null, changedAt: null })
  })

  it('저장 철회(KEEP)는 분석 동의 값을 그대로 두고, 분석 철회는 저장 동의를 그대로 둔다', async () => {
    const { handler } = setup()
    await put(handler, 'storage', { granted: true, textVersion: '2' })
    await put(handler, 'analysis', { granted: true, textVersion: '3' })
    const before = await consentOf(handler)

    await put(handler, 'analysis', { granted: false })
    const afterAnalysis = await consentOf(handler)
    expect(afterAnalysis.storage).toEqual(before.storage)
    expect(afterAnalysis.analysis.granted).toBe(false)

    await put(handler, 'analysis', { granted: true, textVersion: '3' })
    await put(handler, 'storage', { granted: false, existingRecords: 'KEEP' })
    const afterStorage = await consentOf(handler)
    expect(afterStorage.storage.granted).toBe(false)
    expect(afterStorage.analysis.granted).toBe(true)
    expect(isProcessAllowed(afterStorage, 'AI_ANALYSIS', POLICY)).toBe(false)
  })
})

describe('저장 동의 철회: KEEP과 DELETE', () => {
  async function withRecord() {
    const s = setup({ storage: yes('2'), analysis: yes('3') })
    const created = await s.handler(event('POST', '/me/records/archetype', { cardId: 4 }))
    expect(created.statusCode).toBe(201)
    return s
  }

  it('KEEP: 기록은 남고 본인 조회는 되지만 개인화와 AI 분석 입력에서는 빠진다', async () => {
    const { table, handler, readers } = await withRecord()
    const r = await handler(event('PUT', '/me/consent/storage', { granted: false, existingRecords: 'KEEP' }))
    expect(r.statusCode).toBe(200)
    expect(json(r)).not.toHaveProperty('job')
    expect(records(table)).toHaveLength(1)
    expect(json(await handler(event('GET', '/me/records/archetype'))).items).toHaveLength(1)
    expect((await readers.listForPersonalization(ctx, 'RULE_PERSONALIZATION', {})).ok).toBe(false)
    expect((await readers.listForPersonalization(ctx, 'AI_ANALYSIS', {})).ok).toBe(false)
    expect((await handler(event('POST', '/me/records/archetype', { cardId: 5 }))).statusCode).toBe(403)
  })

  it('DELETE: 202와 작업이 만들어지고 기록은 조회에서 가려지며 분석 동의 값은 유지된다', async () => {
    const { table, handler } = await withRecord()
    const r = await handler(event('PUT', '/me/consent/storage', { granted: false, existingRecords: 'DELETE' }))
    expect(r.statusCode).toBe(202)
    expect(json(r).job).toMatchObject({ type: 'PURGE', status: 'QUEUED', scope: { kind: 'all', from: null, to: null } })
    expect(json(r).consent.analysis.granted).toBe(true)
    expect(table.dump().some((i) => i.pk === 'PENDING')).toBe(true)
    expect(json(await handler(event('GET', '/me/records/archetype'))).items).toHaveLength(0)
    expect((await handler(event('POST', '/me/records/archetype', { cardId: 5 }))).statusCode).toBe(403)
  })
})
