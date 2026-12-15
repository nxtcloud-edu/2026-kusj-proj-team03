import { REPORT_LIMITS } from './reportLimits'

export type ReportRequest = {
  achievements: string
  regrets: string
  goals: string
}

export type FieldName = keyof ReportRequest
export type ViolationRule = 'required' | 'type' | 'too_long' | 'total_too_long' | 'unknown_field'
export type Violation = { field: FieldName | '_body' | '_total'; rule: ViolationRule }
export type ValidationResult =
  | { ok: true; value: ReportRequest }
  | { ok: false; violations: Violation[] }

const FIELD_NAMES: readonly FieldName[] = ['achievements', 'regrets', 'goals']

export function countCodePoints(s: string): number {
  return Array.from(s).length
}

export function validateReportRequest(input: unknown): ValidationResult {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return { ok: false, violations: [{ field: '_body', rule: 'type' }] }
  }

  const record = input as Record<string, unknown>
  const violations: Violation[] = []

  if (Object.keys(record).some((key) => !(FIELD_NAMES as readonly string[]).includes(key))) {
    violations.push({ field: '_body', rule: 'unknown_field' })
  }

  let total = 0
  for (const field of FIELD_NAMES) {
    const value = Object.hasOwn(record, field) ? record[field] : undefined
    if (value === undefined) {
      violations.push({ field, rule: 'required' })
      continue
    }
    if (typeof value !== 'string') {
      violations.push({ field, rule: 'type' })
      continue
    }
    if (value.trim().length < REPORT_LIMITS.fieldMin) {
      violations.push({ field, rule: 'required' })
    }
    const length = countCodePoints(value)
    total += length
    if (length > REPORT_LIMITS.fieldMax) {
      violations.push({ field, rule: 'too_long' })
    }
  }

  if (total > REPORT_LIMITS.totalMax) {
    violations.push({ field: '_total', rule: 'total_too_long' })
  }

  if (violations.length > 0) {
    return { ok: false, violations }
  }

  return {
    ok: true,
    value: {
      achievements: record.achievements as string,
      regrets: record.regrets as string,
      goals: record.goals as string,
    },
  }
}
