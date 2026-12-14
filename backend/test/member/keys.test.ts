import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import { RECORD_KINDS } from '../../shared/memberContract'
import type { RecordKind } from '../../shared/memberContract'
import { KIND_PREFIX } from '../../shared/memberRecords'
import {
  PENDING_PK,
  accountDeleteSk,
  consentSk,
  decodeCursor,
  encodeCursor,
  idToSk,
  kindOfSk,
  purgeSk,
  recordSk,
  skToId,
  userPk,
} from '../../src/member/keys'
import { buildConsentHistoryItem, buildDeletingMetaItem, buildMetaItem, buildPendingItem, buildRecordItem, buildTombItem } from '../../src/member/items'

const T = '2026-03-05T01:02:03.004Z'
const sampleSk: Record<RecordKind, string> = {
  archetype: recordSk('archetype', T, 'abcd0123'),
  fortune: recordSk('fortune', T, 'abcd0123'),
  goal: recordSk('goal', T, 'abcd0123'),
  mission: recordSk('mission', { date: '2026-03-05', cardId: 3, category: 'study', difficulty: 'easy' }),
}

describe('키 형식', () => {
  it('파티션 키는 U#<sub>이고 잘못된 sub는 거부한다', () => {
    expect(userPk('abc-123')).toBe('U#abc-123')
    for (const bad of ['', 'a#b', 'a b', '../x']) expect(() => userPk(bad)).toThrow()
  })

  it('sk 접두사는 KIND_PREFIX 표와 같다', () => {
    for (const k of RECORD_KINDS) expect(sampleSk[k].startsWith(KIND_PREFIX[k])).toBe(true)
    expect(sampleSk.mission).toBe('MSN#2026-03-05#3#study#easy')
    expect(consentSk(T, 'storage')).toBe(`CONSENT#${T}#storage`)
    expect(kindOfSk('META')).toBeNull()
    expect(kindOfSk('TOMB')).toBeNull()
    expect(kindOfSk(consentSk(T, 'analysis'))).toBeNull()
  })

  it('PENDING 키', () => {
    expect(PENDING_PK).toBe('PENDING')
    expect(accountDeleteSk('s1')).toBe('ACCOUNT_DELETE#s1')
    expect(purgeSk('s1', 'mission:*:2026-03-05')).toBe('PURGE#s1#mission:*:2026-03-05')
    expect(() => purgeSk('s1', 'bad')).toThrow()
  })

  it('ID는 sk에서 접두사를 떼고 되돌릴 수 있으며 {id} 형식을 만족한다', () => {
    for (const k of RECORD_KINDS) {
      const id = skToId(k, sampleSk[k])
      expect(id).toMatch(/^[A-Za-z0-9:._-]{1,80}$/)
      expect(idToSk(k, id)).toBe(sampleSk[k])
    }
  })

  it('다른 종류의 ID나 깨진 ID는 null이다', () => {
    const missionId = skToId('mission', sampleSk.mission)
    expect(idToSk('fortune', missionId)).toBeNull()
    for (const bad of ['', 'x', 'a#b', 5, null, undefined, 'a'.repeat(81)]) expect(idToSk('archetype', bad)).toBeNull()
  })
})

