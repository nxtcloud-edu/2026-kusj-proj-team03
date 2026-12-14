import { describe, expect, it } from 'vitest'
import {
  ACTIVE_GUARD,
  DELETE_BEGIN_GUARD,
  FINALIZE_GUARD,
  FIRST_CONSENT_GUARD,
  activePredicate,
  allowedStorageVersions,
  consentStateOf,
  consentUpdateGuard,
  consentUpdatePredicate,
  deleteBeginPredicate,
  finalizeMetaPredicate,
  isAccountBlocked,
  purgeBeginGuard,
  purgeBeginPredicate,
  resolveAccountState,
  writeGuard,
  writePredicate,
} from '../../src/member/accountState'
import { buildDeletingMetaItem, buildMetaItem, buildTombItem } from '../../src/member/items'
import type { Item } from '../../src/member/inMemoryRecordStore'

const SUB = 'user-1'
const NOW = '2026-06-01T00:00:00.000Z'

const active = (over: Partial<Item> = {}): Item => ({ ...buildMetaItem(SUB, NOW), ...over }) as Item
const consented = (version: string, over: Partial<Item> = {}): Item =>
  active({ storage: { granted: true, textVersion: version, changedAt: NOW }, ...over })
const deleting = (): Item => buildDeletingMetaItem(SUB, NOW, 'job-1') as Item
const tomb = (): Item => buildTombItem(SUB, NOW, 1) as Item

describe('resolveAccountState', () => {
  it('판정: META 없음, ACTIVE, DELETING, TOMB', () => {
    expect(resolveAccountState(undefined, undefined)).toBe('NONE')
    expect(resolveAccountState(active(), undefined)).toBe('ACTIVE')
    expect(resolveAccountState(deleting(), undefined)).toBe('DELETING')
    expect(resolveAccountState(undefined, tomb())).toBe('TOMB')
  })

  it('TOMB와 META가 함께 있으면 TOMB, 알 수 없는 state는 DELETING (차단 쪽)', () => {
    expect(resolveAccountState(active(), tomb())).toBe('TOMB')
    expect(resolveAccountState(active({ state: 'WEIRD' }), undefined)).toBe('DELETING')
  })

  it('TOMB만 차단한다', () => {
    expect(['NONE', 'ACTIVE', 'DELETING', 'TOMB'].map((s) => isAccountBlocked(s as never))).toEqual([false, false, false, true])
  })
})

describe('consentStateOf', () => {
  it('META가 없으면 동의 없음이다 (2.4)', () => {
    expect(consentStateOf(undefined)).toEqual({
      storage: { granted: false, textVersion: null, changedAt: null },
      analysis: { granted: false, textVersion: null, changedAt: null },
      rev: 0,
    })
  })

  it('두 호출이 같은 객체를 공유하지 않고 입력을 바꾸지 않는다', () => {
    const a = consentStateOf(undefined)
    a.storage.granted = true
    expect(consentStateOf(undefined).storage.granted).toBe(false)
    const meta = consented('2')
    const snapshot = structuredClone(meta)
    expect(consentStateOf(meta).storage).toEqual({ granted: true, textVersion: '2', changedAt: NOW })
    expect(meta).toEqual(snapshot)
  })

  it('형식이 깨진 필드는 동의 없음으로 읽는다', () => {
    const s = consentStateOf(active({ storage: 'x', analysis: { granted: 'yes' }, rev: 'a' }))
    expect(s.storage.granted).toBe(false)
    expect(s.analysis.granted).toBe(false)
    expect(s.rev).toBe(0)
  })
})

describe('allowedStorageVersions', () => {
  it('최소 버전 이상인 알려진 버전만 펼친다 (숫자 비교)', () => {
    const policy = { minimumTextVersion: { storage: '2', analysis: '1' } }
    expect(allowedStorageVersions(policy, ['1', '2', '10', '2.1', 'x'])).toEqual(['2', '10', '2.1'])
  })
})

