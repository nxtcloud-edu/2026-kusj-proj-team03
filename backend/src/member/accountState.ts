import { versionOk } from '../../shared/memberConsent'
import type { ConsentPolicy, ConsentRecord, ConsentState } from '../../shared/memberConsent'
import { EMPTY_CONSENT } from './items'
import type { Condition, Item } from './inMemoryRecordStore'

/**
 * 계정 상태 판정과 `META` 조건 표현식 (design 3.7.3, 4.3.1).
 * 순수 함수와 상수만 둔다. DynamoDB를 호출하지 않으며 어떤 항목도 만들지 않는다.
 *
 * 각 가드는 두 모양으로 제공한다.
 * - `*_GUARD` 표현식: `ConditionExpression`과 `ExpressionAttributeNames/Values` (DynamoDB용)
 * - `*Predicate`: 같은 의미의 `Condition` (`InMemoryTable`용)
 * 두 모양은 `accountState.test.ts`가 같은 표로 확인한다.
 */

export type AccountState = 'NONE' | 'ACTIVE' | 'DELETING' | 'TOMB'

/**
 * `META`와 `TOMB`에서 상태를 판정한다.
 * - `TOMB`가 있으면 `TOMB`다 (불변식상 `META`와 동시에 있을 수 없으나, 있다면 차단 쪽으로 판정한다).
 * - `META`가 없으면 `NONE`이다. 동의가 없는 `ACTIVE` 계정처럼 응답하되 항목은 만들지 않는다 (요구사항 2.4).
 * - `META.state`가 `ACTIVE`가 아니면(`DELETING`이거나 알 수 없는 값) `DELETING`이다. 쓰기를 막는 쪽으로 판정한다.
 */
export function resolveAccountState(metaItem: Readonly<Item> | undefined, tomb: Readonly<Item> | undefined): AccountState {
  if (tomb !== undefined) return 'TOMB'
  if (metaItem === undefined) return 'NONE'
  return metaItem.state === 'ACTIVE' ? 'ACTIVE' : 'DELETING'
}

/** 읽기 응답에서 계정이 로그인된 것으로 인정되는가. `TOMB`만 `401`이다 (design 4.3.1, 9.6.8). */
export function isAccountBlocked(state: AccountState): boolean {
  return state === 'TOMB'
}

/** 동의 상태. `META`가 없으면 두 동의가 없는 상태이고 `rev`는 0이다. 입력은 바꾸지 않는다. */
export function consentStateOf(metaItem: Readonly<Item> | undefined): ConsentState {
  if (metaItem === undefined) return { storage: { ...EMPTY_CONSENT }, analysis: { ...EMPTY_CONSENT }, rev: 0 }
  return {
    storage: toConsent(metaItem.storage),
    analysis: toConsent(metaItem.analysis),
    rev: typeof metaItem.rev === 'number' ? metaItem.rev : 0,
  }
}

function toConsent(v: unknown): ConsentRecord {
  if (typeof v !== 'object' || v === null) return { ...EMPTY_CONSENT }
  const r = v as Record<string, unknown>
  return {
    granted: r.granted === true,
    textVersion: typeof r.textVersion === 'string' ? r.textVersion : null,
    changedAt: typeof r.changedAt === 'string' ? r.changedAt : null,
  }
}

/**
 * `WRITE_GUARD`의 `IN` 목록. 알려진 문구 버전 중 최소 버전 이상인 것만 남긴다.
 * 문자열 크기 비교를 조건식에 쓰지 않기 위해 호출자가 이 함수로 미리 펼친다 (design 3.7.3).
 */
export function allowedStorageVersions(policy: ConsentPolicy, knownVersions: readonly string[]): string[] {
  return knownVersions.filter((v) => versionOk(v, policy.minimumTextVersion.storage))
}

// ---- 조건 표현식 ----

export type GuardExpression = {
  ConditionExpression: string
  ExpressionAttributeNames: Record<string, string>
  ExpressionAttributeValues?: Record<string, unknown>
}

/** `state`는 DynamoDB 예약어라 모든 가드가 `#state`로 쓴다. 다른 속성도 같은 방식으로 별칭을 둔다. */
const NAMES = {
  state: '#state',
  storage: '#storage',
  granted: '#granted',
  textVersion: '#textVersion',
  rev: '#rev',
  purges: '#purges',
} as const

function names(...keys: (keyof typeof NAMES)[]): Record<string, string> {
  return Object.fromEntries(keys.map((k) => [NAMES[k], k]))
}

