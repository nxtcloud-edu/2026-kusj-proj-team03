import { describe, expect, it } from 'vitest'
import type { ConsentPolicy } from '../../shared/memberConsent'
import { InMemoryTable } from '../../src/member/inMemoryRecordStore'
import type { Item, ItemKey } from '../../src/member/inMemoryRecordStore'
import { buildMetaItem, buildRecordItem, buildTombItem } from '../../src/member/items'
import { recordSk, userPk } from '../../src/member/keys'
import { createReaders, isHiddenByPurge, scopeToSkRange } from '../../src/member/readers'
import type { ReadTable } from '../../src/member/readers'

// Requirements 3.7, 3.8, 3.10, 13.8, 9.2, 12.11
const SUB = 'user-1'
const ctx = { userId: SUB }
const policy: ConsentPolicy = { minimumTextVersion: { storage: '1', analysis: '1' } }
const NOW = new Date('2026-06-01T00:00:00.000Z')
const NOW_SEC = Math.floor(NOW.getTime() / 1000)

const consent = (granted: boolean, textVersion: string | null = '1') => ({
  granted,
  textVersion: granted ? textVersion : textVersion,
  changedAt: '2026-01-01T00:00:00.000Z',
})

function metaWith(over: Record<string, unknown> = {}): Item {
  return { ...buildMetaItem(SUB, '2026-01-01T00:00:00.000Z'), ...over } as Item
}

function fortune(createdAt: string, expiresAt: number | null = null): Item {
  const sk = recordSk('fortune', createdAt, 'abcd1234')
  return buildRecordItem(SUB, sk, createdAt, { category: 'love', cardId: 3, viewedAt: createdAt } as never, expiresAt) as Item
}
function mission(date: string, createdAt: string): Item {
  const sk = recordSk('mission', { date, cardId: 1, category: 'study', difficulty: 'easy' } as never)
  return buildRecordItem(
    SUB,
    sk,
    createdAt,
    {
      date,
      cardId: 1,
      category: 'study',
      difficulty: 'easy',
      origin: 'MANUAL',
      status: 'PROPOSED',
      statusChangedAt: createdAt,
      version: 1,
    } as never,
    null,
  ) as Item
}

function setup(items: Item[]) {
  const table = new InMemoryTable()
  items.forEach((i) => table.seed(i))
  return { table, readers: createReaders({ table, policy, now: () => NOW }) }
}

describe('scopeToSkRange / isHiddenByPurge', () => {
  it('날짜 범위를 정렬 키 범위로 바꾼다', () => {
    const r = scopeToSkRange('fortune', '2026-03-01', '2026-03-31')
    expect('FORT#2026-03-01T00:00:00.000Z#aaaaaaaa' >= r.skFrom).toBe(true)
    expect('FORT#2026-03-31T23:59:59.999Z#ffffffff' <= r.skTo).toBe(true)
    expect('FORT#2026-04-01T00:00:00.000Z#aaaaaaaa' <= r.skTo).toBe(false)
    expect('FORT#2026-02-28T23:59:59.999Z#ffffffff' >= r.skFrom).toBe(false)
  })

  const sk = 'FORT#2026-03-10T00:00:00.000Z#aaaaaaaa'
  const base = { from: null, to: null, cutoff: '2026-03-20T00:00:00.000Z' }
  it('종류, 범위, cutoff를 모두 만족할 때만 숨긴다', () => {
    const at = '2026-03-10T00:00:00.000Z'
    expect(isHiddenByPurge({ a: { kind: 'all', ...base } }, 'fortune', sk, at)).toBe(true)
    expect(isHiddenByPurge({ a: { kind: 'fortune', ...base } }, 'fortune', sk, at)).toBe(true)
    expect(isHiddenByPurge({ a: { kind: 'mission', ...base } }, 'fortune', sk, at)).toBe(false)
    expect(isHiddenByPurge({ a: { kind: 'all', ...base, from: '2026-03-11' } }, 'fortune', sk, at)).toBe(false)
    expect(isHiddenByPurge({ a: { kind: 'all', ...base, to: '2026-03-10' } }, 'fortune', sk, at)).toBe(true)
    // cutoff 뒤에 만들어진 기록은 보인다
    expect(isHiddenByPurge({ a: { kind: 'all', ...base } }, 'fortune', sk, '2026-03-21T00:00:00.000Z')).toBe(false)
    expect(isHiddenByPurge({}, 'fortune', sk, at)).toBe(false)
  })
})

