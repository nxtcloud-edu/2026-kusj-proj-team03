import { useState } from 'react'
import OptionGroup from '../components/OptionGroup'
import PageFrame from '../components/PageFrame'
import ReflectionNotice from '../components/ReflectionNotice'
import { SECTION_HEADING } from '../components/styles'
import TarotCard from '../components/TarotCard'
import { FEATURES } from '../data/features'
import { MISSION_CATEGORIES, MISSION_DIFFICULTIES, MISSION_MINUTES } from '../data/missionTemplates'
import type { MissionCategory, MissionDifficulty } from '../data/missionTemplates'
import { buildMission, localDateKey } from '../lib/mission'
import type { Mission } from '../lib/mission'

const CATEGORY_OPTIONS = MISSION_CATEGORIES.map((c) => ({ value: c, label: c }))
const DIFFICULTY_OPTIONS = MISSION_DIFFICULTIES.map((d) => ({ value: d, label: d, hint: `약 ${MISSION_MINUTES[d]}분` }))

/** 분야와 난이도를 고르고 카드를 뽑으면 오늘의 미션을 보여 준다. 같은 날 같은 선택이면 같은 카드다. */
function MissionPage() {
  const feature = FEATURES.mission
  const [category, setCategory] = useState<MissionCategory | null>(null)
  const [difficulty, setDifficulty] = useState<MissionDifficulty | null>(null)
  const [mission, setMission] = useState<Mission | null>(null)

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
            setMission(null)
          }}
        />
        <OptionGroup
          legend="난이도"
          options={DIFFICULTY_OPTIONS}
          value={difficulty}
          columns="sm:grid-cols-3"
          onChange={(v) => {
            setDifficulty(v)
            setMission(null)
          }}
        />
        <div>
          <button
            type="button"
            className="btn-gold disabled:opacity-50"
            disabled={category === null || difficulty === null}
            onClick={() => category && difficulty && setMission(buildMission(localDateKey(), category, difficulty))}
          >
            카드 뽑기
          </button>
        </div>
      </section>

      <div aria-live="polite">
        {mission && (
          <section aria-labelledby="mission-result" className="grid gap-10 md:grid-cols-12 md:items-start">
            <div className="flex md:col-span-4 md:justify-center">
              <TarotCard card={mission.card} />
            </div>
            <div className="flex flex-col items-start gap-5 md:col-span-8">
              <h2 id="mission-result" className={SECTION_HEADING}>
                오늘의 미션
              </h2>
              <p className="text-sm text-ivory-muted">
                {mission.date} · {mission.category} · {mission.difficulty} · 약 {mission.minutes}분 · 키워드 {mission.keyword}
              </p>
              <p className="max-w-2xl border-l-2 border-gold pl-4 text-lg leading-relaxed break-keep text-ivory">{mission.text}</p>
              <p className="max-w-2xl text-sm leading-relaxed text-ivory-muted">
                같은 날 같은 분야와 난이도를 고르면 같은 카드가 나옵니다. 다른 카드를 보고 싶다면 분야나 난이도를 바꿔 보세요.
              </p>
              <ReflectionNotice />
            </div>
          </section>
        )}
      </div>
    </PageFrame>
  )
}

export default MissionPage
