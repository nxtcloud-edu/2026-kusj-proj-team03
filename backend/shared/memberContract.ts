import type { ErrorCode } from './apiContract'
import type { ConsentKind } from './memberConsent'
import { MEMBER_LIMITS, PROVISIONAL_LABEL_PATTERN, RECORD_ID_PATTERN } from './memberLimits'
import { FORTUNE_CATEGORIES } from './tarot/fortune'
import type { FortuneCategory } from './tarot/fortune'
import { MAJOR_ARCANA } from './tarot/majorArcana'
import type { CardId } from './tarot/majorArcana'

/**
 * 회원 API 공유 계약 (design 6.1, 6.2, 6.2.1). 순수 타입과 함수만 둔다.
 * 기존 `apiContract.ts`는 수정하지 않고 오류 코드만 합친다.
 */

export type MemberErrorCode =
  | ErrorCode
  | 'UNAUTHORIZED'
  | 'CONSENT_REQUIRED'
  | 'ACCOUNT_DELETING'
  | 'NOT_FOUND'
  | 'INVALID_TRANSITION'
  | 'CONSENT_VERSION_MISMATCH'
  | 'LIMIT_EXCEEDED'
  | 'CONFLICT'
  | 'VERSION_CONFLICT'

export const MEMBER_ERROR_STATUS: Record<MemberErrorCode, number> = {
  INVALID_JSON: 400,
  VALIDATION_FAILED: 400,
  PAYLOAD_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  MODEL_THROTTLED: 429,
  MODEL_OUTPUT_INVALID: 502,
  MODEL_UNAVAILABLE: 503,
  INTERNAL: 500,
  UNAUTHORIZED: 401,
  CONSENT_REQUIRED: 403,
  NOT_FOUND: 404,
  INVALID_TRANSITION: 409,
  VERSION_CONFLICT: 409,
  ACCOUNT_DELETING: 409,
  CONSENT_VERSION_MISMATCH: 409,
  CONFLICT: 409,
  LIMIT_EXCEEDED: 422,
}

export const CONFLICT_REASONS = ['PURGE_IN_PROGRESS', 'PURGE_LIMIT'] as const
export type ConflictReason = (typeof CONFLICT_REASONS)[number]

export type MemberErrorBody = {
  error: {
    code: MemberErrorCode
    violations?: MemberViolation[]
    missing?: ConsentKind[]
    reason?: ConflictReason
    currentVersion?: number
  }
}

export const RECORD_KINDS = ['archetype', 'mission', 'goal', 'fortune'] as const
export type RecordKind = (typeof RECORD_KINDS)[number]

/**
 * 현재 단계에서 활성화된 기록 종류. 활성 목록은 코드의 이 한 곳에서만 정한다 (design 6.2).
 * 1단계에서는 `goal`이 비활성이며 2단계에서 이 배열에 추가한다.
 */
export const ACTIVE_RECORD_KINDS: readonly RecordKind[] = ['archetype', 'mission', 'fortune']

export function isRecordKind(value: unknown): value is RecordKind {
  return typeof value === 'string' && (RECORD_KINDS as readonly string[]).includes(value)
}

export function isActiveRecordKind(value: unknown): value is RecordKind {
  return isRecordKind(value) && ACTIVE_RECORD_KINDS.includes(value)
}

export type MemberViolationRule =
  | 'required'
  | 'type'
  | 'unknown_field'
  | 'invalid_format'
  | 'out_of_range'
  | 'too_long'
  | 'too_short'
  | 'too_many'
  | 'not_active'

export type MemberViolation = { field: string; rule: MemberViolationRule }

export type MemberValidation<T> = { ok: true; value: T } | { ok: false; violations: MemberViolation[] }

/** 경로 변수 `{kind}` 검증. 비활성 종류와 알 수 없는 값은 `field: kind` 위반이다. */
export function parseRecordKind(raw: unknown, options: { allowAll?: boolean } = {}): MemberValidation<RecordKind | 'all'> {
  if (typeof raw !== 'string') return fail('kind', 'type')
  if (options.allowAll && raw === 'all') return { ok: true, value: 'all' }
  if (!isRecordKind(raw)) return fail('kind', 'invalid_format')
  if (!ACTIVE_RECORD_KINDS.includes(raw)) return fail('kind', 'not_active')
  return { ok: true, value: raw }
}

/** `{id}` 경로 변수 검증 */
export function isValidRecordId(value: unknown): value is string {
  return typeof value === 'string' && RECORD_ID_PATTERN.test(value)
}