describe('listForOwner / getForOwner', () => {
  const old = fortune('2026-03-10T00:00:00.000Z')
  const fresh = fortune('2026-05-10T00:00:00.000Z')
  const expired = fortune('2026-02-01T00:00:00.000Z', NOW_SEC - 1)

  it('동의가 없어도 읽고, 만료된 항목은 제외하며 최신순이다', async () => {
    const { readers } = setup([metaWith(), old, fresh, expired])
    const r = await readers.listForOwner(ctx, { kind: 'fortune', limit: 10 })
    expect(r.items.map((i) => i.createdAt)).toEqual([fresh.createdAt, old.createdAt])
    expect(r.nextCursor).toBeNull()
  })

  it('활성 purge 범위 안이고 createdAt <= cutoff인 기록을 목록과 단건에서 숨긴다', async () => {
    const purges = { 'all:*:*': { jobId: 'j', kind: 'all', from: null, to: null, cutoff: '2026-04-01T00:00:00.000Z', requestedAt: 'x' } }
    const { readers } = setup([metaWith({ purges }), old, fresh])
    const r = await readers.listForOwner(ctx, { kind: 'fortune', limit: 10 })
    expect(r.items.map((i) => i.createdAt)).toEqual([fresh.createdAt])
    const hidden = await readers.getForOwner(ctx, 'fortune', old.sk.slice(5).replaceAll('#', '_'))
    expect(hidden.found).toBe(false)
    const shown = await readers.getForOwner(ctx, 'fortune', fresh.sk.slice(5).replaceAll('#', '_'))
    expect(shown.found).toBe(true)
  })

  it('숨겨진 항목이 많아도 limit만큼 채우고 커서로 이어진다', async () => {
    const purges = { 'fortune:*:*': { jobId: 'j', kind: 'fortune', from: null, to: '2026-03-31', cutoff: '2026-04-01T00:00:00.000Z', requestedAt: 'x' } }
    const hiddenOnes = [1, 2, 3, 4].map((d) => fortune(`2026-03-0${d}T00:00:00.000Z`))
    const shownOnes = [11, 12, 13].map((d) => fortune(`2026-05-${d}T00:00:00.000Z`))
    const { readers } = setup([metaWith({ purges }), ...hiddenOnes, ...shownOnes])
    const p1 = await readers.listForOwner(ctx, { kind: 'fortune', limit: 2 })
    expect(p1.items.map((i) => i.createdAt.slice(8, 10))).toEqual(['13', '12'])
    expect(p1.nextCursor).not.toBeNull()
    const p2 = await readers.listForOwner(ctx, { kind: 'fortune', limit: 2, cursor: p1.nextCursor })
    expect(p2.items.map((i) => i.createdAt.slice(8, 10))).toEqual(['11'])
    expect(p2.nextCursor).toBeNull()
  })

  it('from/to로 미션 날짜를 거르고 잘못된 커서는 거부한다', async () => {
    const { readers } = setup([metaWith(), mission('2026-05-01', '2026-05-01T01:00:00.000Z'), mission('2026-05-09', '2026-05-09T01:00:00.000Z')])
    const r = await readers.listForOwner(ctx, { kind: 'mission', from: '2026-05-05', to: '2026-05-31', limit: 10 })
    expect(r.items).toHaveLength(1)
    await expect(readers.listForOwner(ctx, { kind: 'mission', limit: 10, cursor: '%%%' })).rejects.toThrow('invalid cursor')
  })

  it('다른 사용자의 기록과 META 없는 계정은 비어 있다', async () => {
    const { readers } = setup([fortune('2026-05-10T00:00:00.000Z')])
    expect((await readers.listForOwner(ctx, { kind: 'all', limit: 10 })).items).toEqual([])
    expect((await readers.listForOwner({ userId: 'other' }, { kind: 'fortune', limit: 10 })).items).toEqual([])
  })

  it('kind=all은 모든 종류를 끝까지 돌려준다', async () => {
    const { readers } = setup([metaWith(), fortune('2026-05-10T00:00:00.000Z'), mission('2026-05-09', '2026-05-09T01:00:00.000Z')])
    const r = await readers.listForOwner(ctx, { kind: 'all', limit: 1 })
    expect(r.items.map((i) => i.kind)).toEqual(['fortune', 'mission'])
  })
})

