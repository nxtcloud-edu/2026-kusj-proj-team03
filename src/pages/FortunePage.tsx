import { useState } from 'react'
import { FORTUNE_CATEGORIES } from '../../backend/shared/tarot/fortune'
import type { FortuneCategory } from '../../backend/shared/tarot/fortune'
import OptionGroup from '../components/OptionGroup'
import PageFrame from '../components/PageFrame'
import ReflectionNotice from '../components/ReflectionNotice'
import { SECONDARY_BUTTON, SECTION_HEADING } from '../components/styles'
import TarotCard from '../components/TarotCard'
import { FEATURES } from '../data/features'
import { drawFortune } from '../lib/fortune'
import type { FortuneDraw } from '../lib/fortune'

const OPTIONS = FORTUNE_CATEGORIES.map((c) => ({ value: c, label: c }))

/** 분야를 고르고 카드를 뽑으면 그 분야의 해석을 보여 준다. */
function FortunePage() {
  const feature = FEATURES.fortune
  const [category, setCategory] = useState<FortuneCategory | null>(null)
  const [draw, setDraw] = useState<FortuneDraw | null>(null)

  return (
    <PageFrame title={feature.pageTitle} intro="연애운, 금전운, 학업운, 진로운, 대인관계운 중 궁금한 분야를 고르고 카드를 한 장 뽑아 보세요.">
      <section aria-labelledby="fortune-choose" className="flex max-w-3xl flex-col gap-6">
        <h2 id="fortune-choose" className={SECTION_HEADING}>
          궁금한 분야
        </h2>
        <OptionGroup
          legend="분야 선택"
          options={OPTIONS}
          value={category}
          columns="sm:grid-cols-3"
          onChange={(v) => {
            setCategory(v)
            setDraw(null)
          }}
        />
        <div className="flex flex-wrap gap-3">
          <button type="button" className="btn-gold disabled:opacity-50" disabled={category === null} onClick={() => category && setDraw(drawFortune(category))}>
            카드 뽑기
          </button>
          {draw && (
            <button type="button" className={SECONDARY_BUTTON} onClick={() => setDraw(drawFortune(draw.category))}>
              다시 뽑기
            </button>
          )}
        </div>
      </section>

      <div aria-live="polite">
        {draw && (
          <section aria-labelledby="fortune-result" className="grid gap-10 md:grid-cols-12 md:items-start">
            <div className="flex md:col-span-4 md:justify-center">
              <TarotCard card={draw.card} />
            </div>
            <div className="flex flex-col items-start gap-5 md:col-span-8">
              <h2 id="fortune-result" className={SECTION_HEADING}>
                {draw.category} · {draw.card.name}
              </h2>
              <p className="max-w-2xl border-l-2 border-gold pl-4 text-lg leading-relaxed break-keep text-ivory">{draw.text}</p>
              <ReflectionNotice />
            </div>
          </section>
        )}
      </div>
    </PageFrame>
  )
}

export default FortunePage
