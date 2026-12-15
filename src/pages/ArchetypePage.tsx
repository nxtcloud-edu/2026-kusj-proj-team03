import { useEffect, useRef, useState } from 'react'
import { MAJOR_ARCANA } from '../../backend/shared/tarot/majorArcana'
import OptionGroup from '../components/OptionGroup'
import PageFrame from '../components/PageFrame'
import ReflectionNotice from '../components/ReflectionNotice'
import { SECONDARY_BUTTON, SECTION_HEADING } from '../components/styles'
import TarotCard from '../components/TarotCard'
import { ARCHETYPE_QUESTIONS } from '../data/archetypeQuestions'
import { ARCHETYPE_READINGS } from '../data/archetypeReadings'
import { FEATURES } from '../data/features'
import { pickArchetype } from '../lib/archetype'

const TOTAL = ARCHETYPE_QUESTIONS.length

/** 질문에 답하면 22장 중 나를 상징하는 카드와 해석을 보여 준다. 답은 이 화면의 메모리에만 있다. */
function ArchetypePage() {
  const feature = FEATURES.archetype
  const [answers, setAnswers] = useState<(number | null)[]>(() => new Array<number | null>(TOTAL).fill(null))
  const [step, setStep] = useState(0)
  const [done, setDone] = useState(false)
  const headingRef = useRef<HTMLHeadingElement>(null)

  // 단계가 바뀌면 키보드 사용자가 새 질문을 바로 읽도록 소제목으로 포커스를 옮긴다.
  useEffect(() => {
    headingRef.current?.focus()
  }, [step, done])

  if (done) {
    const card = MAJOR_ARCANA[pickArchetype(answers as number[])]
    const reading = ARCHETYPE_READINGS[card.id]
    return (
      <PageFrame title={feature.pageTitle} intro="답변을 바탕으로 나를 상징하는 카드를 골랐습니다.">
        <section aria-labelledby="archetype-result" className="grid gap-10 md:grid-cols-12 md:items-start">
          <div className="flex md:col-span-4 md:justify-center">
            <TarotCard card={card} />
          </div>
          <div className="flex flex-col items-start gap-6 md:col-span-8">
            <h2 id="archetype-result" ref={headingRef} tabIndex={-1} className={SECTION_HEADING}>
              {card.name}, {reading.title}
            </h2>
            <p className="max-w-2xl leading-relaxed break-keep text-ivory-muted">{reading.summary}</p>
            <dl className="grid max-w-2xl gap-4">
              {(
                [
                  ['살리면 좋은 점', reading.strength],
                  ['조심하면 좋은 점', reading.watch],
                  ['이번 주 해 볼 일', reading.tryThis],
                ] as const
              ).map(([term, text]) => (
                <div key={term} className="border-l-2 border-gold pl-4">
                  <dt className="text-sm font-semibold text-gold">{term}</dt>
                  <dd className="mt-1 leading-relaxed break-keep text-ivory">{text}</dd>
                </div>
              ))}
            </dl>
            <ReflectionNotice />
            <button
              type="button"
              className={SECONDARY_BUTTON}
              onClick={() => {
                setAnswers(new Array<number | null>(TOTAL).fill(null))
                setStep(0)
                setDone(false)
              }}
            >
              다시 해 보기
            </button>
          </div>
        </section>
      </PageFrame>
    )
  }

  const question = ARCHETYPE_QUESTIONS[step]
  const selected = answers[step]
  const last = step === TOTAL - 1

  return (
    <PageFrame title={feature.pageTitle} intro={feature.entryDescription}>
      <section aria-labelledby="archetype-question" className="flex max-w-3xl flex-col gap-6">
        <p className="text-sm text-ivory-muted" aria-live="polite">
          질문 {step + 1} / {TOTAL}
        </p>
        <progress className="sr-only" max={TOTAL} value={step + 1} aria-label="진행 상황" />
        <h2 id="archetype-question" ref={headingRef} tabIndex={-1} className={SECTION_HEADING}>
          {question.prompt}
        </h2>
        <OptionGroup
          legend="알맞은 답을 하나 골라 주세요"
          columns="sm:grid-cols-1"
          options={question.options.map((o, i) => ({ value: String(i), label: o.label }))}
          value={selected === null ? null : String(selected)}
          onChange={(v) => setAnswers((prev) => prev.map((a, i) => (i === step ? Number(v) : a)))}
        />
        <div className="flex flex-wrap gap-3">
          <button type="button" className={SECONDARY_BUTTON} disabled={step === 0} onClick={() => setStep(step - 1)}>
            이전
          </button>
          <button
            type="button"
            className="btn-gold disabled:opacity-50"
            disabled={selected === null}
            onClick={() => (last ? setDone(true) : setStep(step + 1))}
          >
            {last ? '결과 보기' : '다음'}
          </button>
        </div>
      </section>
    </PageFrame>
  )
}

export default ArchetypePage
