import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { ReportResult } from '../../backend/shared/apiContract'
import { REPORT_LIMITS } from '../../backend/shared/reportLimits'
import { countCodePoints } from '../../backend/shared/reportRequest'
import type { FieldName } from '../../backend/shared/reportRequest'
import { submitReport } from '../api/reportClient'
import PageFrame from '../components/PageFrame'
import ReflectionNotice from '../components/ReflectionNotice'
import { SECONDARY_BUTTON, SECTION_HEADING } from '../components/styles'
import { FEATURES } from '../data/features'
import { describeViolation } from '../lib/reportMessages'

const FIELDS: ReadonlyArray<{ name: FieldName; label: string; hint: string }> = [
  { name: 'achievements', label: '올해의 성과', hint: '올해 해낸 일, 뿌듯했던 순간을 적어 주세요.' },
  { name: 'regrets', label: '올해의 아쉬움', hint: '아쉬웠던 점, 다시 해 보고 싶은 일을 적어 주세요.' },
  { name: 'goals', label: '새해 목표', hint: '새해에 이루고 싶은 것을 적어 주세요.' },
]

type Status =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ok'; data: ReportResult }
  | { kind: 'invalid'; messages: string[] }
  | { kind: 'rate_limited'; seconds: number }
  | { kind: 'unavailable' }
  | { kind: 'network' }

function Counter({ text }: { text: string }) {
  const n = countCodePoints(text)
  const over = n > REPORT_LIMITS.fieldMax
  return (
    <span className={`text-sm ${over ? 'font-semibold text-gold' : 'text-ivory-muted'}`}>
      {n} / {REPORT_LIMITS.fieldMax}자{over ? ' (초과)' : ''}
    </span>
  )
}

