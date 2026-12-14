import { describe, expect, it, vi } from 'vitest'
import { isPurposeAllowed } from '../../shared/memberConsent'
import type { ConsentPolicy } from '../../shared/memberConsent'
import { InMemoryRecordStore, InMemoryTable } from '../../src/member/inMemoryRecordStore'
import type { Item } from '../../src/member/inMemoryRecordStore'
import { putConsent } from '../../src/member/routes/consent'
import type { ConsentRouteDeps } from '../../src/member/routes/consent'

// Requirements 3.5, 13.1~13.8 / design 3.5, 6.2 / D-15

const ctx = { userId: 'sub-1' }
const T1 = '2026-03-01T00:00:00.000Z'
const POLICY: ConsentPolicy = { minimumTextVersion: { storage: '2', analysis: '3' } }

function setup(extra: Partial<ConsentRouteDeps> = {}) {
  const table = new InMemoryTable()
  const store = new InMemoryRecordStore(table)
  let n = 0
  const deps: ConsentRouteDeps = { store, policy: POLICY, now: () => new Date(Date.parse(T1) + n++ * 1000).toISOString(), ...extra }
  return { table, store, deps }
}

const JSON_HEADERS = { 'content-type': 'application/json' }
const call = (deps: ConsentRouteDeps, pathKind: string, body: unknown, headers: Record<string, string> = JSON_HEADERS) =>
  putConsent(deps, ctx, { pathKind, headers, body: typeof body === 'string' ? body : JSON.stringify(body) })
const json = (r: { body: string }) => JSON.parse(r.body)
const metaOf = (table: InMemoryTable) => table.dump().find((i) => i.sk === 'META') as Item | undefined
const historyCount = (table: InMemoryTable) => table.dump().filter((i) => i.sk.startsWith('CONSENT#')).length
const codeOf = (r: { body: string }) => json(r).error.code

describe('PUT /me/consent/{kind} 검증', () => {
  it('kind가 storage, analysis가 아니면 400이고 아무것도 쓰지 않는다', async () => {
    const { table, deps } = setup()
    for (const kind of ['mission', 'all', 'Storage', '', undefined as unknown as string]) {
      const r = await call(deps, kind, { granted: true, textVersion: '2' })
      expect(r.statusCode).toBe(400)
      expect(json(r).error).toEqual({ code: 'VALIDATION_FAILED', violations: [{ field: 'kind', rule: 'invalid_format' }] })
    }
    expect(table.dump()).toEqual([])
  })

  it('Content-Type, JSON 형식을 검사한다', async () => {
    const { deps } = setup()
    expect((await call(deps, 'storage', {}, {})).statusCode).toBe(415)
    expect(codeOf(await call(deps, 'storage', '{bad'))).toBe('INVALID_JSON')
  })

  it('필수, 타입, 알 수 없는 필드를 거부한다', async () => {
    const { table, deps } = setup()
    const rules = async (body: unknown, kind = 'storage') =>
      json(await call(deps, kind, body)).error.violations.map((v: { field: string; rule: string }) => `${v.field}:${v.rule}`)
    expect(await rules([])).toEqual(['_body:type'])
    expect(await rules({})).toEqual(['granted:required'])
    expect(await rules({ granted: 'yes' })).toEqual(['granted:type'])
    expect(await rules({ granted: true })).toEqual(['textVersion:required'])
    expect(await rules({ granted: true, textVersion: 2 })).toEqual(['textVersion:type'])
    expect(await rules({ granted: true, textVersion: 'v2' })).toEqual(['textVersion:invalid_format'])
    expect(await rules({ granted: true, textVersion: '2', userId: 'sub-2' })).toEqual(['_body:unknown_field'])
    expect(await rules({ granted: false })).toEqual(['existingRecords:required'])
    expect(await rules({ granted: false, existingRecords: 'ALL' })).toEqual(['existingRecords:invalid_format'])
    expect(await rules({ granted: false, existingRecords: 1 })).toEqual(['existingRecords:type'])
    expect(table.dump()).toEqual([])
  })

  it('existingRecords는 저장 철회에서만 받는다', async () => {
    const { table, deps } = setup()
    const a = await call(deps, 'storage', { granted: true, textVersion: '2', existingRecords: 'DELETE' })
    expect(json(a).error.violations).toEqual([{ field: 'existingRecords', rule: 'unknown_field' }])
    const b = await call(deps, 'analysis', { granted: false, existingRecords: 'DELETE' })
    expect(b.statusCode).toBe(400)
    expect(table.dump()).toEqual([])
  })

  it('analysis 철회는 existingRecords 없이 받는다', async () => {
    const { deps } = setup()
    expect((await call(deps, 'analysis', { granted: false })).statusCode).toBe(200)
  })

  it('요구 버전보다 낮은 문구에 대한 동의는 409 CONSENT_VERSION_MISMATCH이고 쓰지 않는다', async () => {
    const { table, deps } = setup()
    const r = await call(deps, 'storage', { granted: true, textVersion: '1' })
    expect(r.statusCode).toBe(409)
    expect(codeOf(r)).toBe('CONSENT_VERSION_MISMATCH')
    expect(table.dump()).toEqual([])
  })
})

