import ArchetypeEntry from '../components/ArchetypeEntry'
import FortuneEntry from '../components/FortuneEntry'
import IntroSection from '../components/IntroSection'
import { emphasize } from '../lib/emphasize'
import MissionEntry from '../components/MissionEntry'
import ReportEntry from '../components/ReportEntry'

interface SectionHeadingProps {
  id: string
  title: string
  /** 제목 속에서 Gold로 강조할 핵심 단어 */
  accent: string
  description: string
  emphasis: 'strong' | 'quiet'
}

function SectionHeading({
  id,
  title,
  accent,
  description,
  emphasis,
}: SectionHeadingProps) {
  const strong = emphasis === 'strong'
  return (
    <div className="mb-8 lg:mb-12">
      {/* 섹션을 여는 가는 선과 마름모: 섹션이 시작될 때마다 한 번 */}
      <span
        aria-hidden="true"
        className="relative mb-6 block h-px bg-linear-to-r from-ivory/40 via-ivory/15 to-transparent"
      >
        <span className="absolute -top-[3px] left-0 h-[7px] w-[7px] rotate-45 bg-gold" />
      </span>
      <div className="grid gap-3 md:grid-cols-12 md:items-end md:gap-8">
        <h2
          id={id}
          className={`font-display leading-[1.15] font-bold tracking-[-0.025em] text-balance break-keep text-ivory md:col-span-7 ${
            strong ? 'text-4xl sm:text-5xl' : 'text-3xl sm:text-4xl'
          }`}
        >
          {emphasize(title, [{ words: [accent], className: 'text-gold' }])}
        </h2>
        <p className="text-sm leading-[1.75] tracking-[0.005em] break-keep text-ivory-muted sm:text-[0.9375rem] md:col-span-5 md:pb-1">
          {description}
        </p>
      </div>
    </div>
  )
}

function MainPage() {
  return (
    <>
      <IntroSection />
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-24 px-4 pt-4 pb-28 sm:px-6 lg:gap-32 lg:px-10">
        <section aria-labelledby="first-heading">
          <SectionHeading
            id="first-heading"
            title="먼저 만나볼 두 가지"
            accent="두 가지"
            description="나를 알아보고, 오늘의 작은 변화를 시작해 보세요."
            emphasis="strong"
          />
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="lg:col-span-7">
              <ArchetypeEntry />
            </div>
            <div className="lg:col-span-5">
              <MissionEntry />
            </div>
          </div>
        </section>

        <section aria-labelledby="second-heading">
          <SectionHeading
            id="second-heading"
            title="조금 더 깊이 살펴보기"
            accent="깊이"
            description="한 해를 돌아보거나, 지금 궁금한 주제를 타로로 풀어보세요."
            emphasis="quiet"
          />
          <div className="grid grid-cols-1 gap-x-14 gap-y-6 md:grid-cols-2 lg:gap-x-20">
            <ReportEntry />
            <FortuneEntry />
          </div>
        </section>
      </div>
    </>
  )
}

export default MainPage
