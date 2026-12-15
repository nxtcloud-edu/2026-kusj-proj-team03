import type { ReportResult } from '../../backend/shared/apiContract'
import { validateReportRequest } from '../../backend/shared/reportRequest'
import type { Violation } from '../../backend/shared/reportRequest'
import { parseRetryAfter } from '../../backend/shared/retryAfter'
import { readApiBaseUrl } from './config'
import { parseReportResult } from './reportResult'

export type ReportApiResult =
  | { kind: 'ok'; data: ReportResult }
  | { kind: 'invalid'; violations: Violation[] }
  | { kind: 'rate_limited'; retryAfterSeconds: number; source: 'model' | 'gateway' }
  | { kind: 'unavailable' }
  | { kind: 'network' }

export const REQUEST_TIMEOUT_MS = 30_000
const REPORT_PATH = '/report'

export async function submitReport(request: unknown, signal?: AbortSignal): Promise<ReportApiResult> {
  const checked = validateReportRequest(request)
  if (!checked.ok) return { kind: 'invalid', violations: checked.violations }

  const baseUrl = readApiBaseUrl()
  if (baseUrl === '') return { kind: 'unavailable' }

  if (signal?.aborted) return { kind: 'network' }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  const onOuterAbort = () => controller.abort()
  signal?.addEventListener('abort', onOuterAbort, { once: true })

  try {
    const response = await fetch(`${baseUrl}${REPORT_PATH}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(checked.value),
      signal: controller.signal,
    })

    const status = response.status
    if (status === 200) {
      const data = parseReportResult(await response.json())
      return data === null ? { kind: 'unavailable' } : { kind: 'ok', data }
    }
    if (status === 429) {
      const header = response.headers.get('Retry-After')
      return {
        kind: 'rate_limited',
        retryAfterSeconds: parseRetryAfter(header),
        source: header === null ? 'gateway' : 'model',
      }
    }
    if (status === 400 || status === 413 || status === 415) {
      return { kind: 'invalid', violations: [] }
    }
    return { kind: 'unavailable' }
  } catch {
    return { kind: 'network' }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onOuterAbort)
  }
}
