import type { ReportResult } from '../../shared/apiContract'
import { countCodePoints } from '../../shared/reportRequest'

type Obj = Record<string, unknown>

function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function hasExactKeys(o: Obj, keys: string[]): boolean {
  const actual = Object.keys(o)
  return actual.length === keys.length && keys.every((k) => Object.hasOwn(o, k))
}

function str(v: unknown, max: number): v is string {
  if (typeof v !== 'string') return false
  const n = countCodePoints(v)
  return n >= 1 && n <= max
}

function strList(v: unknown, count: number, max: number): v is string[] {
  return Array.isArray(v) && v.length === count && v.every((s) => str(s, max))
}

function isReportResult(v: unknown): v is ReportResult {
  if (!isObj(v) || !hasExactKeys(v, ['analysis', 'goals'])) return false
  const { analysis, goals } = v
  if (!isObj(analysis) || !hasExactKeys(analysis, ['summary', 'achievements', 'lessons'])) {
    return false
  }
  if (
    !str(analysis.summary, 200) ||
    !strList(analysis.achievements, 2, 60) ||
    !strList(analysis.lessons, 2, 60)
  ) {
    return false
  }
  if (!Array.isArray(goals) || goals.length !== 3) return false
  return goals.every(
    (g) =>
      isObj(g) &&
      hasExactKeys(g, ['title', 'reason', 'tasks']) &&
      str(g.title, 30) &&
      str(g.reason, 100) &&
      strList(g.tasks, 2, 60),
  )
}

export function parseReportResult(text: string): ReportResult | null {
  try {
    if (typeof text !== 'string') return null
    const start = text.indexOf('{')
    const end = text.lastIndexOf('}')
    if (start === -1 || end <= start) return null
    const parsed: unknown = JSON.parse(text.slice(start, end + 1))
    return isReportResult(parsed) ? parsed : null
  } catch {
    return null
  }
}

export function serializeReportResult(result: ReportResult): string {
  return JSON.stringify(result)
}