/** 달력에 실제로 있는 `YYYY-MM-DD`인지 확인한다 (예: 2026-02-30은 거짓). */
export function isValidDateString(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

/** 카드 번호가 `MAJOR_ARCANA`에 있는 0..21 정수인지 확인한다. */
export function isCardId(value: unknown): value is CardId {
  return typeof value === 'number' && Number.isInteger(value) && MAJOR_ARCANA.some((card) => card.id === value)
}

export function isFortuneCategory(value: unknown): value is FortuneCategory {
  return typeof value === 'string' && (FORTUNE_CATEGORIES as readonly string[]).includes(value)
}

/** 미션 분야와 난이도의 임시 형식 검사 (D-08 확정 전). */
export function isProvisionalLabel(value: unknown): value is string {
  return typeof value === 'string' && PROVISIONAL_LABEL_PATTERN.test(value)
}

export const MISSION_ORIGINS = ['GUEST_STYLE', 'RULE', 'AI'] as const
export type MissionOrigin = (typeof MISSION_ORIGINS)[number]

export const GOAL_SOURCES = ['MANUAL', 'RECOMMENDATION', 'REPORT'] as const
export type GoalSource = (typeof GOAL_SOURCES)[number]

export type ArchetypeCreateBody = { cardId: CardId }
export type MissionCreateBody = {
  date: string
  cardId: CardId
  category: string
  difficulty: string
  origin: MissionOrigin
}
export type FortuneCreateBody = { category: FortuneCategory; cardId: CardId }
export type GoalCreateBody = { title: string; source: GoalSource; linkedMissionIds?: string[] }

export type CreateBodyByKind = {
  archetype: ArchetypeCreateBody
  mission: MissionCreateBody
  fortune: FortuneCreateBody
  goal: GoalCreateBody
}

function fail(field: string, rule: MemberViolationRule): { ok: false; violations: MemberViolation[] } {
  return { ok: false, violations: [{ field, rule }] }
}

function get(record: Record<string, unknown>, key: string): unknown {
  return Object.hasOwn(record, key) ? record[key] : undefined
}

function countCodePoints(s: string): number {
  return Array.from(s).length
}

type FieldCheck = (value: unknown) => MemberViolationRule | null

const cardCheck: FieldCheck = (v) => (typeof v !== 'number' ? 'type' : isCardId(v) ? null : 'out_of_range')
const labelCheck: FieldCheck = (v) => (typeof v !== 'string' ? 'type' : isProvisionalLabel(v) ? null : 'invalid_format')
const enumCheck =
  (allowed: readonly string[]): FieldCheck =>
  (v) =>
    typeof v !== 'string' ? 'type' : allowed.includes(v) ? null : 'invalid_format'

const dateCheck: FieldCheck = (v) => (typeof v !== 'string' ? 'type' : isValidDateString(v) ? null : 'invalid_format')

const goalTitleCheck: FieldCheck = (v) => {
  if (typeof v !== 'string') return 'type'
  const length = countCodePoints(v.trim())
  if (length < MEMBER_LIMITS.goalTitleMin) return 'too_short'
  if (countCodePoints(v) > MEMBER_LIMITS.goalTitleMax) return 'too_long'
  return null
}

const linkedIdsCheck: FieldCheck = (v) => {
  if (!Array.isArray(v)) return 'type'
  if (v.length > MEMBER_LIMITS.goalLinkedMissionsMax) return 'too_many'
  return v.every(isValidRecordId) ? null : 'invalid_format'
}

type Schema = { required: Record<string, FieldCheck>; optional?: Record<string, FieldCheck> }

/** 종류별 생성 본문 스키마 (design 6.2.1). 여기에 없는 필드는 거부한다. */
const CREATE_SCHEMAS: Record<RecordKind, Schema> = {
  archetype: { required: { cardId: cardCheck } },
  mission: {
    required: {
      date: dateCheck,
      cardId: cardCheck,
      category: labelCheck,
      difficulty: labelCheck,
      origin: enumCheck(MISSION_ORIGINS),
    },
  },
  fortune: { required: { category: enumCheck(FORTUNE_CATEGORIES), cardId: cardCheck } },
  goal: {
    required: { title: goalTitleCheck, source: enumCheck(GOAL_SOURCES) },
    optional: { linkedMissionIds: linkedIdsCheck },
  },
}

/**
 * 기록 생성 본문을 검증한다. 정의되지 않은 필드는 `_body`의 `unknown_field`로 거부한다 (요구사항 4.10, 15.3).
 * 단계 게이트(비활성 종류)는 `parseRecordKind`가 맡으며, 이 함수는 종류의 스키마만 검사한다.
 */
export function validateCreateBody<K extends RecordKind>(kind: K, input: unknown): MemberValidation<CreateBodyByKind[K]> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return fail('_body', 'type')

  const record = input as Record<string, unknown>
  const schema = CREATE_SCHEMAS[kind]
  const allowed = new Set([...Object.keys(schema.required), ...Object.keys(schema.optional ?? {})])
  const violations: MemberViolation[] = []

  if (Object.keys(record).some((key) => !allowed.has(key))) {
    violations.push({ field: '_body', rule: 'unknown_field' })
  }

  const value: Record<string, unknown> = {}
  for (const [field, check] of Object.entries(schema.required)) {
    const v = get(record, field)
    if (v === undefined) {
      violations.push({ field, rule: 'required' })
      continue
    }
    const rule = check(v)
    if (rule) violations.push({ field, rule })
    else value[field] = v
  }
  for (const [field, check] of Object.entries(schema.optional ?? {})) {
    const v = get(record, field)
    if (v === undefined) continue
    const rule = check(v)
    if (rule) violations.push({ field, rule })
    else value[field] = v
  }

  if (violations.length > 0) return { ok: false, violations }
  return { ok: true, value: value as CreateBodyByKind[K] }
}