describe('PUT /me/consent/{kind} 동작', () => {
  it('첫 저장 동의는 200과 갱신된 동의 상태를 돌려주고 META와 이력을 만든다', async () => {
    const { table, deps } = setup()
    const r = await call(deps, 'storage', { granted: true, textVersion: '2' })
    expect(r.statusCode).toBe(200)
    expect(r.headers['Cache-Control']).toBe('no-store')
    expect(json(r)).toEqual({
      consent: {
        storage: { granted: true, textVersion: '2', changedAt: T1 },
        analysis: { granted: false, textVersion: null, changedAt: null },
        rev: 1,
      },
      changed: true,
    })
    expect(metaOf(table)).toBeDefined()
    expect(historyCount(table)).toBe(1)
  })

  it('같은 요청을 반복하면 변경 없이 200이다', async () => {
    const { table, deps } = setup()
    await call(deps, 'storage', { granted: true, textVersion: '2' })
    const r = await call(deps, 'storage', { granted: true, textVersion: '2' })
    expect(r.statusCode).toBe(200)
    expect(json(r).changed).toBe(false)
    expect(historyCount(table)).toBe(1)
  })

  it('META가 없을 때 철회는 계정을 만들지 않고 200 변경 없음이다', async () => {
    const { table, deps } = setup()
    const r = await call(deps, 'storage', { granted: false, existingRecords: 'KEEP' })
    expect(r.statusCode).toBe(200)
    expect(json(r).changed).toBe(false)
    expect(table.dump()).toEqual([])
  })

  it('KEEP 철회는 purge와 작업을 만들지 않고 기록을 개인화 입력에서만 제외한다', async () => {
    const onPurgeQueued = vi.fn()
    const { table, deps } = setup({ onPurgeQueued })
    await call(deps, 'storage', { granted: true, textVersion: '2' })
    await call(deps, 'analysis', { granted: true, textVersion: '3' })
    const record = { pk: 'U#sub-1', sk: 'MISSION#2026-03-01#x', kept: true }
    table.seed(record as Item)

    const r = await call(deps, 'storage', { granted: false, existingRecords: 'KEEP' })
    expect(r.statusCode).toBe(200)
    const body = json(r)
    expect(body).not.toHaveProperty('job')
    expect(body.changed).toBe(true)
    expect(body.consent.storage).toMatchObject({ granted: false })
    expect(isPurposeAllowed(body.consent, 'STORE_RECORD', POLICY)).toBe(false)
    expect(isPurposeAllowed(body.consent, 'RULE_PERSONALIZATION', POLICY)).toBe(false)
    expect(isPurposeAllowed(body.consent, 'AI_ANALYSIS', POLICY)).toBe(false)
    expect(metaOf(table)?.purges).toEqual({})
    expect(table.dump().some((i) => i.sk.startsWith('PENDING'))).toBe(false)
    expect(table.dump()).toContainEqual(record)
    expect(onPurgeQueued).not.toHaveBeenCalled()
  })

  it('저장 철회는 분석 동의 값을 바꾸지 않는다 (D-15)', async () => {
    const { deps } = setup()
    await call(deps, 'storage', { granted: true, textVersion: '2' })
    const granted = await call(deps, 'analysis', { granted: true, textVersion: '3' })
    const analysisBefore = json(granted).consent.analysis
    const r = await call(deps, 'storage', { granted: false, existingRecords: 'KEEP' })
    expect(json(r).consent.analysis).toEqual(analysisBefore)
    expect(json(r).consent.analysis.granted).toBe(true)
  })

  it('분석 철회는 저장 동의를 바꾸지 않는다 (요구사항 13.7)', async () => {
    const { deps } = setup()
    await call(deps, 'storage', { granted: true, textVersion: '2' })
    await call(deps, 'analysis', { granted: true, textVersion: '3' })
    const r = await call(deps, 'analysis', { granted: false })
    expect(json(r).consent.storage).toMatchObject({ granted: true, textVersion: '2' })
    expect(json(r).consent.analysis.granted).toBe(false)
    expect(isPurposeAllowed(json(r).consent, 'RULE_PERSONALIZATION', POLICY)).toBe(true)
    expect(isPurposeAllowed(json(r).consent, 'AI_ANALYSIS', POLICY)).toBe(false)
  })

  it('DELETE 철회는 202와 job을 돌려주고 깨우기 훅을 호출한다', async () => {
    const onPurgeQueued = vi.fn().mockResolvedValue(undefined)
    const { table, deps } = setup({ onPurgeQueued })
    await call(deps, 'storage', { granted: true, textVersion: '2' })
    const r = await call(deps, 'storage', { granted: false, existingRecords: 'DELETE' })
    expect(r.statusCode).toBe(202)
    const body = json(r)
    expect(body.job).toMatchObject({
      type: 'PURGE',
      status: 'QUEUED',
      requestedAt: body.consent.storage.changedAt,
      cutoff: body.consent.storage.changedAt,
      scope: { kind: 'all', from: null, to: null },
    })
    expect(Object.keys(metaOf(table)?.purges as object)).toHaveLength(1)
    expect(onPurgeQueued).toHaveBeenCalledTimes(1)
    expect(onPurgeQueued.mock.calls[0][0].id).toBe(body.job.id)
  })

  it('깨우기 훅이 실패해도 응답은 202다', async () => {
    const { deps } = setup({ onPurgeQueued: () => Promise.reject(new Error('boom')) })
    await call(deps, 'storage', { granted: true, textVersion: '2' })
    const r = await call(deps, 'storage', { granted: false, existingRecords: 'DELETE' })
    expect(r.statusCode).toBe(202)
  })

  it('삭제 진행 중인 계정은 409 ACCOUNT_DELETING이다', async () => {
    const { table, deps } = setup()
    await call(deps, 'storage', { granted: true, textVersion: '2' })
    const current = metaOf(table) as Item
    table.seed({ ...current, state: 'DELETING' })
    const r = await call(deps, 'analysis', { granted: true, textVersion: '3' })
    expect(r.statusCode).toBe(409)
    expect(codeOf(r)).toBe('ACCOUNT_DELETING')
  })

  it('TOMB가 있으면 401이고 다른 사용자의 데이터는 건드리지 않는다', async () => {
    const { table, deps } = setup()
    table.seed({ pk: 'U#sub-1', sk: 'TOMB' } as Item)
    const r = await call(deps, 'storage', { granted: true, textVersion: '2' })
    expect(r.statusCode).toBe(401)
    expect(table.dump().filter((i) => i.pk !== 'U#sub-1')).toEqual([])
  })

  it('오류 응답에 사용자 식별자를 담지 않는다', async () => {
    const { deps } = setup()
    const r = await call(deps, 'storage', { granted: 'x' })
    expect(r.body).not.toContain('sub-1')
  })
})