describe('항목 매퍼', () => {
  it('기록 항목은 pk, sk, schemaVersion, createdAt을 갖고 expiresAt은 값이 있을 때만 쓴다', () => {
    const data = { cardId: 3, achievedAt: T } as const
    const withTtl = buildRecordItem<'archetype'>('s1', sampleSk.archetype, T, data, 1000)
    const without = buildRecordItem<'archetype'>('s1', sampleSk.archetype, T, data, null)
    expect(withTtl).toMatchObject({ pk: 'U#s1', sk: sampleSk.archetype, schemaVersion: 1, createdAt: T, expiresAt: 1000, cardId: 3 })
    expect(Object.hasOwn(without, 'expiresAt')).toBe(false)
  })

  it('META와 동의 이력에는 expiresAt이 없다', () => {
    const meta = buildMetaItem('s1', T)
    expect(meta).toMatchObject({ pk: 'U#s1', sk: 'META', state: 'ACTIVE', rev: 0, purges: {} })
    expect(meta.storage).toEqual({ granted: false, textVersion: null, changedAt: null })
    expect(Object.hasOwn(meta, 'expiresAt')).toBe(false)
    const del = buildDeletingMetaItem('s1', T, 'job1')
    expect(del).toMatchObject({ state: 'DELETING', deleteRequestedAt: T, deleteJobId: 'job1' })
    const consent = buildConsentHistoryItem('s1', { kind: 'storage', granted: true, textVersion: 'v1', changedAt: T })
    expect(consent.sk).toBe(consentSk(T, 'storage'))
    expect(Object.hasOwn(consent, 'expiresAt')).toBe(false)
  })

  it('TOMB는 허용된 필드만 갖는다', () => {
    expect(Object.keys(buildTombItem('s1', T, 99)).sort()).toEqual(['deletedAt', 'expiresAt', 'pk', 'schemaVersion', 'sk'])
  })

  it('T-11: PENDING 항목은 expiresAt을 만들지 않는다', () => {
    const jobs = [
      { sk: accountDeleteSk('s1'), type: 'ACCOUNT_DELETE' as const },
      { sk: purgeSk('s1', 'all:*:*'), type: 'PURGE' as const },
    ]
    for (const j of jobs) {
      const item = buildPendingItem({ ...j, jobId: 'j', requestedAt: T })
      expect(item.pk).toBe('PENDING')
      expect(Object.keys(item)).not.toContain('expiresAt')
      expect(Object.keys(item).some((key) => /expire|ttl/i.test(key))).toBe(false)
    }
  })
})

describe('커서', () => {
  it('정렬 키만 담고 파티션 키를 담지 않는다', () => {
    const cursor = encodeCursor(sampleSk.fortune)
    expect(Buffer.from(cursor, 'base64url').toString('utf8')).toBe(sampleSk.fortune)
    expect(Buffer.from(cursor, 'base64url').toString('utf8')).not.toContain('U#')
    expect(decodeCursor(cursor, 'fortune')).toBe(sampleSk.fortune)
  })

  it('요청한 kind의 접두사와 맞지 않는 sk는 모든 종류 조합에서 거부한다', () => {
    for (const requested of RECORD_KINDS) {
      for (const actual of RECORD_KINDS) {
        const result = decodeCursor(encodeCursor(sampleSk[actual]), requested)
        expect(result).toBe(requested === actual ? sampleSk[actual] : null)
      }
    }
  })

  it('비활동 항목, 다른 사용자 파티션처럼 보이는 값, 빈 값, 형식이 깨진 값을 거부한다', () => {
    const bads = [
      'META',
      'TOMB',
      consentSk(T, 'storage'),
      'U#other',
      `U#other${sampleSk.mission}`,
      '',
      'MSN#',
      'MSN#2026-03-05',
      'MSN#2026-03-05#3#study',
      `MSN#2026-03-05#3#study#easy#extra`,
      'FORT#not-a-time#abcd0123',
      `FORT#${T}#ZZZZZZZZ`,
      `FORT#${T}#abcd0123 `,
    ]
    for (const sk of bads) {
      for (const k of RECORD_KINDS) expect(decodeCursor(encodeCursor(sk), k)).toBeNull()
    }
    for (const raw of ['', '!!!', 'a'.repeat(257), 'abc=', 7, null, undefined]) {
      expect(decodeCursor(raw, 'mission')).toBeNull()
    }
  })

  it('from/to 범위 밖이면 거부한다', () => {
    const c = encodeCursor(sampleSk.mission)
    expect(decodeCursor(c, 'mission', { from: '2026-03-05', to: '2026-03-05' })).toBe(sampleSk.mission)
    expect(decodeCursor(c, 'mission', { from: '2026-03-06' })).toBeNull()
    expect(decodeCursor(c, 'mission', { to: '2026-03-04' })).toBeNull()
  })

  it('속성: 임의 문자열 커서는 어떤 kind에서도 접두사와 형식이 맞을 때만 통과한다', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 120 }), fc.constantFrom(...RECORD_KINDS), (raw, kind) => {
        const asIs = decodeCursor(raw, kind)
        const encoded = decodeCursor(encodeCursor(raw), kind)
        for (const r of [asIs, encoded]) {
          if (r !== null) expect(r.startsWith(KIND_PREFIX[kind])).toBe(true)
        }
      }),
    )
  })
})