/** 기록 저장과 수정. `META`가 `ACTIVE`이고 저장 동의가 허용된 문구 버전이어야 한다. */
export function writeGuard(allowedVersions: readonly string[]): GuardExpression {
  // `IN ()`은 DynamoDB가 거부한다. 허용 버전이 없으면 설정 오류이므로 조용히 통과시키지 않고 던진다.
  if (allowedVersions.length === 0) throw new Error('WRITE_GUARD needs at least one allowed storage version')
  const values: Record<string, unknown> = { ':ACTIVE': 'ACTIVE', ':true': true }
  const placeholders = allowedVersions.map((v, i) => {
    values[`:v${i}`] = v
    return `:v${i}`
  })
  return {
    ConditionExpression:
      'attribute_exists(sk) AND #state = :ACTIVE AND #storage.#granted = :true AND ' +
      `#storage.#textVersion IN (${placeholders.join(', ')})`,
    ExpressionAttributeNames: names('state', 'storage', 'granted', 'textVersion'),
    ExpressionAttributeValues: values,
  }
}

/** 저장 동의가 필요 없는 쓰기(기록 삭제) */
export const ACTIVE_GUARD: GuardExpression = {
  ConditionExpression: 'attribute_exists(sk) AND #state = :ACTIVE',
  ExpressionAttributeNames: names('state'),
  ExpressionAttributeValues: { ':ACTIVE': 'ACTIVE' },
}

/** 동의 변경(`META` Update의 조건). `rev`가 읽은 값과 같아야 한다. */
export function consentUpdateGuard(rev: number): GuardExpression {
  return {
    ConditionExpression: '#state = :ACTIVE AND #rev = :rev',
    ExpressionAttributeNames: names('state', 'rev'),
    ExpressionAttributeValues: { ':ACTIVE': 'ACTIVE', ':rev': rev },
  }
}

/**
 * purge 시작(`META` Update의 조건). `scopeKey`는 `ExpressionAttributeNames`의 `#scopeKey`로 넣는다.
 * `purges`가 없는 항목은 `size()`가 실패하므로 조건도 거짓이다.
 */
export function purgeBeginGuard(scopeKey: string, max: number): GuardExpression {
  return {
    ConditionExpression: '#state = :ACTIVE AND size(#purges) < :max AND attribute_not_exists(#purges.#scopeKey)',
    ExpressionAttributeNames: { ...names('state', 'purges'), '#scopeKey': scopeKey },
    ExpressionAttributeValues: { ':ACTIVE': 'ACTIVE', ':max': max },
  }
}

/** 계정 삭제 시작(`META` Update의 조건, upsert). `META`가 없거나 `ACTIVE`, `DELETING`이면 통과한다. */
export const DELETE_BEGIN_GUARD: GuardExpression = {
  ConditionExpression: 'attribute_not_exists(sk) OR #state IN (:ACTIVE, :DELETING)',
  ExpressionAttributeNames: names('state'),
  ExpressionAttributeValues: { ':ACTIVE': 'ACTIVE', ':DELETING': 'DELETING' },
}

/** 첫 동의 저장. `META`와 `TOMB`가 모두 없어야 한다. 각각 자기 항목의 조건이다. */
export const FIRST_CONSENT_GUARD = {
  meta: { ConditionExpression: 'attribute_not_exists(sk)' },
  tomb: { ConditionExpression: 'attribute_not_exists(sk)' },
} as const

/** 삭제 최종 정리. `META` Delete는 `DELETING`이어야 하고 `TOMB` Put은 기존 `TOMB`를 덮어쓰지 않는다. */
export const FINALIZE_GUARD = {
  meta: {
    ConditionExpression: '#state = :DELETING',
    ExpressionAttributeNames: names('state'),
    ExpressionAttributeValues: { ':DELETING': 'DELETING' },
  },
  tomb: { ConditionExpression: 'attribute_not_exists(sk)' },
} as const

// ---- 같은 의미의 메모리 조건 (InMemoryTable용) ----

const isMap = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

export function writePredicate(allowedVersions: readonly string[]): Condition {
  return (e) => {
    if (e === undefined || e.state !== 'ACTIVE' || !isMap(e.storage)) return false
    const { granted, textVersion } = e.storage
    return granted === true && typeof textVersion === 'string' && allowedVersions.includes(textVersion)
  }
}

export const activePredicate: Condition = (e) => e !== undefined && e.state === 'ACTIVE'

export function consentUpdatePredicate(rev: number): Condition {
  return (e) => e !== undefined && e.state === 'ACTIVE' && e.rev === rev
}

export function purgeBeginPredicate(scopeKey: string, max: number): Condition {
  return (e) => {
    if (e === undefined || e.state !== 'ACTIVE' || !isMap(e.purges)) return false
    return Object.keys(e.purges).length < max && !Object.hasOwn(e.purges, scopeKey)
  }
}

export const deleteBeginPredicate: Condition = (e) =>
  e === undefined || e.state === 'ACTIVE' || e.state === 'DELETING'

export const finalizeMetaPredicate: Condition = (e) => e !== undefined && e.state === 'DELETING'