describe('DynamoDB 표현식', () => {
  it('WRITE_GUARD는 예약어를 별칭으로 쓰고 IN 목록을 값으로 넣는다', () => {
    const g = writeGuard(['2', '3'])
    expect(g.ConditionExpression).toBe(
      'attribute_exists(sk) AND #state = :ACTIVE AND #storage.#granted = :true AND #storage.#textVersion IN (:v0, :v1)',
    )
    expect(g.ExpressionAttributeNames).toEqual({
      '#state': 'state',
      '#storage': 'storage',
      '#granted': 'granted',
      '#textVersion': 'textVersion',
    })
    expect(g.ExpressionAttributeValues).toEqual({ ':ACTIVE': 'ACTIVE', ':true': true, ':v0': '2', ':v1': '3' })
  })

  it('WRITE_GUARD는 허용 버전이 없으면 던진다', () => {
    expect(() => writeGuard([])).toThrow()
  })

  it('표현식의 모든 자리표시자가 이름과 값에 정의되어 있다', () => {
    const all = [
      writeGuard(['1']),
      ACTIVE_GUARD,
      consentUpdateGuard(3),
      purgeBeginGuard('all:*:*', 5),
      DELETE_BEGIN_GUARD,
      FINALIZE_GUARD.meta,
    ]
    for (const g of all) {
      const values = (g as { ExpressionAttributeValues?: Record<string, unknown> }).ExpressionAttributeValues ?? {}
      for (const n of g.ConditionExpression.match(/#\w+/g) ?? []) expect(g.ExpressionAttributeNames).toHaveProperty([n])
      for (const v of g.ConditionExpression.match(/:\w+/g) ?? []) expect(values).toHaveProperty([v])
      for (const n of Object.keys(g.ExpressionAttributeNames)) expect(g.ConditionExpression).toContain(n)
    }
  })

  it('PURGE_BEGIN_GUARD는 scopeKey를 값이 아닌 이름 별칭으로 넣는다', () => {
    const g = purgeBeginGuard('mission:2026-01-01:*', 5)
    expect(g.ExpressionAttributeNames['#scopeKey']).toBe('mission:2026-01-01:*')
    expect(g.ExpressionAttributeValues).toEqual({ ':ACTIVE': 'ACTIVE', ':max': 5 })
  })

  it('FIRST_CONSENT_GUARD와 FINALIZE_GUARD의 TOMB 조건은 덮어쓰기를 막는다', () => {
    expect(FIRST_CONSENT_GUARD.meta.ConditionExpression).toBe('attribute_not_exists(sk)')
    expect(FIRST_CONSENT_GUARD.tomb.ConditionExpression).toBe('attribute_not_exists(sk)')
    expect(FINALIZE_GUARD.tomb.ConditionExpression).toBe('attribute_not_exists(sk)')
  })
})

describe('메모리 조건 (표현식과 같은 의미)', () => {
  const v = ['2', '3']
  const purgeMeta = (n: number): Item => active({ purges: Object.fromEntries(Array.from({ length: n }, (_, i) => [`k${i}`, {}])) })

  it('WRITE_GUARD', () => {
    const p = writePredicate(v)
    expect(p(undefined)).toBe(false)
    expect(p(active())).toBe(false)
    expect(p(consented('1'))).toBe(false)
    expect(p(consented('2'))).toBe(true)
    expect(p(consented('3'))).toBe(true)
    expect(p(consented('2', { state: 'DELETING' }))).toBe(false)
    expect(p(active({ storage: { granted: false, textVersion: '2' } }))).toBe(false)
  })

  it('ACTIVE_GUARD', () => {
    expect(activePredicate(undefined)).toBe(false)
    expect(activePredicate(active())).toBe(true)
    expect(activePredicate(deleting())).toBe(false)
  })

  it('CONSENT_UPDATE_GUARD', () => {
    const p = consentUpdatePredicate(0)
    expect(p(active())).toBe(true)
    expect(p(active({ rev: 1 }))).toBe(false)
    expect(p(deleting())).toBe(false)
    expect(p(undefined)).toBe(false)
  })

  it('PURGE_BEGIN_GUARD: 한도와 같은 범위 중복', () => {
    const p = purgeBeginPredicate('k9', 5)
    expect(p(purgeMeta(4))).toBe(true)
    expect(p(purgeMeta(5))).toBe(false)
    expect(purgeBeginPredicate('k0', 5)(purgeMeta(1))).toBe(false)
    expect(p(deleting())).toBe(false)
    expect(p(undefined)).toBe(false)
    expect(p(active({ purges: undefined }))).toBe(false)
  })

  it('DELETE_BEGIN_GUARD: META 없음도 통과', () => {
    expect(deleteBeginPredicate(undefined)).toBe(true)
    expect(deleteBeginPredicate(active())).toBe(true)
    expect(deleteBeginPredicate(deleting())).toBe(true)
    expect(deleteBeginPredicate(active({ state: 'WEIRD' }))).toBe(false)
  })

  it('FINALIZE_GUARD의 META 조건', () => {
    expect(finalizeMetaPredicate(deleting())).toBe(true)
    expect(finalizeMetaPredicate(active())).toBe(false)
    expect(finalizeMetaPredicate(undefined)).toBe(false)
  })
})
