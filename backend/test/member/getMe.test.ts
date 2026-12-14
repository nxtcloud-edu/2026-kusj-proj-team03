import { describe, expect, it } from 'vitest'
import type { ConsentPolicy } from '../../shared/memberConsent'
import { InMemoryRecordStore, InMemoryTable } from '../../src/member/inMemoryRecordStore'
import type { Item } from '../../src/member/inMemoryRecordStore'
import { buildDeletingMetaItem, buildMetaItem, buildTombItem } from '../../src/member/items'
import { getMe } from '../../src/member/routes/me'

// Requirements 2.4, 3.1, 14.10 / design 6.2

const SUB = 'sub-1'
const ctx = { userId: SUB }
const T0 = '2026-03-01T00:00:00.000Z'
const POLICY: ConsentPolicy = { minimumTextVersion: { storage: '2', analysis: '3' } }

function setup() {
  const table = new InMemoryTable()
  return { table, store: new InMemoryRecordStore(table), deps: { table, policy: POLICY } }
}
const json = (r: { body: string }) => JSON.parse(r.body)

describe('GET /me', () => {
  it('META가 없으면 두 동의 없음의 ACTIVE로 응답하고 아무것도 만들지 않는다', async () => {
    const { table, deps } = setup()
    const res = await getMe(deps, ctx)
    expect(res.statusCode).toBe(200)
    expect(res.headers['Cache-Control']).toBe('no-store')
    expect(json(res)).toEqual({
      account: { state: 'ACTIVE' },
      consent: {
        storage: { granted: false, textVersion: null, changedAt: null },
        analysis: { granted: false, textVersion: null, changedAt: null },
        rev: 0,
      },
      requiredTextVersion: { storage: '2', analysis: '3' },
      activePurges: [],
    })
    expect(table.dump()).toEqual([])
    expect(table.calls.transactWrite + table.calls.singleWrite).toBe(0)
  })

  it('동의 후에는 동의 요약과 요구 문구 버전을 돌려주고 읽기만 한다', async () => {
    const { table, store, deps } = setup()
    await store.setConsent(ctx, { kind: 'storage', granted: true, textVersion: '2' }, T0)
    const before = table.dump()
    const res = await getMe(deps, ctx)
    expect(json(res).consent).toEqual({
      storage: { granted: true, textVersion: '2', changedAt: T0 },
      analysis: { granted: false, textVersion: null, changedAt: null },
      rev: 1,
    })
    expect(json(res).requiredTextVersion).toEqual({ storage: '2', analysis: '3' })
    expect(json(res)).not.toHaveProperty('consentHistory')
    expect(table.dump()).toEqual(before)
  })

  it('activePurges는 jobId, kind, from, to, requestedAt만 담고 cutoff는 내보내지 않는다', async () => {
    const { table, store, deps } = setup()
    await store.setConsent(ctx, { kind: 'storage', granted: true, textVersion: '2' }, T0)
    const current = table.dump().find((i) => i.sk === 'META') as Item
    table.seed({
      ...current,
      purges: {
        'mission:*:*': { jobId: 'b', kind: 'mission', from: null, to: null, cutoff: T0, requestedAt: '2026-03-02T00:00:00.000Z' },
        'all:2026-01-01:2026-01-31': {
          jobId: 'a',
          kind: 'all',
          from: '2026-01-01',
          to: '2026-01-31',
          cutoff: T0,
          requestedAt: '2026-03-01T00:00:00.000Z',
        },
      },
    })
    const body = json(await getMe(deps, ctx))
    expect(body.activePurges).toEqual([
      { jobId: 'a', kind: 'all', from: '2026-01-01', to: '2026-01-31', requestedAt: '2026-03-01T00:00:00.000Z' },
      { jobId: 'b', kind: 'mission', from: null, to: null, requestedAt: '2026-03-02T00:00:00.000Z' },
    ])
  })

  it('DELETING이면 409 ACCOUNT_DELETING', async () => {
    const { table, deps } = setup()
    table.seed(buildDeletingMetaItem(SUB, T0, 'job1') as unknown as Item)
    const res = await getMe(deps, ctx)
    expect(res.statusCode).toBe(409)
    expect(json(res)).toEqual({ error: { code: 'ACCOUNT_DELETING' } })
  })

  it('TOMB이면 401 UNAUTHORIZED', async () => {
    const { table, deps } = setup()
    table.seed(buildTombItem(SUB, T0, 1_900_000_000) as unknown as Item)
    const res = await getMe(deps, ctx)
    expect(res.statusCode).toBe(401)
    expect(json(res).error.code).toBe('UNAUTHORIZED')
  })

  it('다른 사용자의 항목은 보이지 않는다', async () => {
    const { table, deps } = setup()
    table.seed({ ...buildMetaItem('other', T0), rev: 9 } as unknown as Item)
    expect(json(await getMe(deps, ctx)).consent.rev).toBe(0)
  })

  describe('?include=consentHistory', () => {
    it('최근 50건을 최신순으로 돌려준다', async () => {
      const { table, store, deps } = setup()
      for (let i = 0; i < 55; i++) {
        const at = new Date(Date.UTC(2026, 2, 1, 0, 0, i)).toISOString()
        await store.setConsent(ctx, { kind: 'analysis', granted: i % 2 === 0, textVersion: '3' }, at)
      }
      const res = await getMe(deps, ctx, { include: 'consentHistory' })
      const history = json(res).consentHistory as Array<{ changedAt: string }>
      expect(history).toHaveLength(50)
      expect(history[0].changedAt).toBe(new Date(Date.UTC(2026, 2, 1, 0, 0, 54)).toISOString())
      expect(history[49].changedAt).toBe(new Date(Date.UTC(2026, 2, 1, 0, 0, 5)).toISOString())
      expect(Object.keys(history[0]).sort()).toEqual(['changedAt', 'granted', 'kind', 'textVersion'])
      expect(table.dump().filter((i) => i.sk.startsWith('CONSENT#'))).toHaveLength(55)
    })

    it('META가 없으면 빈 배열이고 Query를 하지 않는다', async () => {
      const { table, deps } = setup()
      expect(json(await getMe(deps, ctx, { include: 'consentHistory' })).consentHistory).toEqual([])
      expect(table.calls.query).toBe(0)
    })

    it('DELETING이면 이력도 주지 않고 409다', async () => {
      const { table, deps } = setup()
      table.seed(buildDeletingMetaItem(SUB, T0, 'job1') as unknown as Item)
      const res = await getMe(deps, ctx, { include: 'consentHistory' })
      expect(res.statusCode).toBe(409)
      expect(table.calls.query).toBe(0)
    })

    it('알 수 없는 include 값과 알 수 없는 쿼리는 400 VALIDATION_FAILED', async () => {
      const { deps } = setup()
      const a = await getMe(deps, ctx, { include: 'everything' })
      expect(a.statusCode).toBe(400)
      expect(json(a).error).toEqual({ code: 'VALIDATION_FAILED', violations: [{ field: 'include', rule: 'invalid_format' }] })
      const b = await getMe(deps, ctx, { limit: '5' })
      expect(json(b).error.violations).toEqual([{ field: 'limit', rule: 'unknown_field' }])
    })
  })
})
