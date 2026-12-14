import type { RecordKind } from '../../shared/memberContract'

/**
 * 종류별 보존 정책 (design 4.2, D-04). 보존 기간 값은 호출자가 주입한다.
 * 이 모듈에는 운영 기본값을 두지 않는다. `months: null`이면 `expiresAt`을 쓰지 않는다.
 */
export type RetentionPolicy = Readonly<Record<RecordKind, { readonly months: number | null }>>

const ISO_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.(\d{3})Z$/

/**
 * `생성 시각 + 보존 기간`을 에폭 초로 돌려준다. 항목 생성 때 한 번만 호출한다.
 * 상태 변경이나 정책 변경 뒤에 다시 계산해 기존 항목을 늘리지 않는다 (요구사항 16.6).
 * 달 끝 날짜는 대상 달의 마지막 날로 맞춘다 (1월 31일 + 1개월 = 2월 말일).
 */
export function computeExpiresAt(kind: RecordKind, createdAtIso: string, policy: RetentionPolicy): number | null {
  const months = policy[kind].months
  if (months === null) return null
  if (!Number.isInteger(months) || months <= 0) throw new Error('invalid retention months')

  const m = ISO_PATTERN.exec(createdAtIso)
  if (!m) throw new Error('invalid createdAt')
  const [year, month, day, hh, mm, ss, ms] = m.slice(1).map(Number)
  const created = Date.UTC(year, month - 1, day, hh, mm, ss, ms)
  if (Number.isNaN(created) || new Date(created).toISOString() !== createdAtIso) throw new Error('invalid createdAt')

  const targetIndex = month - 1 + months
  const targetYear = year + Math.floor(targetIndex / 12)
  const targetMonth = ((targetIndex % 12) + 12) % 12
  const lastDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate()
  const expiresMs = Date.UTC(targetYear, targetMonth, Math.min(day, lastDay), hh, mm, ss, ms)
  return Math.floor(expiresMs / 1000)
}