describe('listForPersonalization: 동의 × 목적', () => {
  const rec1 = fortune('2026-05-10T00:00:00.000Z')
  type Case = { name: string; storage: boolean; analysis: boolean; rule: boolean; ai: boolean }
  const cases: Case[] = [
    { name: '동의 없음', storage: false, analysis: false, rule: false, ai: false },
    { name: '저장만', storage: true, analysis: false, rule: true, ai: false },
    { name: '저장+분석', storage: true, analysis: true, rule: true, ai: true },
    { name: '분석만', storage: false, analysis: true, rule: false, ai: false },
  ]
  const purposes = [
    ['RULE_PERSONALIZATION', 'rule'],
    ['AI_ANALYSIS', 'ai'],
  ] as const

  for (const c of cases) {
    for (const [purpose, flag] of purposes) {
      it(`${c.name} × ${purpose}`, async () => {
        const meta = metaWith({ storage: consent(c.storage), analysis: consent(c.analysis) })
        const { table, readers } = setup([meta, rec1])
        const r = await readers.listForPersonalization(ctx, purpose, {})
        expect(r.ok).toBe(c[flag])
        if (r.ok) {
          expect(table.calls.query).toBeGreaterThan(0)
          expect(r.items).toHaveLength(1)
          expect(r.verified.purpose).toBe(purpose)
        } else {
          // 동의가 부족하면 기록을 읽지 않는다
          expect(table.calls.query).toBe(0)
          expect(r.missing.length).toBeGreaterThan(0)
        }
      })
    }
  }

  it('부족한 동의 종류를 missing에 담는다', async () => {
    const { readers } = setup([metaWith({ storage: consent(true), analysis: consent(false) }), rec1])
    expect(await readers.listForPersonalization(ctx, 'AI_ANALYSIS', {})).toEqual({ ok: false, missing: ['analysis'] })
    const none = setup([metaWith(), rec1])
    expect(await none.readers.listForPersonalization(ctx, 'AI_ANALYSIS', {})).toEqual({ ok: false, missing: ['storage', 'analysis'] })
  })

  it('구버전 문구에 동의한 경우 거부하고 Query하지 않는다', async () => {
    const strict = new InMemoryTable()
    strict.seed(metaWith({ storage: consent(true, '1.0'), analysis: consent(true, '1.0') }))
    strict.seed(rec1)
    const readers = createReaders({ table: strict, policy: { minimumTextVersion: { storage: '2', analysis: '1' } }, now: () => NOW })
    expect(await readers.listForPersonalization(ctx, 'RULE_PERSONALIZATION', {})).toEqual({ ok: false, missing: ['storage'] })
    expect(strict.calls.query).toBe(0)
  })

  it('TOMB가 있거나 DELETING이거나 META가 없으면 거부하고 Query하지 않는다', async () => {
    const granted = { storage: consent(true), analysis: consent(true) }
    const tomb = setup([metaWith(granted), buildTombItem(SUB, '2026-05-01T00:00:00.000Z', 1) as Item, rec1])
    const deleting = setup([metaWith({ ...granted, state: 'DELETING' }), rec1])
    const nometa = setup([rec1])
    for (const s of [tomb, deleting, nometa]) {
      expect((await s.readers.listForPersonalization(ctx, 'RULE_PERSONALIZATION', {})).ok).toBe(false)
      expect(s.table.calls.query).toBe(0)
    }
  })

  it('META와 TOMB를 강한 일관성으로 읽는다', async () => {
    const inner = new InMemoryTable()
    inner.seed(metaWith({ storage: consent(true) }))
    const seen: Array<{ key: ItemKey; consistent: boolean | undefined }> = []
    const table: ReadTable = {
      getItem: (key, opts) => {
        seen.push({ key, consistent: opts?.consistentRead })
        return inner.getItem(key)
      },
      query: (p) => inner.query(p),
    }
    const readers = createReaders({ table, policy, now: () => NOW })
    await readers.listForPersonalization(ctx, 'RULE_PERSONALIZATION', {})
    expect(seen.map((s) => s.key.sk).sort()).toEqual(['META', 'TOMB'])
    expect(seen.every((s) => s.consistent === true && s.key.pk === userPk(SUB))).toBe(true)
  })

  it('저장 철회 후 KEEP 상태의 기록은 개인화 입력에서 제외된다', async () => {
    const { table, readers } = setup([metaWith({ storage: consent(false), analysis: consent(true) }), rec1])
    expect((await readers.listForPersonalization(ctx, 'AI_ANALYSIS', {})).ok).toBe(false)
    expect((await readers.listForPersonalization(ctx, 'RULE_PERSONALIZATION', {})).ok).toBe(false)
    expect(table.calls.query).toBe(0)
    // 본인 조회는 계속 가능
    const owner = await readers.listForOwner(ctx, { kind: 'fortune', limit: 10 })
    expect(owner.items).toHaveLength(1)
  })

  it('동의가 충분해도 만료와 purge 대상 기록, 종류 필터를 반영한다', async () => {
    const purges = { 'all:*:*': { jobId: 'j', kind: 'all', from: null, to: null, cutoff: '2026-03-31T00:00:00.000Z', requestedAt: 'x' } }
    const meta = metaWith({ storage: consent(true), analysis: consent(true), purges })
    const items = [
      fortune('2026-03-10T00:00:00.000Z'),
      fortune('2026-02-01T00:00:00.000Z', NOW_SEC - 5),
      fortune('2026-05-10T00:00:00.000Z'),
      mission('2026-05-09', '2026-05-09T01:00:00.000Z'),
    ]
    const { readers } = setup([meta, ...items])
    const all = await readers.listForPersonalization(ctx, 'AI_ANALYSIS', {})
    expect(all.ok && all.items.map((i) => i.kind).sort()).toEqual(['fortune', 'mission'])
    const onlyMission = await readers.listForPersonalization(ctx, 'RULE_PERSONALIZATION', { kinds: ['mission'] })
    expect(onlyMission.ok && onlyMission.items).toHaveLength(1)
  })
})
