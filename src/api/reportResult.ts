import type { ReportResult } from '../../backend/shared/apiContract'
import { countCodePoints } from '../../backend/shared/reportRequest'

function isRecordWithKeys(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const own = Object.keys(value)
  return own.length === keys.length && keys.every((key) => Object.hasOwn(value, key))
}

function isText(value: unknown, max: number): value is string {
  if (typeof value !== 'string') return false
  const length = countCodePoints(value)
  return length >= 1 && length <= max
}

function isTextList(value: unknown, count: number, max: number): value is string[] {
  return Array.isArray(value) && value.length === count && value.every((item) => isText(item, max))
}

export function parseReportResult(input: unknown): ReportResult | null {
  if (!isRecordWithKeys(input, ['analysis', 'goals'])) return null
  const { analysis, goals } = input

  if (!isRecordWithKeys(analysis, ['summary', 'achievements', 'lessons'])) return null
  if (!isText(analysis.summary, 200)) return null
  if (!isTextList(analysis.achievements, 2, 60)) return null
  if (!isTextList(analysis.lessons, 2, 60)) return null

  if (!Array.isArray(goals) || goals.length !== 3) return null
  for (const goal of goals as unknown[]) {
    if (!isRecordWithKeys(goal, ['title', 'reason', 'tasks'])) return null
    if (!isText(goal.title, 30)) return null
    if (!isText(goal.reason, 100)) return null
    if (!isTextList(goal.tasks, 2, 60)) return null
  }

  return {
    analysis: {
      summary: analysis.summary,
      achievements: [...analysis.achievements],
      lessons: [...analysis.lessons],
    },
    goals: (goals as Array<{ title: string; reason: string; tasks: string[] }>).map((goal) => ({
      title: goal.title,
      reason: goal.reason,
      tasks: [...goal.tasks],
    })),
  }
}
