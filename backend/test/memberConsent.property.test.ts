import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  CONSENT_REQUIREMENTS,
  isProcessAllowed,
  isPurposeAllowed,
  versionOk,
} from '../shared/memberConsent'
import type {
  ConsentPolicy,
  ConsentProcess,
  ConsentRecord,
  ConsentState,
} from '../shared/memberConsent'

// Feature: arcana-user-records, 동의 판정 함수 전수 (design 3.2)
// Validates: Requirements 3.2, 3.4, 3.7, 3.8, 3.11, 13.8

const policy: ConsentPolicy = { minimumTextVersion: { storage: '2', analysis: '3' } }

type Level = 'none' | 'granted' | 'old'
const LEVELS: Level[] = ['none', 'granted', 'old']
const PROCESSES: ConsentProcess[] = [
  'STORE_RECORD',
  'RULE_PERSONALIZATION',
  'AI_ANALYSIS',
  'READ',
  'EXPORT',
  'DELETE',
]

function record(level: Level, kind: 'storage' | 'analysis'): ConsentRecord {
  const min = policy.minimumTextVersion[kind]
  if (level === 'none') return { granted: false, textVersion: null, changedAt: null }
  const textVersion = level === 'granted' ? min : String(Number(min) - 1)
  return { granted: true, textVersion, changedAt: '2026-01-01T00:00:00.000Z' }
}

const stateOf = (s: Level, a: Level): ConsentState => ({
  storage: record(s, 'storage'),
  analysis: record(a, 'analysis'),
  rev: 1,
})

describe('isProcessAllowed 전수 (저장 3 × 분석 3 × 처리 6)', () => {
  for (const s of LEVELS) {
    for (const a of LEVELS) {
      for (const p of PROCESSES) {
        const storageOk = s === 'granted'
        const analysisOk = a === 'granted'
        const expected =
          p === 'READ' || p === 'EXPORT' || p === 'DELETE'
            ? true
            : p === 'AI_ANALYSIS'
              ? storageOk && analysisOk
              : storageOk
        it(`storage=${s} analysis=${a} ${p} -> ${expected}`, () => {
          expect(isProcessAllowed(stateOf(s, a), p, policy)).toBe(expected)
        })
      }
    }
  }
})

describe('요건표와 판정의 일치', () => {
  it('표의 요건과 판정이 모든 조합에서 같다', () => {
    for (const s of LEVELS) {
      for (const a of LEVELS) {
        for (const p of PROCESSES) {
          const req = CONSENT_REQUIREMENTS[p]
          const expected =
            (!req.storage || s === 'granted') && (!req.analysis || a === 'granted')
          expect(isProcessAllowed(stateOf(s, a), p, policy)).toBe(expected)
        }
      }
    }
  })
})

describe('독립성 (3.11, 13.8)', () => {
  it('분석 동의만으로는 어떤 쓰기 목적도 허용되지 않는다', () => {
    for (const p of ['STORE_RECORD', 'RULE_PERSONALIZATION', 'AI_ANALYSIS'] as const) {
      expect(isPurposeAllowed(stateOf('none', 'granted'), p, policy)).toBe(false)
    }
  })

  it('저장 동의는 분석 동의를 의미하지 않는다', () => {
    expect(isPurposeAllowed(stateOf('granted', 'none'), 'AI_ANALYSIS', policy)).toBe(false)
  })

  it('저장 동의의 값은 분석 필드를 읽지 않는다 (임의 분석 상태에서 같은 결과)', () => {
    const rec = fc.record({
      granted: fc.boolean(),
      textVersion: fc.option(fc.nat(9).map(String), { nil: null }),
      changedAt: fc.constant(null),
    })
    fc.assert(
      fc.property(rec, rec, rec, (s, a1, a2) => {
        const x = isPurposeAllowed({ storage: s, analysis: a1, rev: 0 }, 'STORE_RECORD', policy)
        const y = isPurposeAllowed({ storage: s, analysis: a2, rev: 0 }, 'STORE_RECORD', policy)
        expect(x).toBe(y)
      }),
    )
  })
})

describe('문구 버전', () => {
  it('최소 버전 미만이거나 null, 형식 오류면 유효하지 않다', () => {
    expect(versionOk('1', '2')).toBe(false)
    expect(versionOk('1.9', '2')).toBe(false)
    expect(versionOk(null, '2')).toBe(false)
    expect(versionOk('abc', '2')).toBe(false)
    expect(versionOk('2', 'x')).toBe(false)
  })

  it('최소 버전 이상이면 유효하다', () => {
    expect(versionOk('2', '2')).toBe(true)
    expect(versionOk('2.0', '2')).toBe(true)
    expect(versionOk('2.1', '2')).toBe(true)
    expect(versionOk('10', '9')).toBe(true)
  })

  it('granted=false이면 버전과 상관없이 거짓이다', () => {
    const s: ConsentState = {
      storage: { granted: false, textVersion: '9', changedAt: null },
      analysis: { granted: false, textVersion: '9', changedAt: null },
      rev: 0,
    }
    expect(isPurposeAllowed(s, 'STORE_RECORD', policy)).toBe(false)
  })
})
