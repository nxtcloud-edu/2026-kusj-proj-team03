import { useEffect, useRef, useState } from 'react'
import CardSpread from '../components/CardSpread'
import OptionGroup from '../components/OptionGroup'
import PageFrame from '../components/PageFrame'
import ReflectionNotice from '../components/ReflectionNotice'
import { SECONDARY_BUTTON, SECTION_HEADING } from '../components/styles'
import TarotCard from '../components/TarotCard'
import { FEATURES } from '../data/features'
import { MISSION_CATEGORIES, MISSION_DIFFICULTIES, MISSION_MINUTES } from '../data/missionTemplates'
import type { MissionCategory, MissionDifficulty } from '../data/missionTemplates'
import { buildMission, localDateKey } from '../lib/mission'
import type { Mission } from '../lib/mission'
import { shuffleCards } from '../lib/spread'
import type { CardId } from '../../backend/shared/tarot/majorArcana'

const CATEGORY_OPTIONS = MISSION_CATEGORIES.map((c) => ({ value: c, label: c }))
const DIFFICULTY_OPTIONS = MISSION_DIFFICULTIES.map((d) => ({ value: d, label: d, hint: `약 ${MISSION_MINUTES[d]}분` }))

/** 분야와 난이도를 고르면 뒷면 카드 22장이 펼쳐지고, 마음이 가는 한 장을 고르면 그 카드의 미션을 보여 준다. */
function MissionPage() {
  const feature = FEATURES.mission
  const [category, setCategory] = useState<MissionCategory | null>(null)
  const [difficulty, setDifficulty] = useState<MissionDifficulty | null>(null)
  const [mission, setMission] = useState<Mission | null>(null)
  // 펼친 카드의 순서(자리마다 어떤 카드인지)와 고른 자리. 순서는 펼칠 때마다 새로 섞고 화면에 드러내지 않는다.
  const [order, setOrder] = useState<CardId[] | null>(null)
  const [picked, setPicked] = useState<number | null>(null)
  // 다시 뽑을 때마다 늘어나는 값. 펼침 화면을 새로 만들어 섞기부터 다시 보여 준다.
  const [round, setRound] = useState(0)
  const resultRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    if (mission) resultRef.current?.focus()
  }, [mission])

  function reset() {
    setOrder(null)
    setPicked(null)
    setMission(null)
  }
  function spread() {
    setOrder(shuffleCards())
    setRound((n) => n + 1)
    setPicked(null)
    setMission(null)
  }
  function pick(index: number) {
    if (!order || !category || !difficulty) return
    setPicked(index)
    setMission(buildMission(localDateKey(), category, difficulty, order[index]))
  }

  return (
    <PageFrame title={feature.pageTitle} intro={feature.entryDescription}>
      <section aria-labelledby="mission-choose" className="flex max-w-3xl flex-col gap-8">
        <h2 id="mission-choose" className={SECTION_HEADING}>
          오늘의 선택
        </h2>
        <OptionGroup
          legend="미션 분야"
          options={CATEGORY_OPTIONS}
          value={category}
          columns="sm:grid-cols-3"
          onChange={(v) => {
            setCategory(v)
            reset()
          }}
        />
        <OptionGroup
          legend="난이도"
          options={DIFFICULTY_OPTIONS}
          value={difficulty}
          columns="sm:grid-cols-3"
          onChange={(v) => {
            setDifficulty(v)
            reset()
          }}
        />
        <div>
          <button type="button" className="btn-gold disabled:opacity-50" disabled={category === null || difficulty === null || order !== null} onClick={spread}>
            카드 펼치기
          </button>
        </div>
      </section>

      {order && (
        <section aria-labelledby="mission-pick" className="flex flex-col gap-6">
          <h2 id="mission-pick" className={SECTION_HEADING}>
            {picked === null ? '마음이 가는 카드를 한 장 골라 주세요' : '카드를 골랐습니다'}
          </h2>
          <p className="max-w-2xl text-sm leading-relaxed text-ivory-muted">
            카드를 섞어 뒷면으로 펼쳤습니다. 순서는 매번 새로 섞입니다. 방향키로 카드 사이를 옮기고 Enter로 고를 수 있습니다.
          </p>
          <CardSpread key={round} count={order.length} picked={picked} onPick={pick} labelledBy="mission-pick" />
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
        {mission && (
          <section aria-labelledby="mission-result" className="grid gap-10 md:grid-cols-12 md:items-start">
            <div className="flex md:col-span-4 md:justify-center">
              <TarotCard card={mission.card} />
            </div>
            <div className="flex flex-col items-start gap-5 md:col-span-8">
              <h2 id="mission-result" ref={resultRef} tabIndex={-1} className={SECTION_HEADING}>
                오늘의 미션
              </h2>
              <p className="text-sm text-ivory-muted">
                {mission.date} · {mission.category} · {mission.difficulty} · 약 {mission.minutes}분 · 키워드 {mission.keyword}
              </p>
              <p className="max-w-2xl border-l-2 border-gold pl-4 text-lg leading-relaxed break-keep text-ivory">{mission.text}</p>
              <ReflectionNotice />
            </div>
          </section>
        )}
      </div>
    </PageFrame>
  )
}

export default MissionPage
