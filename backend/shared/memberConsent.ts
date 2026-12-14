// 회원 동의 판정 (순수 함수). design 3.2의 표가 코드의 단일 근거다.
// 두 동의는 서로를 유도하지 않는다. 조회, 내보내기, 삭제는 동의 검사 대상이 아니다.

export type ConsentKind = 'storage' | 'analysis'

export type ConsentRecord = {
  granted: boolean
  /** 동의했을 때의 문구 버전. 한 번도 안 했으면 null */
  textVersion: string | null
  /** ISO 8601 UTC */
  changedAt: string | null
}

export type ConsentState = { storage: ConsentRecord; analysis: ConsentRecord; rev: number }

export type ConsentPolicy = { minimumTextVersion: { storage: string; analysis: string } }

export type ConsentPurpose = 'STORE_RECORD' | 'RULE_PERSONALIZATION' | 'AI_ANALYSIS'

/** 동의 검사가 없는 처리(본인 확인만 한다) */
export type ConsentFreeProcess = 'READ' | 'EXPORT' | 'DELETE'

export type ConsentProcess = ConsentPurpose | ConsentFreeProcess

/** 처리별 요건표 (design 3.2) */
export const CONSENT_REQUIREMENTS = {
  STORE_RECORD: { storage: true, analysis: false },
  RULE_PERSONALIZATION: { storage: true, analysis: false },
  AI_ANALYSIS: { storage: true, analysis: true },
  READ: { storage: false, analysis: false },
  EXPORT: { storage: false, analysis: false },
  DELETE: { storage: false, analysis: false },
} as const satisfies Record<ConsentProcess, { storage: boolean; analysis: boolean }>

/** 점으로 나눈 숫자 버전을 비교한다. 형식이 틀리면 null */
function parseVersion(v: string): number[] | null {
  if (!/^\d+(\.\d+)*$/.test(v)) return null
  return v.split('.').map(Number)
}

/** 저장된 버전이 최소 버전 이상일 때만 true. 없거나 형식이 틀리면 false */
export function versionOk(textVersion: string | null, minimum: string): boolean {
  if (textVersion === null) return false
  const have = parseVersion(textVersion)
  const need = parseVersion(minimum)
  if (have === null || need === null) return false
  const len = Math.max(have.length, need.length)
  for (let i = 0; i < len; i++) {
    const a = have[i] ?? 0
    const b = need[i] ?? 0
    if (a !== b) return a > b
  }
  return true
}

/** 동의가 현재 유효한가: 동의했고 문구 버전이 최소 버전 이상 */
export function isConsentValid(record: ConsentRecord, minimum: string): boolean {
  return record.granted === true && versionOk(record.textVersion, minimum)
}

export function isPurposeAllowed(
  state: ConsentState,
  purpose: ConsentPurpose,
  policy: ConsentPolicy,
): boolean {
  const storage = isConsentValid(state.storage, policy.minimumTextVersion.storage)
  const analysis = isConsentValid(state.analysis, policy.minimumTextVersion.analysis)
  switch (purpose) {
    case 'STORE_RECORD':
    case 'RULE_PERSONALIZATION':
      return storage
    case 'AI_ANALYSIS':
      return storage && analysis
  }
}

/** 조회, 내보내기, 삭제는 항상 허용(동의 검사 없음). 나머지는 isPurposeAllowed */
export function isProcessAllowed(
  state: ConsentState,
  process: ConsentProcess,
  policy: ConsentPolicy,
): boolean {
  if (process === 'READ' || process === 'EXPORT' || process === 'DELETE') return true
  return isPurposeAllowed(state, process, policy)
}
