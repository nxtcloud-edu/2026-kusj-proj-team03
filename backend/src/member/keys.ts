import { createHash, randomBytes } from 'node:crypto'
import { MEMBER_LIMITS, RECORD_ID_PATTERN } from '../../shared/memberLimits'
import { RECORD_KINDS } from '../../shared/memberContract'
import type { RecordKind } from '../../shared/memberContract'
import type { MissionRecord } from '../../shared/memberRecords'
import { KIND_PREFIX } from '../../shared/memberRecords'

/**
 * 테이블 키 설계 (design 4.2). 순수 함수만 둔다.
 * 파티션 키는 이 모듈에서만 만든다. 핸들러는 키 문자열을 직접 만들지 않는다 (design 2.5).
 */

export const USER_PK_PREFIX = 'U#'
export const PENDING_PK = 'PENDING'

export const SK = {
  meta: 'META',
  tomb: 'TOMB',
  consentPrefix: 'CONSENT#',
  accountDeletePrefix: 'ACCOUNT_DELETE#',
  purgePrefix: 'PURGE#',
} as const

const SUB_PATTERN = /^[A-Za-z0-9-]{1,128}$/
const ISO_TIME = String.raw`\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z`
const SK_BODY_PATTERN: Readonly<Record<RecordKind, RegExp>> = {
  archetype: new RegExp(`^${ISO_TIME}#[0-9a-f]{8}$`),
  fortune: new RegExp(`^${ISO_TIME}#[0-9a-f]{8}$`),
  goal: new RegExp(`^${ISO_TIME}#[0-9a-f]{8}$`),
  mission: /^\d{4}-\d{2}-\d{2}#\d{1,2}#[a-z0-9-]{1,24}#[a-z0-9-]{1,24}$/,
}
/** `<kind|all>:<from|*>:<to|*>` (design 4.3.1 `purges`) */
const SCOPE_KEY_PATTERN = /^(archetype|mission|goal|fortune|all):(\d{4}-\d{2}-\d{2}|\*):(\d{4}-\d{2}-\d{2}|\*)$/
const CURSOR_CHARSET = /^[A-Za-z0-9:._#-]+$/

function assertSub(sub: string): void {
  if (!SUB_PATTERN.test(sub)) throw new Error('invalid sub')
}

/** 사용자 파티션 키 `U#<sub>` */
export function userPk(sub: string): string {
  assertSub(sub)
  return `${USER_PK_PREFIX}${sub}`
}

export function newRand8(): string {
  return randomBytes(4).toString('hex')
}

/** 기록 정렬 키를 만든다. 시각 기반 종류는 `<접두사><ISO시각>#<rand8>`, 미션은 날짜와 속성으로 정한다. */
export function recordSk(
  kind: 'archetype' | 'fortune' | 'goal',
  createdAt: string,
  rand8: string,
): string
export function recordSk(kind: 'mission', mission: Pick<MissionRecord, 'date' | 'cardId' | 'category' | 'difficulty'>): string
export function recordSk(kind: RecordKind, a: unknown, b?: string): string {
  let body: string
  if (kind === 'mission') {
    const m = a as Pick<MissionRecord, 'date' | 'cardId' | 'category' | 'difficulty'>
    body = `${m.date}#${m.cardId}#${m.category}#${m.difficulty}`
  } else {
    body = `${a as string}#${b as string}`
  }
  if (!SK_BODY_PATTERN[kind].test(body)) throw new Error('invalid sk body')
  return `${KIND_PREFIX[kind]}${body}`
}

/**
 * 클라이언트에 보이는 ID는 `sk`에서 접두사를 뗀 문자열이다. `{id}` 형식(`^[A-Za-z0-9:._-]{1,80}$`)에
 * `#`이 없으므로 `#`을 `_`로 바꿔 보낸다. `_`는 어떤 sk 본문에도 쓰이지 않아 되돌릴 수 있다.
 */
export function skToId(kind: RecordKind, sk: string): string {
  const prefix = KIND_PREFIX[kind]
  if (!sk.startsWith(prefix)) throw new Error('sk does not match kind')
  const body = sk.slice(prefix.length)
  if (!SK_BODY_PATTERN[kind].test(body)) throw new Error('invalid sk body')
  return body.replaceAll('#', '_')
}

/** 경로의 `{id}`를 sk로 되돌린다. 형식이 맞지 않으면 null (호출자는 404와 같은 응답을 한다). */
export function idToSk(kind: RecordKind, id: unknown): string | null {
  if (typeof id !== 'string' || !RECORD_ID_PATTERN.test(id)) return null
  const body = id.replaceAll('_', '#')
  if (!SK_BODY_PATTERN[kind].test(body)) return null
  return `${KIND_PREFIX[kind]}${body}`
}

/** 종류의 정렬 키 접두사로 `begins_with` 조회를 한다. */
export function skPrefixOf(kind: RecordKind): string {
  return KIND_PREFIX[kind]
}

/** `sk`가 어느 활동 기록 종류에 속하는지 접두사로 판정한다. `META`, `CONSENT#`, `TOMB`는 null. */
export function kindOfSk(sk: string): RecordKind | null {
  return RECORD_KINDS.find((k) => sk.startsWith(KIND_PREFIX[k])) ?? null
}

// ---- PENDING 파티션 (design 9.6.2) ----

export function accountDeleteSk(sub: string): string {
  assertSub(sub)
  return `${SK.accountDeletePrefix}${sub}`
}

export function purgeSk(sub: string, scopeKey: string): string {
  assertSub(sub)
  if (!SCOPE_KEY_PATTERN.test(scopeKey)) throw new Error('invalid scopeKey')
  return `${SK.purgePrefix}${sub}#${scopeKey}`
}

/** 작업 ID. `sk`의 SHA-256 앞 16자리 (design 9.6.2) */
export function jobIdOf(sk: string): string {
  return createHash('sha256').update(sk).digest('hex').slice(0, 16)
}

export function consentSk(changedAt: string, kind: 'storage' | 'analysis'): string {
  return `${SK.consentPrefix}${changedAt}#${kind}`
}

// ---- 페이지 커서 (design 6.1) ----

/** 커서는 정렬 키만 담는다. 파티션 키는 넣지 않는다. */
export function encodeCursor(sk: string): string {
  return Buffer.from(sk, 'utf8').toString('base64url')
}

export type CursorRange = { from?: string; to?: string }

/**
 * 커서를 해독하고 검증한다. 길이, 문자 집합, 요청한 `kind`의 접두사, 본문 형식, `from`/`to` 범위를 확인하며
 * 하나라도 어긋나면 null이다 (호출자가 `400 VALIDATION_FAILED`, `field: cursor`로 응답하고 쿼리를 실행하지 않는다).
 */
export function decodeCursor(cursor: unknown, kind: RecordKind, range: CursorRange = {}): string | null {
  if (typeof cursor !== 'string' || cursor.length === 0 || cursor.length > MEMBER_LIMITS.cursorMaxLength) return null
  if (!/^[A-Za-z0-9_-]+$/.test(cursor)) return null
  const sk = Buffer.from(cursor, 'base64url').toString('utf8')
  if (encodeCursor(sk) !== cursor) return null
  if (sk.length > MEMBER_LIMITS.cursorMaxLength || !CURSOR_CHARSET.test(sk)) return null
  const prefix = KIND_PREFIX[kind]
  if (!sk.startsWith(prefix)) return null
  const body = sk.slice(prefix.length)
  if (!SK_BODY_PATTERN[kind].test(body)) return null
  const day = body.slice(0, 10)
  if (range.from !== undefined && day < range.from) return null
  if (range.to !== undefined && day > range.to) return null
  return sk
}