/** 올해의 성과, 아쉬움, 새해 목표를 적으면 AI가 분석과 새해 목표 추천을 돌려준다. 입력은 서버에 저장하지 않는다. */
function ReportPage() {
  const feature = FEATURES.report
  const [values, setValues] = useState<Record<FieldName, string>>({ achievements: '', regrets: '', goals: '' })
  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  const controller = useRef<AbortController | null>(null)
  const resultRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => () => controller.current?.abort(), [])
  useEffect(() => {
    if (status.kind === 'ok') resultRef.current?.focus()
  }, [status.kind])

  const total = FIELDS.reduce((sum, f) => sum + countCodePoints(values[f.name]), 0)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (status.kind === 'loading') return
    controller.current?.abort()
    const c = new AbortController()
    controller.current = c
    setStatus({ kind: 'loading' })
    const result = await submitReport(values, c.signal)
    if (c.signal.aborted) return
    switch (result.kind) {
      case 'ok':
        setStatus({ kind: 'ok', data: result.data })
        break
      case 'invalid':
        setStatus({ kind: 'invalid', messages: result.violations.length > 0 ? result.violations.map(describeViolation) : ['입력한 내용을 다시 확인해 주세요.'] })
        break
      case 'rate_limited':
        setStatus({ kind: 'rate_limited', seconds: result.retryAfterSeconds })
        break
      case 'unavailable':
        setStatus({ kind: 'unavailable' })
        break
      case 'network':
        setStatus({ kind: 'network' })
        break
    }
  }

  return (
    <PageFrame title={feature.pageTitle} intro={feature.entryDescription}>
      <form onSubmit={(e) => void onSubmit(e)} className="flex max-w-3xl flex-col gap-6" noValidate>
        {FIELDS.map((f) => (
          <div key={f.name} className="flex flex-col gap-2">
            <label htmlFor={`report-${f.name}`} className="text-base font-semibold text-ivory">
              {f.label}
            </label>
            <p id={`report-${f.name}-hint`} className="text-sm text-ivory-muted">
              {f.hint}
            </p>
            <textarea
              id={`report-${f.name}`}
              aria-describedby={`report-${f.name}-hint`}
              rows={5}
              value={values[f.name]}
              onChange={(e) => setValues({ ...values, [f.name]: e.target.value })}
              className="w-full rounded-md border border-ivory/30 bg-deep-navy px-3 py-2 text-ivory focus-visible:outline-2 focus-visible:outline-gold"
            />
            <Counter text={values[f.name]} />
          </div>
        ))}
        <p className={`text-sm ${total > REPORT_LIMITS.totalMax ? 'font-semibold text-gold' : 'text-ivory-muted'}`}>
          전체 {total} / {REPORT_LIMITS.totalMax}자
        </p>
        <p className="text-sm leading-relaxed text-ivory-muted">입력한 내용은 분석을 만드는 데에만 쓰이며 서비스에 저장하지 않습니다.</p>
        <div>
          <button type="submit" className="btn-gold disabled:opacity-50" disabled={status.kind === 'loading'}>
            {status.kind === 'loading' ? '분석하는 중입니다' : '리포트 받기'}
          </button>
        </div>
      </form>

      <div aria-live="polite" className="max-w-3xl">
        {status.kind === 'loading' && <p className="text-ivory-muted">AI가 내용을 읽고 있습니다. 잠시만 기다려 주세요.</p>}
        {status.kind === 'invalid' && (
          <ul role="alert" className="list-disc pl-5 text-ivory">
            {status.messages.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        )}
        {status.kind === 'rate_limited' && (
          <p role="alert" className="text-ivory">
            요청이 많습니다. {status.seconds}초쯤 뒤에 다시 시도해 주세요.
          </p>
        )}
        {status.kind === 'unavailable' && (
          <p role="alert" className="text-ivory">
            지금은 리포트를 만들 수 없습니다. 잠시 후 다시 시도해 주세요.
          </p>
        )}
        {status.kind === 'network' && (
          <p role="alert" className="text-ivory">
            연결에 문제가 있습니다. 네트워크를 확인한 뒤 다시 시도해 주세요.
          </p>
        )}
      </div>

      {status.kind === 'ok' && (
        <section aria-labelledby="report-result" className="flex max-w-3xl flex-col gap-8">
          <h2 id="report-result" ref={resultRef} tabIndex={-1} className={SECTION_HEADING}>
            나의 신년 리포트
          </h2>
          <div className="flex flex-col gap-4">
            <h3 className="text-lg font-semibold text-gold">올해 돌아보기</h3>
            <p className="leading-relaxed break-keep text-ivory">{status.data.analysis.summary}</p>
            <div className="grid gap-6 sm:grid-cols-2">
              <div>
                <h4 className="mb-2 font-semibold text-ivory">잘한 점</h4>
                <ul className="list-disc pl-5 text-ivory-muted">
                  {status.data.analysis.achievements.map((t) => (
                    <li key={t}>{t}</li>
                  ))}
                </ul>
              </div>
              <div>
                <h4 className="mb-2 font-semibold text-ivory">배운 점</h4>
                <ul className="list-disc pl-5 text-ivory-muted">
                  {status.data.analysis.lessons.map((t) => (
                    <li key={t}>{t}</li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
          <div className="flex flex-col gap-4">
            <h3 className="text-lg font-semibold text-gold">새해 목표 추천</h3>
            <ol className="flex flex-col gap-4">
              {status.data.goals.map((g, i) => (
                <li key={g.title} className="rounded-md border border-ivory/20 p-4">
                  <p className="font-semibold text-ivory">
                    {i + 1}. {g.title}
                  </p>
                  <p className="mt-1 text-ivory-muted">{g.reason}</p>
                  <ul className="mt-3 list-disc pl-5 text-ivory">
                    {g.tasks.map((t) => (
                      <li key={t}>{t}</li>
                    ))}
                  </ul>
                </li>
              ))}
            </ol>
          </div>
          <ReflectionNotice />
          <div>
            <button type="button" className={SECONDARY_BUTTON} onClick={() => setStatus({ kind: 'idle' })}>
              결과 닫기
            </button>
          </div>
        </section>
      )}
    </PageFrame>
  )
}

export default ReportPage
