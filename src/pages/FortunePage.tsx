import { useEffect, useRef, useState } from 'react'
import { FORTUNE_CATEGORIES } from '../../backend/shared/tarot/fortune'
import type { FortuneCategory } from '../../backend/shared/tarot/fortune'
import CardSpread from '../components/CardSpread'
import OptionGroup from '../components/OptionGroup'
import PageFrame from '../components/PageFrame'
import ReflectionNotice from '../components/ReflectionNotice'
import { SECONDARY_BUTTON, SECTION_HEADING } from '../components/styles'
import TarotCard from '../components/TarotCard'
import { FEATURES } from '../data/features'
import { readFortune } from '../lib/fortune'
import type { FortuneDraw } from '../lib/fortune'
import { shuffleCards } from '../lib/spread'
import type { CardId } from '../../backend/shared/tarot/majorArcana'

const OPTIONS = FORTUNE_CATEGORIES.map((c) => ({ value: c, label: c }))

/** 분야를 고르면 뒷면 카드 22장이 펼쳐지고, 마음이 가는 한 장을 고르면 그 카드의 해당 분야 해석을 보여 준다. */
function FortunePage() {
  const feature = FEATURES.fortune
  const [category, setCategory] = useState<FortuneCategory | null>(null)
  const [draw, setDraw] = useState<FortuneDraw | null>(null)
  // 펼친 카드의 순서와 고른 자리. 순서는 펼칠 때마다 새로 섞고 화면에 드러내지 않는다.
  const [order, setOrder] = useState<CardId[] | null>(null)
  const [picked, setPicked] = useState<number | null>(null)
  // 다시 뽑을 때마다 늘어나는 값. 펼침 화면을 새로 만들어 섞기부터 다시 보여 준다.
  const [round, setRound] = useState(0)
  const resultRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    if (draw) resultRef.current?.focus()
  }, [draw])

  function reset() {
    setOrder(null)
    setPicked(null)
    setDraw(null)
  }
  function spread() {
    setOrder(shuffleCards())
    setRound((n) => n + 1)
    setPicked(null)
    setDraw(null)
  }
  function pick(index: number) {
    if (!order || !category) return
    setPicked(index)
    setDraw(readFortune(category, order[index]))
  }

  return (
    <PageFrame title={feature.pageTitle} intro="연애운, 금전운, 학업운, 진로운, 대인관계운 중 궁금한 분야를 고르고, 펼쳐진 카드 중 마음이 가는 한 장을 골라 보세요.">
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
            reset()
          }}
        />
        <div>
          <button type="button" className="btn-gold disabled:opacity-50" disabled={category === null || order !== null} onClick={spread}>
            카드 펼치기
          </button>
        </div>
      </section>

      {order && (
        <section aria-labelledby="fortune-pick" className="flex flex-col gap-6">
          <h2 id="fortune-pick" className={SECTION_HEADING}>
            {picked === null ? '마음이 가는 카드를 한 장 골라 주세요' : '카드를 골랐습니다'}
          </h2>
          <p className="max-w-2xl text-sm leading-relaxed text-ivory-muted">
            카드를 섞어 뒷면으로 펼쳤습니다. 순서는 매번 새로 섞입니다. 방향키로 카드 사이를 옮기고 Enter로 고를 수 있습니다.
          </p>
          <CardSpread key={round} count={order.length} picked={picked} onPick={pick} labelledBy="fortune-pick" />
          {picked !== null && (
            <div>
              <button type="button" className={SECONDARY_BUTTON} onClick={spread}>
                다시 뽑기
              </button>
            </div>
          )}
        </section>
      )}

      <div aria-live="polite">
        {draw && (
          <section aria-labelledby="fortune-result" className="grid gap-10 md:grid-cols-12 md:items-start">
            <div className="flex md:col-span-4 md:justify-center">
              <TarotCard card={draw.card} />
            </div>
            <div className="flex flex-col items-start gap-5 md:col-span-8">
              <h2 id="fortune-result" ref={resultRef} tabIndex={-1} className={SECTION_HEADING}>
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
