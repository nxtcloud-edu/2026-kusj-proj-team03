import { REPORT_LIMITS } from '../../backend/shared/reportLimits'
import type { FieldName, Violation } from '../../backend/shared/reportRequest'

const LABEL: Record<FieldName, string> = { achievements: '올해의 성과', regrets: '올해의 아쉬움', goals: '새해 목표' }

/** 검증 위반을 사용자가 이해할 수 있는 문장으로 바꾼다. 서버가 보낸 문구는 쓰지 않는다. */
export function describeViolation(v: Violation): string {
  const label = v.field in LABEL ? LABEL[v.field as FieldName] : null
  if (label && v.rule === 'required') return `'${label}'을(를) 입력해 주세요.`
  if (label && v.rule === 'too_long') return `'${label}'은(는) ${REPORT_LIMITS.fieldMax}자 이하로 입력해 주세요.`
  if (v.rule === 'total_too_long') return `세 항목의 글자 수 합계는 ${REPORT_LIMITS.totalMax}자 이하여야 합니다.`
  return '입력한 내용을 다시 확인해 주세요.'
}
