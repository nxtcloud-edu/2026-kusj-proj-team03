import { describe, expect, it } from 'vitest'
import type { ReportResult } from '../../shared/apiContract'
import { parseReportResult, serializeReportResult } from '../../src/pipeline/parseResult'

const valid = (): ReportResult => ({
  analysis: { summary: '요약입니다', achievements: ['성과1', '성과2'], lessons: ['교훈1', '교훈2'] },
  goals: [1, 2, 3].map((i) => ({
    title: `목표${i}`,
    reason: `이유${i}`,
    tasks: [`과제${i}-1`, `과제${i}-2`],
  })),
})

const withMutation = (fn: (r: ReportResult) => void): string => {
  const r = valid()
  fn(r)
  return JSON.stringify(r)
}

describe('parseReportResult', () => {
  it('round-trips with serializeReportResult', () => {
    const r = valid()
    expect(parseReportResult(serializeReportResult(r))).toEqual(r)
  })

  it('accepts code fences and surrounding prose', () => {
    const json = JSON.stringify(valid())
    expect(parseReportResult('```json\n' + json + '\n```')).toEqual(valid())
    expect(parseReportResult('결과입니다:\n' + json + '\n이상입니다.')).toEqual(valid())
  })

  it('counts code points, not UTF-16 units', () => {
    const r = valid()
    r.goals[0].title = '😀'.repeat(30)
    expect(parseReportResult(JSON.stringify(r))).toEqual(r)
    r.goals[0].title = '😀'.repeat(31)
    expect(parseReportResult(JSON.stringify(r))).toBeNull()
  })

  it.each([
    ['wrong achievements count', withMutation((r) => r.analysis.achievements.pop())],
    ['wrong goals count', withMutation((r) => r.goals.pop())],
    ['wrong tasks count', withMutation((r) => r.goals[1].tasks.push('x'))],
    ['summary too long', withMutation((r) => (r.analysis.summary = 'a'.repeat(201)))],
    ['lesson too long', withMutation((r) => (r.analysis.lessons[0] = 'a'.repeat(61)))],
    ['reason too long', withMutation((r) => (r.goals[2].reason = 'a'.repeat(101)))],
    ['empty title', withMutation((r) => (r.goals[0].title = ''))],
    ['extra top-level field', withMutation((r) => Object.assign(r, { extra: 1 }))],
    ['extra analysis field', withMutation((r) => Object.assign(r.analysis, { extra: 1 }))],
    ['extra goal field', withMutation((r) => Object.assign(r.goals[0], { extra: 1 }))],
    ['wrong type', withMutation((r) => ((r.analysis as { summary: unknown }).summary = 5))],
    ['non-JSON', '{not json}'],
    ['empty string', ''],
    ['no braces', 'hello'],
    ['array', '[1,2,3]'],
  ])('returns null for %s', (_name, input) => {
    expect(parseReportResult(input)).toBeNull()
  })
})
