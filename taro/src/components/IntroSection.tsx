import { motion } from 'motion/react'
import { emphasize } from '../lib/emphasize'
import ArcaneWheel from './ArcaneWheel'
import CardArt from './CardArt'
import { ArrowDownIcon } from './Icons'
import MotionBoundary from './MotionBoundary'

interface IntroContentProps {
  onCtaClick: () => void
}

const INTRO_TEXT = '타로 카드로 나를 만나는 시간, ARCANA에 오신 것을 환영합니다.'
const PURPOSE_TEXT =
  '타로를 바탕으로 자기 성찰과 목표 설정을 도와주는 서비스입니다.'
const CTA_LABEL = '운명 카드 보러가기'

function IntroContent({ onCtaClick }: IntroContentProps) {
  return (
    <div className="mx-auto grid w-full max-w-6xl gap-14 px-4 pt-12 pb-20 sm:px-6 lg:grid-cols-12 lg:items-center lg:gap-8 lg:px-10 lg:pt-20 lg:pb-32">
      {/* 글은 왼쪽 정렬: 로고, 한 문장, 설명, 행동 순으로 시선이 내려온다 */}
      <div className="flex min-w-0 flex-col items-start gap-8 lg:col-span-7">
        <div className="flex w-full flex-col gap-5">
          <h1 className="font-logo text-[clamp(2.75rem,14vw,6.5rem)] leading-none font-medium tracking-[0.14em] text-gold lg:text-[7vw] xl:text-[6.5rem]">
            ARCANA
          </h1>
          {/* 로고 아래의 가는 장식선: 한 번만 쓴다 */}
          <span
            aria-hidden="true"
            className="flex w-full max-w-xs items-center gap-3"
          >
            <span className="h-px flex-1 bg-linear-to-r from-gold/70 to-gold/10" />
            <span className="h-1.5 w-1.5 rotate-45 bg-gold" />
            <span className="h-px w-8 bg-gold/40" />
          </span>
        </div>
        <div className="flex max-w-xl flex-col gap-4">
          <p className="font-display text-[1.65rem] leading-[1.35] font-bold tracking-[-0.02em] text-balance break-keep text-ivory sm:text-[2rem]">
            {emphasize(INTRO_TEXT, [{ words: ['ARCANA'], className: 'text-gold' }])}
          </p>
          <p className="max-w-md text-[0.9375rem] leading-[1.8] tracking-[-0.003em] break-keep text-ivory-muted sm:text-base">
            {PURPOSE_TEXT}
          </p>
        </div>
        <button type="button" onClick={onCtaClick} className="btn-gold text-sm tracking-[0.02em]">
          {CTA_LABEL}
          <ArrowDownIcon />
        </button>
      </div>

      {/* 큰 카드 한 장과 그 뒤에 비스듬히 놓인 작은 카드. 문양과 보랏빛은 이 카드들 뒤에만 둔다 */}
      <div className="relative flex items-end justify-center py-12 lg:col-span-5 lg:justify-end lg:py-6">
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -inset-x-6 -inset-y-10 bg-[radial-gradient(closest-side,color-mix(in_srgb,var(--color-dark-purple)_95%,transparent),transparent)]"
        />
        <ArcaneWheel className="turn-slow pointer-events-none absolute top-1/2 left-1/2 w-[min(112%,30rem)] max-w-none -translate-x-1/2 -translate-y-1/2" />
        <CardArt
          name="intro-2"
          label="태양 문양이 그려진 타로 카드"
          size="xl"
          className="relative order-last -ml-6 mb-10 rotate-6 drop-shadow-[0_16px_22px_rgba(0,0,0,0.5)] sm:-ml-8"
        />
        <CardArt
          name="intro-1"
          label="마름모 문양이 그려진 타로 카드"
          size="xl"
          className="relative -rotate-3 drop-shadow-[0_20px_26px_rgba(0,0,0,0.55)]"
        />
      </div>
    </div>
  )
}

function handleCtaClick() {
  document
    .getElementById('archetype-entry')
    ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
}

function IntroSection() {
  return (
    <section className="relative isolate overflow-x-clip text-ivory">
      {/* 깊이를 만드는 두 겹의 배경 빛: 왼쪽 위의 보랏빛, 오른쪽의 희미한 금빛 */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(48rem_32rem_at_8%_-6%,color-mix(in_srgb,var(--color-dark-purple)_80%,transparent),transparent_70%),radial-gradient(30rem_24rem_at_96%_30%,color-mix(in_srgb,var(--color-gold)_7%,transparent),transparent_70%)]"
      />
      <MotionBoundary fallback={<IntroContent onCtaClick={handleCtaClick} />}>
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.7 }}
        >
          <IntroContent onCtaClick={handleCtaClick} />
        </motion.div>
      </MotionBoundary>
    </section>
  )
}

export default IntroSection
